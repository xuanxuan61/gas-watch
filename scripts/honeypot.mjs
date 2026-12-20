// Honeypot + ownership-renounce + tax checks for server-side monitor.
// Multi-source: GoPlus → honeypot.is → on-chain common tax views.
// One source rate-limit/timeout/fail → try next. Do NOT treat unknown as pass for Feishu.
// No AI, no paid keys. Free public APIs / public RPCs only.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cache = Object.create(null);
const unrenounceCache = Object.create(null);
const securityCache = Object.create(null);

// Disk cache survives projects-once child restarts. Without it every round re-checks
// hundreds of tracked tokens and exceeds the daemon's 120s kill timer.
const __hpDir = path.dirname(fileURLToPath(import.meta.url));
const SECURITY_CACHE_PATH =
  process.env.GASWATCH_SECURITY_CACHE ||
  path.join(__hpDir, "..", "data", "security_cache.json");
const SECURITY_CACHE_MAX = 5000;
const GLOBAL_SECURITY_CONCURRENCY = Math.max(
  2,
  Number(process.env.GASWATCH_SECURITY_CONCURRENCY || 8)
);
let securityInflight = 0;
const securityWaiters = [];
let diskCacheLoaded = false;
let diskCacheDirty = false;
let diskCacheFlushTimer = null;

function acquireSecuritySlot() {
  if (securityInflight < GLOBAL_SECURITY_CONCURRENCY) {
    securityInflight++;
    return Promise.resolve();
  }
  return new Promise((resolve) => securityWaiters.push(resolve));
}
function releaseSecuritySlot() {
  const next = securityWaiters.shift();
  if (next) next();
  else securityInflight = Math.max(0, securityInflight - 1);
}

function loadDiskSecurityCache() {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    if (!fs.existsSync(SECURITY_CACHE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(SECURITY_CACHE_PATH, "utf8"));
    const entries = raw && raw.entries && typeof raw.entries === "object" ? raw.entries : raw;
    if (!entries || typeof entries !== "object") return;
    const now = Date.now();
    let n = 0;
    for (const [k, v] of Object.entries(entries)) {
      if (!v || !v.sec || !v.expiresAt || v.expiresAt <= now) continue;
      securityCache[k] = { sec: v.sec, expiresAt: v.expiresAt };
      n++;
    }
    if (n) console.log("[honeypot] loaded security disk cache entries=" + n);
  } catch (e) {
    console.error("[honeypot] security disk cache load failed:", e && e.message);
  }
}

function scheduleDiskSecurityFlush() {
  diskCacheDirty = true;
  if (diskCacheFlushTimer) return;
  diskCacheFlushTimer = setTimeout(() => {
    diskCacheFlushTimer = null;
    flushDiskSecurityCache();
  }, 1500);
  if (diskCacheFlushTimer.unref) diskCacheFlushTimer.unref();
}

function flushDiskSecurityCache() {
  if (!diskCacheDirty) return;
  diskCacheDirty = false;
  try {
    const now = Date.now();
    const entries = {};
    const keys = Object.keys(securityCache);
    // Prefer longer-lived / blocked entries when trimming.
    keys.sort((a, b) => (securityCache[b].expiresAt || 0) - (securityCache[a].expiresAt || 0));
    let kept = 0;
    for (const k of keys) {
      const v = securityCache[k];
      if (!v || !v.sec || !v.expiresAt || v.expiresAt <= now) continue;
      entries[k] = { sec: v.sec, expiresAt: v.expiresAt };
      kept++;
      if (kept >= SECURITY_CACHE_MAX) break;
    }
    const dir = path.dirname(SECURITY_CACHE_PATH);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = SECURITY_CACHE_PATH + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ updatedAt: now, entries }));
    fs.renameSync(tmp, SECURITY_CACHE_PATH);
  } catch (e) {
    diskCacheDirty = true;
    console.error("[honeypot] security disk cache flush failed:", e && e.message);
  }
}

loadDiskSecurityCache();
process.on("beforeExit", () => {
  try { flushDiskSecurityCache(); } catch {}
});

const ZERO = "0x0000000000000000000000000000000000000000";
const DEFAULT_RPCS = {
  1: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
  56: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.binance.org"],
  8453: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"],
  196: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"],
  57073: ["https://ink.drpc.org", "https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com", "https://ink-rpc.publicnode.com"],
};

/** Common tax view selectors (keccak first 4 bytes). */
const TAX_SELECTORS = [
  { name: "buyTax()", sel: "0x4f7041a5", side: "buy" },
  { name: "sellTax()", sel: "0xcc1776d3", side: "sell" },
  { name: "buyFee()", sel: "0x47062402", side: "buy" },
  { name: "sellFee()", sel: "0x2b14ca56", side: "sell" },
  { name: "buyTotalFees()", sel: "0xd85ba063", side: "buy" },
  { name: "sellTotalFees()", sel: "0x6a486a8e", side: "sell" },
  { name: "getBuyTax()", sel: "0x252d723a", side: "buy" },
  { name: "getSellTax()", sel: "0xb0bc85de", side: "sell" },
  { name: "_buyTax()", sel: "0x42a11095", side: "buy" },
  { name: "_sellTax()", sel: "0xca9ec199", side: "sell" },
  { name: "taxBuy()", sel: "0x62290a93", side: "buy" },
  { name: "taxSell()", sel: "0x39fba650", side: "sell" },
  { name: "totalBuyTax()", sel: "0x46469afb", side: "buy" },
  { name: "totalSellTax()", sel: "0x1bff7898", side: "sell" },
  { name: "totalBuyFee()", sel: "0x59b107b9", side: "buy" },
  { name: "totalSellFee()", sel: "0x9d9241ec", side: "sell" },
  { name: "buyTaxRate()", sel: "0x691f224f", side: "buy" },
  { name: "sellTaxRate()", sel: "0x24024efd", side: "sell" },
];

