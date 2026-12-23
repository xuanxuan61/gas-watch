// gas-watch automatic cleanup (added 2026-12-18).
// Runs inside each projects round (child process), just before tracking.json is written,
// so it never races the writer. Every step is best-effort: an error is logged and the
// round continues normally.
//
// What it does:
// 1. tracking.json: only when the file is >= TRACK_BYTES_HI or holds >= TRACK_COUNT_HI
//    projects. Finished project records (2nd alert already fired, or NFT/OTHER/BTC whose
//    2nd-alert window closed) that finished more than FINISHED_MIN_AGE_MS ago are replaced,
//    oldest first, by a tiny marker, until size <= TRACK_BYTES_LO and count <= TRACK_COUNT_LO
//    (or nothing eligible is left). The marker keeps the key, sets firstAlert,
//    secondAlert and dropped, so the project is not rediscovered as new and can never
//    alert again. Projects that can still produce a 1st or 2nd alert are never touched,
//    so price baselines and alert windows stay as they are.
// 2. backups/: backup entries larger than BACKUP_BIG_BYTES and older than BACKUP_BIG_AGE_MS
//    are removed (old stall dumps). Protected small code backups are never removed. If the
//    backups dir is still above BACKUP_TOTAL_HI, the oldest unprotected entries older than
//    BACKUP_MIN_AGE_MS are removed until it is <= BACKUP_TOTAL_LO.
// 3. Stale temp files (*.tmp, *.tmp-<pid>) in data/ and ~/.gaswatch older than 1h.
// Never touches alerts.json, sent_alerts.json, history.json or security_cache.json
// (those already have their own caps: 50 / 500 / 288 per chain / 5000).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const MB = 1024 * 1024;
export const TRACK_BYTES_HI = Number(process.env.GASWATCH_CLEAN_TRACK_MB_HI || 8) * MB;
export const TRACK_BYTES_LO = Math.floor(TRACK_BYTES_HI * 0.75);
export const TRACK_COUNT_HI = Number(process.env.GASWATCH_CLEAN_TRACK_COUNT_HI || 4000);
export const TRACK_COUNT_LO = Math.floor(TRACK_COUNT_HI * 0.75);
export const FINISHED_MIN_AGE_MS = Number(process.env.GASWATCH_CLEAN_FINISHED_AGE_H || 6) * 3600e3;
const BACKUP_BIG_BYTES = 20 * MB;
const BACKUP_BIG_AGE_MS = 24 * 3600e3;
const BACKUP_TOTAL_HI = 300 * MB;
const BACKUP_TOTAL_LO = 200 * MB;
const BACKUP_MIN_AGE_MS = 3 * 24 * 3600e3;
const TMP_AGE_MS = 3600e3;
const DISK_SCAN_EVERY_MS = 10 * 60e3;
// Current-deploy rollback copies: never removed automatically.
const PROTECTED_BACKUPS = [/^stallfix-20261218/, /^cardtime/, /^v3-/, /^rules-/];

function isFinished(p) {
  if (!p || typeof p !== "object" || p.cleaned) return false;
  if (p.secondAlert) return true;
  if (p.kind === "TOKEN") return false; // token without 2nd alert may still reach +30%
  return !!(p.secondWindowClosed || p.dropped);
}

function finishedAt(p, fallback) {
  const ts = [];
  if (p.secondAlert && Number(p.secondAlert.t)) ts.push(Number(p.secondAlert.t));
  if (p.firstAlert && Number(p.firstAlert.t)) ts.push(Number(p.firstAlert.t));
  if (ts.length) return Math.max(...ts);
  return fallback || 0;
}

function marker(key, p, now) {
  const fa = p.firstAlert && typeof p.firstAlert === "object" ? { t: p.firstAlert.t || now } : { t: now };
  if (p.firstAlert && p.firstAlert.price != null) fa.price = p.firstAlert.price;
  return {
    key: p.key || key,
    address: p.address || key,
    kind: p.kind || "OTHER",
    name: p.name || null,
    events: [],
    firstAlert: fa,
    secondAlert: p.secondAlert && typeof p.secondAlert === "object" ? { t: p.secondAlert.t || now } : { t: now },
    dropped: true,
    cleaned: true,
    cleanedAt: now,
  };
}

function sizeOf(tracking) {
  return Buffer.byteLength(JSON.stringify(tracking, null, 2) + "\n");
}

