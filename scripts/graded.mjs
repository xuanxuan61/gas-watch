// Graded alert helpers for Actions monitor (Node). Same thresholds as live.js v3.
export const CHECK_WINDOW = 5;
export const FIRST_ADDR_DELTA = 30;
export const SECOND_ADDR_DELTA = 100;
export const TRACK_GRACE_MS = 45 * 60 * 1000; // Actions is slower; keep longer

export function mergeSeen(proj, addrMap) {
  if (!proj.seenAddrs) proj.seenAddrs = {};
  for (const addr of Object.keys(addrMap || {})) {
    if (addr) proj.seenAddrs[addr] = 1;
  }
}

/** @deprecated keep name for older call sites that still push timed events */
export function mergeParticipants(proj, addrMap, t) {
  mergeSeen(proj, addrMap);
  if (!proj.events) proj.events = [];
  for (const addr of Object.keys(addrMap || {})) {
    proj.events.push({ t, addr });
  }
}

function countNewSince(seen, baseline) {
  let n = 0;
  for (const a of Object.keys(seen || {})) {
    if (!baseline || !baseline[a]) n++;
  }
  return n;
}

/**
 * NFT / OTHER / BTC:
 * - discovery check: set baseline, no alert
 * - next 5 checks: +≥30 new unique addrs → first alert
 * - after first, next 5 checks: +≥100 new unique since first → second
 * - window miss → dropped (caller should prune)
 */
export function evalParticipantAlerts(proj) {
  const out = [];
  if (proj.dropped) return out;
  if (!proj.seenAddrs) proj.seenAddrs = {};

  if (!proj.discovered) {
    proj.discovered = true;
    proj.baselineAddrs = { ...proj.seenAddrs };
    proj.checksAfterDiscover = 0;
    return out;
  }

  if (!proj.firstAlert) {
    proj.checksAfterDiscover = (proj.checksAfterDiscover || 0) + 1;
    const newSince = countNewSince(proj.seenAddrs, proj.baselineAddrs);
    const total = Object.keys(proj.seenAddrs).length;
    if (newSince >= FIRST_ADDR_DELTA) {
      proj.firstAlert = {
        t: Date.now(),
        uniqueCount: total,
        newSinceBaseline: newSince,
        addrs: { ...proj.seenAddrs },
      };
      proj.checksAfterFirst = 0;
      out.push({
        n: 1,
        reason:
          "首次归因后 " +
          proj.checksAfterDiscover +
          " 次检测内新增唯一地址 " +
          newSince +
          " 个（阈值 ≥" +
          FIRST_ADDR_DELTA +
          "），当前累计 " +
          total +
          " 个唯一地址",
      });
    } else if (proj.checksAfterDiscover >= CHECK_WINDOW) {
      proj.dropped = true;
    }
  } else if (!proj.secondAlert && !proj.secondWindowClosed) {
    proj.checksAfterFirst = (proj.checksAfterFirst || 0) + 1;
    const new2 = countNewSince(proj.seenAddrs, proj.firstAlert.addrs || {});
    if (proj.checksAfterFirst > CHECK_WINDOW) {
      proj.secondWindowClosed = true;
    } else if (new2 >= SECOND_ADDR_DELTA) {
      proj.secondAlert = {
        t: Date.now(),
        uniqueCount: Object.keys(proj.seenAddrs).length,
        newSinceFirst: new2,
      };
      out.push({
        n: 2,
        reason:
          "第一次报警后 " +
          proj.checksAfterFirst +
          " 次检测内又新增唯一地址 " +
          new2 +
          " 个（阈值 ≥" +
          SECOND_ADDR_DELTA +
          "），重点关注",
      });
    }
  }
  return out;
}

export function evalTokenAlerts(proj, price) {
  const out = [];
  if (price == null || !(price > 0)) {
    proj.priceUnknown = true;
    proj.priceNow = null;
    if (!proj.priceBootstrapped) proj.priceBootstrapped = true;
    return out;
  }
  proj.priceUnknown = false;
  proj.priceNow = price;
  if (!proj.priceBootstrapped || proj.priceStart == null) {
    proj.priceStart = price;
    proj.priceBootstrapped = true;
    return out;
  }
  if (!proj.firstAlert) {
    if (price >= proj.priceStart * 1.3) {
      proj.firstAlert = { t: Date.now(), price, priceStart: proj.priceStart };
      const pct = ((price / proj.priceStart - 1) * 100).toFixed(1);
      out.push({
        n: 1,
        reason:
          "相对异动开始价上涨 " +
          pct +
          "%（起点 $" +
          proj.priceStart +
          " → 现价 $" +
          price +
          "，阈值 ≥30%）",
      });
    }
  } else if (!proj.secondAlert && proj.firstAlert.price) {
    if (price >= proj.firstAlert.price * 1.5) {
      proj.secondAlert = { t: Date.now(), price };
      const pct = ((price / proj.firstAlert.price - 1) * 100).toFixed(1);
      out.push({
        n: 2,
        reason:
          "相对第一次报警价再涨 " +
          pct +
          "%（一报 $" +
          proj.firstAlert.price +
          " → 现价 $" +
          price +
          "，阈值 ≥50%）",
      });
    }
  }
  return out;
}

export async function fetchTokenPriceUsd(chainId, tokenAddr) {
  if (!tokenAddr) return null;
  const chainMap = { 1: "ethereum", 56: "bsc", 8453: "base", 196: "xlayer" };
  try {
    const res = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + tokenAddr, {
      headers: { "User-Agent": "gas-watch/1.0" },
    });
    if (!res.ok) return null;
    const j = await res.json();
    const pairs = j.pairs || [];
    const want = chainMap[chainId];
    let best = null;
    let bestLiq = -1;
    for (const p of pairs) {
      if (want && p.chainId && String(p.chainId).toLowerCase() !== want) continue;
      const liq = p.liquidity?.usd != null ? Number(p.liquidity.usd) : 0;
      const price = p.priceUsd != null ? Number(p.priceUsd) : NaN;
      if (!Number.isFinite(price) || price <= 0) continue;
      if (liq >= bestLiq) {
        bestLiq = liq;
        best = price;
      }
    }
    if (best == null) {
      for (const p of pairs) {
        const liq = p.liquidity?.usd != null ? Number(p.liquidity.usd) : 0;
        const price = p.priceUsd != null ? Number(p.priceUsd) : NaN;
        if (!Number.isFinite(price) || price <= 0) continue;
        if (liq >= bestLiq) {
          bestLiq = liq;
          best = price;
        }
      }
    }
    return best;
  } catch {
    return null;
  }
}

export function classifyFromIdentity(id, hint) {
  if (!id) return hint || "OTHER";
  if (id.standard === "ERC-721" || id.standard === "ERC-1155") return "NFT";
  if (id.standard === "ERC-20") return "TOKEN";
  return hint || "OTHER";
}

export function pruneDropped(tr) {
  for (const key of Object.keys(tr.projects || {})) {
    const p = tr.projects[key];
    if (p.dropped && !p.firstAlert) delete tr.projects[key];
  }
}