function taxNum(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function cacheKey(chainId, addr) {
  return String(chainId) + ":" + String(addr).toLowerCase();
}

function isZeroAddr(a) {
  if (!a) return true;
  const s = String(a).toLowerCase();
  return s === ZERO || /^0x0+$/.test(s);
}

function cacheFresh(entry) {
  if (!entry) return false;
  if (entry.honeypot) return true;
  return Date.now() < (entry.expiresAt || 0);
}

function unrenounceFresh(entry) {
  if (!entry) return false;
  if (entry.unrenounced) return true;
  return Date.now() < (entry.expiresAt || 0);
}

function securityFresh(entry) {
  if (!entry) return false;
  return Date.now() < (entry.expiresAt || 0);
}

function remember(chainId, addr, honeypot, source, ttlMs) {
  cache[cacheKey(chainId, addr)] = {
    honeypot: !!honeypot,
    source: source || null,
    expiresAt: Date.now() + ttlMs,
  };
}

function rememberUnrenounced(chainId, addr, unrenounced, source, ttlMs) {
  unrenounceCache[cacheKey(chainId, addr)] = {
    unrenounced: !!unrenounced,
    source: source || null,
    expiresAt: Date.now() + ttlMs,
  };
}

async function fetchJson(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "gas-watch/1.0", Accept: "application/json" },
    });
    // Rate-limit / soft-fail codes still return a body; caller inspects.
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    return { ok: res.ok, status: res.status, json, text: text.slice(0, 200) };
  } catch (e) {
    return { ok: false, status: 0, json: null, text: String(e && e.message || e), error: true };
  } finally {
    clearTimeout(timer);
  }
}

async function ethCallRaw(rpcs, addr, data) {
  const list = (Array.isArray(rpcs) ? rpcs : []).filter(Boolean);
  for (const rpc of list) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      let j;
      try {
        const res = await fetch(rpc, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json", "User-Agent": "gas-watch/1.0" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_call",
            params: [{ to: addr, data }, "latest"],
          }),
        });
        if (!res.ok) continue;
        j = await res.json();
      } finally {
        clearTimeout(timer);
      }
      if (!j || j.error) continue;
      return j.result || null;
    } catch {
      continue;
    }
  }
  return null;
}

async function ethCallOwner(rpcs, addr) {
  const raw = await ethCallRaw(rpcs, addr, "0x8da5cb5b");
  if (raw == null) return { kind: "unknown" };
  if (!raw || raw === "0x") return { kind: "empty" };
  if (typeof raw === "string" && raw.length >= 66) {
    const owner = ("0x" + raw.slice(-40)).toLowerCase();
    if (isZeroAddr(owner)) return { kind: "zero", owner: ZERO };
    return { kind: "owner", owner };
  }
  return { kind: "unknown" };
}

/** Decode uint from eth_call; interpret as percent if <= 100, else as 1e18-scaled ratio. */
function decodeTaxFromUint(raw) {
  if (!raw || raw === "0x" || raw.length < 3) return null;
  try {
    const v = BigInt(raw);
    if (v < 0n) return null;
    // plain percent 0-100
    if (v <= 100n) return Number(v);
    // basis points 0-10000
    if (v <= 10000n) return Number(v) / 100;
    // 1e18-scaled ratio (1e18 = 100%)
    if (v <= 10n ** 18n) return Number(v) / 1e16; // → percent
    // 1e18-scaled fraction of 1 (1e18 = 100%): Number(v)/1e18*100
    if (v <= 10n ** 20n) return Number(v) / 1e16;
    return null;
  } catch {
    return null;
  }
}

function emptySecurity() {
  return {
    honeypot: false,
    honeypotConfirmed: false,
    highTax: false,
    taxConfirmed: false,
    buyTaxPct: null,
    sellTaxPct: null,
    unrenounced: false,
    unrenouncedConfirmed: false,
    isOpenSource: null,
    holderConcentrated: false,
    holderTop10Pct: null,
    sourcesTried: [],
    sourceUsed: null,
    notes: [],
  };
}

function applyTaxPct(sec, buyPct, sellPct, source) {
  if (buyPct != null && Number.isFinite(buyPct)) {
    if (sec.buyTaxPct == null || buyPct > sec.buyTaxPct) sec.buyTaxPct = buyPct;
    sec.taxConfirmed = true;
    if (sec.buyTaxPct > 1.6) sec.highTax = true;
  }
  if (sellPct != null && Number.isFinite(sellPct)) {
    if (sec.sellTaxPct == null || sellPct > sec.sellTaxPct) sec.sellTaxPct = sellPct;
    sec.taxConfirmed = true;
    if (sec.sellTaxPct > 1.6) sec.highTax = true;
  }
  if (sec.highTax) sec.sourceUsed = source;
  else if (sec.taxConfirmed && !sec.sourceUsed) sec.sourceUsed = source;
}

function applyHoneypot(sec, isHp, source) {
  sec.honeypotConfirmed = true;
  if (isHp) {
    sec.honeypot = true;
    sec.sourceUsed = source;
  } else if (!sec.sourceUsed) {
    sec.sourceUsed = source;
  }
}