/** Mutates tracking in memory. Returns a summary or null when under thresholds. */
export function cleanTracking(tracking, trackingPath, now = Date.now()) {
  if (!tracking || typeof tracking !== "object") return null;
  let count = 0;
  for (const tr of Object.values(tracking)) {
    if (tr && tr.projects && typeof tr.projects === "object") count += Object.keys(tr.projects).length;
  }
  let bytes = 0;
  try { bytes = fs.statSync(trackingPath).size; } catch { bytes = sizeOf(tracking); }
  if (bytes < TRACK_BYTES_HI && count < TRACK_COUNT_HI) return null;

  const cands = [];
  for (const [chain, tr] of Object.entries(tracking)) {
    if (!tr || !tr.projects || typeof tr.projects !== "object") continue;
    for (const [key, p] of Object.entries(tr.projects)) {
      if (!isFinished(p)) continue;
      const at = finishedAt(p, tr.startedAt);
      if (!at || now - at < FINISHED_MIN_AGE_MS) continue;
      cands.push({ chain, key, at });
    }
  }
  cands.sort((a, b) => a.at - b.at);
  let curBytes = sizeOf(tracking);
  let curCount = count;
  let compacted = 0;
  for (const c of cands) {
    if (curBytes <= TRACK_BYTES_LO && curCount <= TRACK_COUNT_LO) break;
    const tr = tracking[c.chain];
    tr.projects[c.key] = marker(c.key, tr.projects[c.key], now);
    compacted++;
    if (compacted % 25 === 0) curBytes = sizeOf(tracking);
  }
  curBytes = sizeOf(tracking);
  return { bytesBefore: bytes, bytesAfterEstimate: curBytes, projects: count, compacted, eligible: cands.length };
}

function dirSize(p) {
  let total = 0;
  let newest = 0;
  const st = fs.lstatSync(p);
  newest = st.mtimeMs;
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(p)) {
      const r = dirSize(path.join(p, n));
      total += r.size;
      newest = Math.max(newest, r.newest);
    }
    return { size: total, newest };
  }
  return { size: st.size, newest };
}

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

let lastDiskScan = 0;

export function cleanDisk(root, now = Date.now(), force = false) {
  const out = { removedBackups: [], freedBytes: 0, removedTmp: [] };
  // temp files
  for (const dir of [path.join(root, "data"), path.join(os.homedir(), ".gaswatch")]) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!/\.tmp(-[^.]*)?$/.test(n) && !/\.tmp-/.test(n)) continue;
      const f = path.join(dir, n);
      try {
        const st = fs.statSync(f);
        if (st.isFile() && now - st.mtimeMs > TMP_AGE_MS) {
          fs.unlinkSync(f);
          out.removedTmp.push(f);
        }
      } catch { /* ignore */ }
    }
  }
  if (!force && now - lastDiskScan < DISK_SCAN_EVERY_MS) return out;
  lastDiskScan = now;

  const bdir = path.join(root, "backups");
  let names = [];
  try { names = fs.readdirSync(bdir); } catch { return out; }
  const entries = [];
  for (const n of names) {
    const p = path.join(bdir, n);
    try {
      const { size, newest } = dirSize(p);
      entries.push({ n, p, size, newest, prot: PROTECTED_BACKUPS.some((re) => re.test(n)) });
    } catch { /* ignore */ }
  }
  for (const e of entries) {
    if (e.prot || e.removed) continue;
    if (e.size >= BACKUP_BIG_BYTES && now - e.newest > BACKUP_BIG_AGE_MS) {
      try { rmrf(e.p); e.removed = true; out.removedBackups.push(e.n + " (" + e.size + "B)"); out.freedBytes += e.size; } catch { /* ignore */ }
    }
  }
  let total = entries.filter((e) => !e.removed).reduce((s, e) => s + e.size, 0);
  if (total > BACKUP_TOTAL_HI) {
    const old = entries
      .filter((e) => !e.removed && !e.prot && now - e.newest > BACKUP_MIN_AGE_MS)
      .sort((a, b) => a.newest - b.newest);
    for (const e of old) {
      if (total <= BACKUP_TOTAL_LO) break;
      try { rmrf(e.p); e.removed = true; total -= e.size; out.removedBackups.push(e.n + " (" + e.size + "B)"); out.freedBytes += e.size; } catch { /* ignore */ }
    }
  }
  return out;
}

/** Entry point called by monitor before writing tracking.json. Never throws. */
export function autoClean({ root, tracking, trackingPath }) {
  try {
    const r = cleanTracking(tracking, trackingPath);
    if (r) console.log("[autoclean] tracking " + JSON.stringify(r));
  } catch (e) {
    console.error("[autoclean] tracking cleanup failed:", e && e.message);
  }
  try {
    const d = cleanDisk(root);
    if (d.removedBackups.length || d.removedTmp.length) console.log("[autoclean] disk " + JSON.stringify(d));
  } catch (e) {
    console.error("[autoclean] disk cleanup failed:", e && e.message);
  }
}