/** Source 1: GoPlus token_security. Detects rate-limit code 4029 as failure. */
async function fromGoPlus(chainId, addr, sec) {
  if (!(chainId === 1 || chainId === 56 || chainId === 8453)) {
    sec.notes.push("goplus:unsupported_chain");
    return false;
  }
  sec.sourcesTried.push("goplus");
  const url =
    "https://api.gopluslabs.io/api/v1/token_security/" +
    chainId +
    "?contract_addresses=" +
    addr.toLowerCase();
  let r = await fetchJson(url, 5000);
  // Rate limited → fall through to the next source immediately. Do not wait on retries.
  if (!r.json) {
    sec.notes.push("goplus:no_json:" + (r.status || r.text || "err"));
    return false;
  }
  const code = Number(r.json.code);
  if (code === 4029) {
    sec.notes.push("goplus:4029_persist");
    return false;
  }
  if (code !== 1) {
    sec.notes.push("goplus:code_" + code);
    return false;
  }
  let info = (r.json.result && (r.json.result[addr.toLowerCase()] || r.json.result[addr])) || null;
  if (!info && r.json.result) {
    const vals = Object.keys(r.json.result);
    if (vals.length === 1) info = r.json.result[vals[0]];
  }
  if (!info) {
    sec.notes.push("goplus:empty_result");
    return false;
  }

  // Tax: GoPlus ratios 0-1
  const buy = taxNum(info.buy_tax);
  const sell = taxNum(info.sell_tax);
  if (buy != null || sell != null) {
    applyTaxPct(sec, buy != null ? buy * 100 : null, sell != null ? sell * 100 : null, "goplus");
  }

  // Honeypot: any GoPlus security record counts as confirmation.
  const sellRatio = taxNum(info.sell_tax);
  const cannotSell = String(info.cannot_sell_all) === "1";
  const hp = String(info.is_honeypot) === "1" || cannotSell || (sellRatio != null && sellRatio >= 0.99);
  applyHoneypot(sec, hp, "goplus");

  // Ownership / renounce signals from GoPlus.
  // Empty owner_address means UNKNOWN (common on closed-source), NOT renounced.
  // Only an explicit zero address confirms renounce via this field.
  const openSrc = info.is_open_source != null ? String(info.is_open_source) : null;
  if (openSrc != null) sec.isOpenSource = openSrc;
  if (String(info.hidden_owner || "") === "1" || String(info.can_take_back_ownership || "") === "1") {
    sec.unrenounced = true;
    sec.unrenouncedConfirmed = true;
    sec.notes.push(
      String(info.hidden_owner || "") === "1" ? "goplus:hidden_owner" : "goplus:can_take_back_ownership"
    );
  } else if (Object.prototype.hasOwnProperty.call(info, "owner_address")) {
    const owner = String(info.owner_address || "").trim().toLowerCase();
    if (!owner) {
      // empty → unknown from GoPlus; do not confirm renounce
      sec.notes.push("goplus:owner_address_empty");
    } else if (isZeroAddr(owner)) {
      if (!sec.unrenouncedConfirmed) {
        sec.unrenounced = false;
        sec.unrenouncedConfirmed = true;
        sec.notes.push("goplus:owner=zero");
      }
    } else {
      sec.unrenounced = true;
      sec.unrenouncedConfirmed = true;
      sec.notes.push("goplus:owner=" + owner);
    }
  }

  // Closed-source + GoPlus tax all-zero is untrusted (Sierra AI case). Keep honeypot
  // flag from GoPlus, but do not treat tax as confirmed so simulation can run.
  if (openSrc === "0" && sec.taxConfirmed && !sec.highTax) {
    const b = sec.buyTaxPct == null ? 0 : sec.buyTaxPct;
    const s = sec.sellTaxPct == null ? 0 : sec.sellTaxPct;
    if (b <= 0 && s <= 0) {
      sec.taxConfirmed = false;
      sec.notes.push("goplus:zero_tax_closed_source_untrusted");
    }
  }

  // Closed-source with no provable renounce → treat as unrenounced.
  
  // Holder concentration from the same GoPlus payload (avoid a second rate-limited call).
  try {
    const holders = info.holders || [];
    if (holders.length) {
      const burn = new Set([
        "0x0000000000000000000000000000000000000000",
        "0x000000000000000000000000000000000000dead",
        "0x0000000000000000000000000000000000000001",
      ]);
      const lpRe = /pancake|uniswap|sushiswap|aerodrome|baseswap|camelot|traderjoe|thena|curve|velodrome|ramses|solidly|inkyswap|reservoir/i;
      const kept = [];
      for (const h of holders) {
        const a = String(h.address || "").toLowerCase();
        const tag = String(h.tag || "");
        if (!a || burn.has(a) || /dead$/i.test(a)) continue;
        if (tag && lpRe.test(tag)) continue;
        const pct = Number(h.percent);
        if (!Number.isFinite(pct)) continue;
        kept.push(pct * 100);
      }
      const top = kept.slice(0, 10);
      if (top.length) {
        sec.holderTop10Pct = top.reduce((s, x) => s + x, 0);
        const lim = Number(chainId) === 57073 ? 35 : 33;
        sec.notes.push("holders:top10=" + sec.holderTop10Pct.toFixed(2) + "%/" + lim + "%");
        if (sec.holderTop10Pct > lim) {
          sec.holderConcentrated = true;
          sec.notes.push("holders:concentrated");
        }
      }
    }
  } catch { /* ignore */ }

  if (!sec.unrenouncedConfirmed && openSrc === "0") {
    sec.unrenounced = true;
    sec.unrenouncedConfirmed = true;
    sec.notes.push("goplus:closed_source_unrenounced");
  }

  return sec.taxConfirmed || sec.honeypotConfirmed || sec.unrenouncedConfirmed;
}

function honeypotPairAddress(j) {
  if (!j) return "";
  if (j.pairAddress) return String(j.pairAddress).toLowerCase();
  const nested = j.pair && j.pair.pair && j.pair.pair.address;
  return nested ? String(nested).toLowerCase() : "";
}

function isZeroPair(j) {
  const p = honeypotPairAddress(j);
  return !p || /^0x0+$/.test(p);
}

/** Apply one honeypot.is payload. Simulated pairs may under-report buy/sell tax. */
function absorbHoneypotIs(sec, j, simulated) {
  if (!j) return;
  if (j.simulationSuccess === false) {
    sec.notes.push("honeypot.is:simulation_failed");
    const risk = j.summary && j.summary.risk;
    const hpRes = j.honeypotResult;
    if ((hpRes && hpRes.isHoneypot === true) || risk === "honeypot") {
      applyHoneypot(sec, true, "honeypot.is");
    }
    return;
  }
  const hpRes = j.honeypotResult;
  const sim = j.simulationResult || {};
  const buy3 = taxNum(sim.buyTax);
  const sell3 = taxNum(sim.sellTax);
  const risk = j.summary && j.summary.risk;
  const isHp =
    (hpRes && hpRes.isHoneypot === true) ||
    risk === "honeypot" ||
    (sell3 != null && sell3 >= 99);
  if (simulated) {
    // A fake pair can report the transfer fee instead of buy/sell tax.
    // Trust only a high tax or a honeypot flag. A low simulated tax is not confirmation.
    if (isHp) applyHoneypot(sec, true, "honeypot.is-sim");
    if ((buy3 != null && buy3 > 1.6) || (sell3 != null && sell3 > 1.6)) {
      applyTaxPct(sec, buy3, sell3, "honeypot.is-sim");
    } else {
      sec.notes.push("honeypot.is:simulated_low_tax_ignored");
    }
    return;
  }
  if (buy3 != null || sell3 != null) {
    applyTaxPct(sec, buy3, sell3, "honeypot.is");
  }
  if (hpRes && typeof hpRes.isHoneypot === "boolean") {
    applyHoneypot(sec, isHp, "honeypot.is");
  } else if (isHp) {
    applyHoneypot(sec, true, "honeypot.is");
  }
}

/** Source 2: honeypot.is simulation (buyTax/sellTax are percent 0-100). */
async function fromHoneypotIs(chainId, addr, sec) {
  if (!(chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196)) {
    sec.notes.push("honeypot.is:unsupported_chain");
    return false;
  }
  sec.sourcesTried.push("honeypot.is");
  const base =
    "https://api.honeypot.is/v2/IsHoneypot?address=" +
    addr.toLowerCase() +
    "&chainID=" +
    chainId;
  const r = await fetchJson(base, 7000);
  const plainOk = r.json && !(r.status === 404 || r.json.error);
  if (plainOk) {
    absorbHoneypotIs(sec, r.json, isZeroPair(r.json));
  } else {
    sec.notes.push("honeypot.is:" + ((r.json && r.json.error) || r.status || r.text || "err"));
  }
  const needSim = !plainOk || (r.json && (r.json.simulationSuccess === false || isZeroPair(r.json)));
  if (needSim && !(plainOk && r.json && !isZeroPair(r.json) && r.json.simulationSuccess !== false)) {
    sec.sourcesTried.push("honeypot.is:simulateLiquidity");
    const r2 = await fetchJson(base + "&simulateLiquidity=true", 9000);
    if (!r2.json) {
      sec.notes.push("honeypot.is:sim_no_json:" + (r2.status || r2.text || "err"));
    } else if (r2.status === 404 || r2.json.error) {
      sec.notes.push("honeypot.is:sim:" + (r2.json.error || "404"));
    } else {
      absorbHoneypotIs(sec, r2.json, isZeroPair(r2.json));
    }
  }
  return sec.taxConfirmed || sec.honeypotConfirmed;
}

/** Source 3: on-chain common tax view functions (no paid key). */
async function fromOnchainTax(chainId, addr, rpcs, sec) {
  sec.sourcesTried.push("onchain-tax");
  const rpcList = (Array.isArray(rpcs) && rpcs.length ? rpcs : DEFAULT_RPCS[chainId]) || [];
  if (!rpcList.length) {
    sec.notes.push("onchain-tax:no_rpc");
    return false;
  }
  let buyPct = null;
  let sellPct = null;
  for (const item of TAX_SELECTORS) {
    if (buyPct != null && sellPct != null) break;
    if (item.side === "buy" && buyPct != null) continue;
    if (item.side === "sell" && sellPct != null) continue;
    const raw = await ethCallRaw(rpcList, addr.toLowerCase(), item.sel);
    if (!raw || raw === "0x") continue;
    const pct = decodeTaxFromUint(raw);
    if (pct == null || pct < 0 || pct > 100) continue;
    if (item.side === "buy" && buyPct == null) buyPct = pct;
    if (item.side === "sell" && sellPct == null) sellPct = pct;
  }
  if (buyPct == null && sellPct == null) {
    sec.notes.push("onchain-tax:no_view");
    return false;
  }
  applyTaxPct(sec, buyPct, sellPct, "onchain-tax");
  // On-chain tax views do not prove honeypot; leave honeypotConfirmed untouched.
  return true;
}


const SIM_BUYER = "0x00000000000000000000000000000000000a11ce";
const SIM_DEX = {
  1: { router: "0x7a250d5630b4cf539739df2c5dacb4c659f2488d", factory: "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f", weth: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", stables: ["0xdac17f958d2ee523a2206206994597c13d831ec7", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"] },
  56: { router: "0x10ed43c718714eb63d5aa57b78b54704e256024e", factory: "0xca143ce32fe78f1f7019d7d551a6402fc5350c73", weth: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", stables: ["0x55d398326f99059ff775485246999027b3197955", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d"] },
  8453: { router: "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24", factory: "0x8909dc15e40173ff4699343b6eb8132c65e18ec6", weth: "0x4200000000000000000000000000000000000006", stables: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca"] },
  // Ink: InkySwap (Uniswap v2 fork) router/factory, WETH, USD₮0 / USDC
  57073: { router: "0xa8c1c38ff57428e5c3a34e0899be5cb385476507", factory: "0x458c5d5b75ccba22651d2c5b61cb1ea1e0b0f95d", weth: "0x4200000000000000000000000000000000000006", stables: ["0x0200c29006150606b650577bbe7b6248f58470c1", "0x2d270e6886d130d724215a266106e6832161eaed"] },
};

function pad32(hex) {
  return String(hex).replace(/^0x/, "").padStart(64, "0");
}
function simAddr(a) {
  return pad32(String(a).toLowerCase());
}
function simUint(n) {
  return pad32(BigInt(n).toString(16));
}
function simWord(raw, i) {
  return BigInt("0x" + raw.slice(2 + 64 * i, 2 + 64 * (i + 1)));
}
function simDecodeAddr(raw) {
  if (!raw || raw.length < 66) return null;
  return ("0x" + raw.slice(-40)).toLowerCase();
}

async function rpcMethod(rpcs, method, params) {
  const list = (Array.isArray(rpcs) ? rpcs : []).filter(Boolean);
  for (const rpc of list) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      let j;
      try {
        const res = await fetch(rpc, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json", "User-Agent": "gas-watch/1.0" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        if (!res.ok) continue;
        j = await res.json();
      } finally {
        clearTimeout(timer);
      }
      if (!j || j.error || j.result == null) continue;
      return j.result;
    } catch {
      continue;
    }
  }
  return null;
}

async function simPair(rpcs, factory, a, b) {
  const raw = await rpcMethod(rpcs, "eth_call", [{ to: factory, data: "0xe6a43905" + simAddr(a) + simAddr(b) }, "latest"]);
  const pair = simDecodeAddr(raw);
  if (!pair || /^0x0+$/.test(pair)) return null;
  return pair;
}

function buyCalldata(path, to, deadline) {
  return "0xb6f9de95" + simUint(0) + simUint(128) + simAddr(to) + simUint(deadline) + simUint(path.length) + path.map(simAddr).join("");
}
function sellCalldata(amountIn, path, to, deadline) {
  return "0x5c11d795" + simUint(amountIn) + simUint(0) + simUint(160) + simAddr(to) + simUint(deadline) + simUint(path.length) + path.map(simAddr).join("");
}
function quoteCalldata(amountIn, path) {
  return "0xd06ca61f" + simUint(amountIn) + simUint(64) + simUint(path.length) + path.map(simAddr).join("");
}

function measuredPct(expected, got) {
  if (expected <= 0n) return null;
  const pct = Number((expected - got) * 100000n / expected) / 1000;
  if (!Number.isFinite(pct)) return null;
  if (pct < -1) return null;
  if (pct < 0) return 0;
  if (pct > 100) return 100;
  return pct;
}

/** Self simulation on public RPC: buy then sell on a v2 pair, compare with getAmountsOut. */
async function fromRpcSimulation(chainId, addr, rpcs, sec) {
  const dex = SIM_DEX[chainId];
  if (!dex) {
    sec.notes.push("rpc-sim:unsupported_chain");
    return false;
  }
  sec.sourcesTried.push("rpc-sim");
  const rpcList = (Array.isArray(rpcs) && rpcs.length ? rpcs : DEFAULT_RPCS[chainId]) || [];
  const token = addr.toLowerCase();
  let buyPath = null;
  if (await simPair(rpcList, dex.factory, token, dex.weth)) buyPath = [dex.weth, token];
  else {
    for (const stable of dex.stables) {
      if ((await simPair(rpcList, dex.factory, token, stable)) && (await simPair(rpcList, dex.factory, dex.weth, stable))) {
        buyPath = [dex.weth, stable, token];
        break;
      }
    }
  }
  if (!buyPath) {
    sec.notes.push("rpc-sim:no_v2_path");
    return false;
  }

  const amountIn = 10n ** 16n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 7200);
  const quoteRaw = await rpcMethod(rpcList, "eth_call", [{ to: dex.router, data: quoteCalldata(amountIn, buyPath) }, "latest"]);
  if (!quoteRaw || quoteRaw === "0x") {
    sec.notes.push("rpc-sim:quote_failed");
    return false;
  }
  const expected = simWord(quoteRaw, 2 + buyPath.length - 1);
  const buyData = buyCalldata(buyPath, SIM_BUYER, deadline);
  const overrides = { [SIM_BUYER]: { balance: "0x" + (10n ** 19n).toString(16) } };
  const buySim = await rpcMethod(rpcList, "eth_simulateV1", [{
    blockStateCalls: [{ stateOverrides: overrides, calls: [
      { from: SIM_BUYER, to: dex.router, data: buyData, value: "0x" + amountIn.toString(16) },
      { from: SIM_BUYER, to: token, data: "0x70a08231" + simAddr(SIM_BUYER) },
    ] }],
    validation: false,
  }, "latest"]);
  const buyCalls = buySim && buySim[0] && buySim[0].calls;
  if (!buyCalls || !buyCalls[0]) {
    sec.notes.push("rpc-sim:buy_no_result");
    return false;
  }
  if (buyCalls[0].status !== "0x1") {
    sec.notes.push("rpc-sim:buy_reverted");
    return false;
  }
  const got = buyCalls[1] && buyCalls[1].status === "0x1" && buyCalls[1].returnData && buyCalls[1].returnData !== "0x"
    ? BigInt(buyCalls[1].returnData)
    : 0n;
  const buyTax = measuredPct(expected, got);
  if (got === 0n) {
    applyHoneypot(sec, true, "rpc-sim");
    sec.notes.push("rpc-sim:buy_got_zero");
    return true;
  }

  const sellPath = [...buyPath].reverse();
  const sellSim = await rpcMethod(rpcList, "eth_simulateV1", [{
    blockStateCalls: [{ stateOverrides: overrides, calls: [
      { from: SIM_BUYER, to: dex.router, data: buyData, value: "0x" + amountIn.toString(16) },
      { from: SIM_BUYER, to: dex.router, data: quoteCalldata(got, sellPath) },
      { from: SIM_BUYER, to: token, data: "0x095ea7b3" + simAddr(dex.router) + simUint((1n << 256n) - 1n) },
      { from: SIM_BUYER, to: dex.router, data: sellCalldata(got, sellPath, SIM_BUYER, deadline) },
      { from: SIM_BUYER, to: dex.weth, data: "0x70a08231" + simAddr(SIM_BUYER) },
    ] }],
    validation: false,
  }, "latest"]);
  const sellCalls = sellSim && sellSim[0] && sellSim[0].calls;
  if (!sellCalls || !sellCalls[3]) {
    sec.notes.push("rpc-sim:sell_no_result");
    if (buyTax != null) applyTaxPct(sec, buyTax, null, "rpc-sim");
    return buyTax != null;
  }
  if (sellCalls[3].status !== "0x1") {
    applyHoneypot(sec, true, "rpc-sim");
    sec.notes.push("rpc-sim:sell_reverted");
    if (buyTax != null) applyTaxPct(sec, buyTax, null, "rpc-sim");
    return true;
  }
  let sellTax = null;
  if (sellCalls[1] && sellCalls[1].status === "0x1" && sellCalls[1].returnData && sellCalls[1].returnData !== "0x" && sellCalls[4] && sellCalls[4].status === "0x1") {
    const expSell = simWord(sellCalls[1].returnData, 2 + sellPath.length - 1);
    const gotSell = BigInt(sellCalls[4].returnData);
    sellTax = measuredPct(expSell, gotSell);
  }
  if (buyTax != null || sellTax != null) applyTaxPct(sec, buyTax, sellTax, "rpc-sim");
  applyHoneypot(sec, false, "rpc-sim");
  sec.notes.push("rpc-sim:buy=" + buyTax + ",sell=" + sellTax);
  return true;
}


const SIM_V3 = {
  1: { factory: "0x1f98431c8ad98523631ae4a59f267346ea31f984", quoter: "0x61ffe014ba17989e743c5f6cb21bf9697530b21e", router: "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45", weth: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", stables: ["0xdac17f958d2ee523a2206206994597c13d831ec7", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"], fees: [100, 500, 3000, 10000] },
  56: { factory: "0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865", quoter: "0xb048bbc1ee6b733fffcfb9e9cef7375518e25997", router: "0x13f4ea83d0bd40e75c8222255bc855a974568dd4", weth: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", stables: ["0x55d398326f99059ff775485246999027b3197955", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d"], fees: [100, 500, 2500, 10000] },
  8453: { factory: "0x33128a8fc17869897dce68ed026d694621f6fdfd", quoter: "0x3d4e44eb1374240ce5f1b871ab261cd16335b76a", router: "0x2626664c2603336e57b271c5c0b26f421741e481", weth: "0x4200000000000000000000000000000000000006", stables: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca"], fees: [100, 500, 3000, 10000] },
  // Ink: Reservoir SwapRouter02 / QuoterV2 / UniswapV3Factory
  57073: { factory: "0x640887a9ba3a9c53ed27d0f7e8246a4f933f3424", quoter: "0x96b572d2d880cf2fa2563651bd23ade6f5516652", router: "0x177778f19e89dd1012bdbe603f144088a95c4b53", weth: "0x4200000000000000000000000000000000000006", stables: ["0x0200c29006150606b650577bbe7b6248f58470c1", "0x2d270e6886d130d724215a266106e6832161eaed"], fees: [100, 500, 3000, 10000] },
};

async function v3BestPool(rpcList, dex, a, b) {
  let best = null;
  for (const fee of dex.fees) {
    const raw = await rpcMethod(rpcList, "eth_call", [{ to: dex.factory, data: "0x1698ee82" + simAddr(a) + simAddr(b) + simUint(fee) }, "latest"]);
    const pool = simDecodeAddr(raw);
    if (!pool || /^0x0+$/.test(pool)) continue;
    const liqRaw = await rpcMethod(rpcList, "eth_call", [{ to: pool, data: "0x1a686502" }, "latest"]);
    if (!liqRaw || liqRaw === "0x") continue;
    let liq = 0n;
    try { liq = BigInt(liqRaw); } catch { continue; }
    if (liq <= 0n) continue;
    if (!best || liq > best.liq) best = { pool, fee, liq };
  }
  return best;
}

function v3QuoteSingle(tokenIn, tokenOut, amount, fee) {
  return "0xc6a5026a" + simAddr(tokenIn) + simAddr(tokenOut) + simUint(amount) + simUint(fee) + simUint(0);
}
function v3SwapSingle(tokenIn, tokenOut, fee, amount, to) {
  return "0x04e45aaf" + simAddr(tokenIn) + simAddr(tokenOut) + simUint(fee) + simAddr(to) + simUint(amount) + simUint(0) + simUint(0);
}
function v3Path(hops) {
  // hops: [{token, feeToNext?}] sequence of tokens with fee between
  let out = hops[0].token.toLowerCase().replace(/^0x/, "");
  for (let i = 1; i < hops.length; i++) {
    out += BigInt(hops[i - 1].fee).toString(16).padStart(6, "0");
    out += hops[i].token.toLowerCase().replace(/^0x/, "");
  }
  return out;
}
function v3QuotePath(pathHex, amount) {
  const bytes = pathHex.length / 2;
  const padded = pathHex + "0".repeat((64 - (pathHex.length % 64)) % 64);
  return "0xcdca1753" + simUint(64) + simUint(amount) + simUint(bytes) + padded;
}
function v3SwapPath(pathHex, amount, to) {
  const bytes = pathHex.length / 2;
  const padded = pathHex + "0".repeat((64 - (pathHex.length % 64)) % 64);
  return "0xb858183f" + simUint(32) + simUint(128) + simAddr(to) + simUint(amount) + simUint(0) + simUint(bytes) + padded;
}

/** If v2 simulation could not confirm tax, simulate a Uniswap/Pancake v3 buy and sell. */
async function fromRpcSimulationV3(chainId, addr, rpcs, sec) {
  const dex = SIM_V3[chainId];
  if (!dex) return false;
  sec.sourcesTried.push("rpc-sim-v3");
  const rpcList = (Array.isArray(rpcs) && rpcs.length ? rpcs : DEFAULT_RPCS[chainId]) || [];
  const token = addr.toLowerCase();
  const direct = await v3BestPool(rpcList, dex, dex.weth, token);
  let route = null;
  if (direct) route = { kind: "single", fee: direct.fee, path: null };
  else {
    for (const stable of dex.stables) {
      const a = await v3BestPool(rpcList, dex, dex.weth, stable);
      const b = await v3BestPool(rpcList, dex, stable, token);
      if (a && b) {
        route = {
          kind: "path",
          buyPath: v3Path([{ token: dex.weth, fee: a.fee }, { token: stable, fee: b.fee }, { token }]),
          sellPath: v3Path([{ token, fee: b.fee }, { token: stable, fee: a.fee }, { token: dex.weth }]),
        };
        break;
      }
    }
  }
  if (!route) {
    sec.notes.push("rpc-sim-v3:no_pool");
    return false;
  }

  const amountIn = 10n ** 16n;
  const quoteData = route.kind === "single"
    ? v3QuoteSingle(dex.weth, token, amountIn, route.fee)
    : v3QuotePath(route.buyPath, amountIn);
  const quoteRaw = await rpcMethod(rpcList, "eth_call", [{ to: dex.quoter, data: quoteData }, "latest"]);
  if (!quoteRaw || quoteRaw === "0x" || quoteRaw.length < 66) {
    sec.notes.push("rpc-sim-v3:quote_failed");
    return false;
  }
  const expected = BigInt("0x" + quoteRaw.slice(2, 66));
  const buyData = route.kind === "single"
    ? v3SwapSingle(dex.weth, token, route.fee, amountIn, SIM_BUYER)
    : v3SwapPath(route.buyPath, amountIn, SIM_BUYER);
  const overrides = { [SIM_BUYER]: { balance: "0x" + (10n ** 19n).toString(16) } };
  const max = (1n << 256n) - 1n;
  const buyPrefix = [
    { from: SIM_BUYER, to: dex.weth, data: "0xd0e30db0", value: "0x" + amountIn.toString(16) },
    { from: SIM_BUYER, to: dex.weth, data: "0x095ea7b3" + simAddr(dex.router) + simUint(max) },
    { from: SIM_BUYER, to: dex.router, data: buyData },
    { from: SIM_BUYER, to: token, data: "0x70a08231" + simAddr(SIM_BUYER) },
  ];
  const buySim = await rpcMethod(rpcList, "eth_simulateV1", [{
    blockStateCalls: [{ stateOverrides: overrides, calls: buyPrefix }],
    validation: false,
  }, "latest"]);
  const buyCalls = buySim && buySim[0] && buySim[0].calls;
  if (!buyCalls || !buyCalls[2]) {
    sec.notes.push("rpc-sim-v3:buy_no_result");
    return false;
  }
  if (buyCalls[2].status !== "0x1") {
    sec.notes.push("rpc-sim-v3:buy_reverted");
    return false;
  }
  const got = buyCalls[3] && buyCalls[3].status === "0x1" && buyCalls[3].returnData && buyCalls[3].returnData !== "0x"
    ? BigInt(buyCalls[3].returnData)
    : 0n;
  const buyTax = measuredPct(expected, got);
  if (got === 0n) {
    applyHoneypot(sec, true, "rpc-sim-v3");
    sec.notes.push("rpc-sim-v3:buy_got_zero");
    return true;
  }

  const sellQuote = route.kind === "single"
    ? v3QuoteSingle(token, dex.weth, got, route.fee)
    : v3QuotePath(route.sellPath, got);
  const sellData = route.kind === "single"
    ? v3SwapSingle(token, dex.weth, route.fee, got, SIM_BUYER)
    : v3SwapPath(route.sellPath, got, SIM_BUYER);
  const sellSim = await rpcMethod(rpcList, "eth_simulateV1", [{
    blockStateCalls: [{ stateOverrides: overrides, calls: [
      ...buyPrefix,
      { from: SIM_BUYER, to: dex.quoter, data: sellQuote },
      { from: SIM_BUYER, to: token, data: "0x095ea7b3" + simAddr(dex.router) + simUint(max) },
      { from: SIM_BUYER, to: dex.router, data: sellData },
      { from: SIM_BUYER, to: dex.weth, data: "0x70a08231" + simAddr(SIM_BUYER) },
    ] }],
    validation: false,
  }, "latest"]);
  const sellCalls = sellSim && sellSim[0] && sellSim[0].calls;
  if (!sellCalls || !sellCalls[6]) {
    sec.notes.push("rpc-sim-v3:sell_no_result");
    if (buyTax != null) applyTaxPct(sec, buyTax, null, "rpc-sim-v3");
    return buyTax != null;
  }
  if (sellCalls[6].status !== "0x1") {
    applyHoneypot(sec, true, "rpc-sim-v3");
    sec.notes.push("rpc-sim-v3:sell_reverted");
    if (buyTax != null) applyTaxPct(sec, buyTax, null, "rpc-sim-v3");
    return true;
  }
  let sellTax = null;
  if (sellCalls[4] && sellCalls[4].status === "0x1" && sellCalls[4].returnData && sellCalls[4].returnData !== "0x" && sellCalls[7] && sellCalls[7].status === "0x1") {
    const expSell = BigInt("0x" + sellCalls[4].returnData.slice(2, 66));
    const gotSell = BigInt(sellCalls[7].returnData);
    sellTax = measuredPct(expSell, gotSell);
  }
  if (buyTax != null || sellTax != null) applyTaxPct(sec, buyTax, sellTax, "rpc-sim-v3");
  applyHoneypot(sec, false, "rpc-sim-v3");
  sec.notes.push("rpc-sim-v3:buy=" + buyTax + ",sell=" + sellTax);
  return true;
}

/**
 * Unified multi-source security snapshot.
 * Tries GoPlus → honeypot.is → on-chain tax until tax+honeypot confirmed when possible.
 */
export async function getTokenSecurity(chainId, addr, rpcs) {
  const sec = emptySecurity();
  if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) {
    sec.notes.push("bad_addr");
    return sec;
  }
  if (!(chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196 || chainId === 57073)) {
    sec.notes.push("unsupported_chain");
    return sec;
  }
  loadDiskSecurityCache();
  const key = cacheKey(chainId, addr);
  const cached = securityCache[key];
  if (securityFresh(cached) && cached.sec) return { ...cached.sec };

  await acquireSecuritySlot();
  try {
    // Re-check cache after waiting for a slot (another worker may have filled it).
    const cached2 = securityCache[key];
    if (securityFresh(cached2) && cached2.sec) return { ...cached2.sec };

    // Owner on-chain first (authoritative for unrenounce when present)
    const rpcList = (Array.isArray(rpcs) && rpcs.length ? rpcs : DEFAULT_RPCS[chainId]) || [];
    const chain = await ethCallOwner(rpcList, addr.toLowerCase());
    if (chain.kind === "owner") {
      sec.unrenounced = true;
      sec.unrenouncedConfirmed = true;
      sec.notes.push("owner():" + chain.owner);
    } else if (chain.kind === "zero") {
      sec.unrenounced = false;
      sec.unrenouncedConfirmed = true;
      sec.notes.push("owner():zero");
    }

    // Try free sources. Stop once tax+honeypot are confirmed or already blocked.
    await fromGoPlus(chainId, addr, sec);
    const done = () =>
      sec.highTax || sec.honeypot || (sec.taxConfirmed && sec.honeypotConfirmed);
    if (!done()) await fromOnchainTax(chainId, addr, rpcList, sec);
    // Public-RPC buy/sell simulation confirms tax and whether the token can be sold.
    if (!done()) await fromRpcSimulation(chainId, addr, rpcList, sec);
    if (!done()) await fromRpcSimulationV3(chainId, addr, rpcList, sec);
    if (!done()) await fromHoneypotIs(chainId, addr, sec);

    // If owner() unknown and still no renounce proof, and token is closed-source, block as unrenounced.
    if (!sec.unrenouncedConfirmed && (chain.kind === "unknown" || chain.kind === "empty")) {
      if (sec.isOpenSource === "0") {
        sec.unrenounced = true;
        sec.unrenouncedConfirmed = true;
        sec.notes.push("closed_source_owner_unknown");
      }
    }

    const ttl =
      sec.honeypot || sec.highTax || sec.unrenounced
        ? 30 * 24 * 3600 * 1000
        : sec.taxConfirmed && sec.honeypotConfirmed
          ? 6 * 3600 * 1000
          : 5 * 60 * 1000;
    securityCache[key] = { sec: { ...sec }, expiresAt: Date.now() + ttl };
    scheduleDiskSecurityFlush();

    if (sec.honeypotConfirmed) {
      remember(chainId, addr, sec.honeypot, sec.sourceUsed || "multi", ttl);
    }
    if (sec.unrenouncedConfirmed) {
      rememberUnrenounced(chainId, addr, sec.unrenounced, "multi", ttl);
    }

    return sec;
  } finally {
    releaseSecuritySlot();
  }
}

/** @returns {Promise<boolean>} true only when confirmed honeypot */
export async function isHoneypotToken(chainId, addr, rpcs) {
  if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return false;
  const key = cacheKey(chainId, addr);
  const cached = cache[key];
  if (cacheFresh(cached)) return !!cached.honeypot;
  const sec = await getTokenSecurity(chainId, addr, rpcs);
  return !!sec.honeypot;
}

/**
 * True only when we have positive evidence the contract owner was NOT renounced.
 * Unknown / no owner() → false (do not block on unrenounce alone).
 * Blocking unknown Ownable-less tokens would mis-hit many normal projects.
 */
export async function isUnrenouncedToken(chainId, addr, rpcs) {
  if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return false;
  const key = cacheKey(chainId, addr);
  const cached = unrenounceCache[key];
  if (unrenounceFresh(cached)) return !!cached.unrenounced;
  const sec = await getTokenSecurity(chainId, addr, rpcs);
  return !!(sec.unrenouncedConfirmed && sec.unrenounced);
}

/** Buy or sell tax > 1.6% → true. Unknown → false (caller must check confirmed). */
export async function isHighTaxToken(chainId, addr, rpcs) {
  const sec = await getTokenSecurity(chainId, addr, rpcs);
  return !!sec.highTax;
}

/**
 * Hide / do not Feishu-alert if:
 * - confirmed honeypot OR unrenounced OR high tax
 * - OR tax/honeypot could not be confirmed from any source (security_unconfirmed)
 *
 * Unrenounce unknown alone does NOT block (would mis-hit Ownable-less tokens);
 * tax+honeypot must still be confirmed for a pass.
 */

/** Burn / dead addresses excluded from holder concentration. */
const BURN_ADDRS = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
  "0x0000000000000000000000000000000000000001",
]);
const LP_TAG_RE = /pancake|uniswap|sushiswap|aerodrome|baseswap|camelot|traderjoe|thena|curve|velodrome|ramses|solidly|inkyswap|reservoir/i;

/**
 * Top1-10 holder concentration from GoPlus holders list.
 * Excludes burn/dead and tagged DEX LP pools. Keeps other contracts (dev/vesting).
 * @returns {Promise<{ pct: number|null, counted: number, source: string|null, notes: string[] }>}
 */
export async function fetchTop10HolderPct(chainId, addr) {
  const out = { pct: null, counted: 0, source: null, notes: [] };
  if (!(chainId === 1 || chainId === 56 || chainId === 8453)) {
    out.notes.push("holders:goplus_unsupported_chain");
    return out;
  }
  const url =
    "https://api.gopluslabs.io/api/v1/token_security/" +
    chainId +
    "?contract_addresses=" +
    String(addr).toLowerCase();
  let r = await fetchJson(url, 5000);
  if (r.json && Number(r.json.code) === 4029) {
    await new Promise((res) => setTimeout(res, 1200));
    r = await fetchJson(url, 5000);
  }
  if (!r.json || Number(r.json.code) !== 1) {
    out.notes.push("holders:goplus_fail:" + ((r.json && r.json.code) || r.status || "err"));
    return out;
  }
  let info = (r.json.result && (r.json.result[String(addr).toLowerCase()] || r.json.result[addr])) || null;
  if (!info && r.json.result) {
    const vals = Object.keys(r.json.result);
    if (vals.length === 1) info = r.json.result[vals[0]];
  }
  const holders = (info && info.holders) || [];
  if (!holders.length) {
    out.notes.push("holders:empty");
    return out;
  }
  const kept = [];
  for (const h of holders) {
    const a = String(h.address || "").toLowerCase();
    const tag = String(h.tag || "");
    if (!a || BURN_ADDRS.has(a) || /dead$/i.test(a)) continue;
    if (tag && LP_TAG_RE.test(tag)) continue;
    const pct = Number(h.percent);
    if (!Number.isFinite(pct)) continue;
    kept.push(pct * 100);
  }
  const top = kept.slice(0, 10);
  out.counted = top.length;
  out.pct = top.reduce((s, x) => s + x, 0);
  out.source = "goplus";
  return out;
}

/** General chains: block when top1-10 > 33%. Ink (new chain): > 35%. */
export function holderConcentrationLimit(chainId) {
  return Number(chainId) === 57073 ? 35 : 33;
}

function decisionFromSec(sec) {
  if (sec.honeypot) return { blocked: true, reason: "honeypot", security: sec };
  if (sec.unrenouncedConfirmed && sec.unrenounced) {
    return { blocked: true, reason: "unrenounced", security: sec };
  }
  if (sec.highTax) return { blocked: true, reason: "high_tax", security: sec };
  if (sec.holderConcentrated) {
    return { blocked: true, reason: "holder_concentration", security: sec };
  }
  if (!sec.taxConfirmed || !sec.honeypotConfirmed) {
    return { blocked: true, reason: "security_unconfirmed", security: sec };
  }
  return { blocked: false, reason: null, security: sec };
}

/** Sync read of fresh disk/memory security cache. null = miss. */
export function peekBlockedFromCache(chainId, addr) {
  if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return null;
  loadDiskSecurityCache();
  const cached = securityCache[cacheKey(chainId, addr)];
  if (!securityFresh(cached) || !cached.sec) return null;
  return decisionFromSec({ ...cached.sec });
}

export async function isBlockedToken(chainId, addr, rpcs) {
  const sec = await getTokenSecurity(chainId, addr, rpcs);
  // Holder concentration (GoPlus). Fail-open on API miss; block only when measured over limit.
  if (!sec.holderConcentrated && sec.holderTop10Pct == null) {
    try {
      const lim = holderConcentrationLimit(chainId);
      const h = await fetchTop10HolderPct(chainId, addr);
      if (h.pct != null && h.counted > 0) {
        sec.holderTop10Pct = h.pct;
        sec.notes.push("holders:top10=" + h.pct.toFixed(2) + "%/" + lim + "%");
        if (h.pct > lim) {
          sec.holderConcentrated = true;
          sec.notes.push("holders:concentrated");
        }
      }
    } catch (e) {
      sec.notes.push("holders:err");
    }
  }
  return decisionFromSec(sec);
}
