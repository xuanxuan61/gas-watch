// Graded alert helpers for Actions monitor (Node). Same thresholds as live.js.
export const WINDOW_MS = 15 * 60 * 1000;
export const TRACK_GRACE_MS = 45 * 60 * 1000; // Actions is slower; keep longer

export function windowUniques(events, now, offset) {
  const start = now - (offset + 1) * WINDOW_MS;
  const end = now - offset * WINDOW_MS;
  const set = new Set();
  for (const e of events || []) {
    if (e.t >= start && e.t < end) set.add(e.addr);
  }
  return set.size;
}

export function mergeParticipants(proj, addrMap, t) {
  if (!proj.events) proj.events = [];
  for (const addr of Object.keys(addrMap || {})) {
    proj.events.push({ t, addr });
  }
  const cut = t - 2 * WINDOW_MS - 60000;
  proj.events = proj.events.filter((e) => e.t >= cut);
}

export function evalParticipantAlerts(proj, now) {
  const cur = windowUniques(proj.events, now, 0);
  const prev = windowUniques(proj.events, now, 1);
  const out = [];
  if (!proj.firstAlert) {
    const doubled = prev === 0 ? cur >= 8 : cur >= prev * 2;
    if (cur >= 8 && doubled) {
      proj.firstAlert = { t: now, uniqueCount: cur, prevUnique: prev };
      out.push({
        n: 1,
        reason:
          "15 分钟内唯一参与地址 " +
          cur +
          " 个" +
          (prev === 0 ? "（前一窗口几乎无人）" : "，约为前一窗口 " + prev + " 的 " + (cur / Math.max(prev, 1)).toFixed(1) + " 倍") +
          "，疑似 FOMO 加速",
      });
    }
  } else if (!proj.secondAlert) {
    if (cur >= proj.firstAlert.uniqueCount * 2) {
      proj.secondAlert = { t: now, uniqueCount: cur };
      out.push({
        n: 2,
        reason: "15 分钟唯一参与地址 " + cur + "，较第一次报警时的 " + proj.firstAlert.uniqueCount + " 再翻倍",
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
    return out;
  }
  proj.priceUnknown = false;
  proj.priceNow = price;
  if (proj.priceStart == null) {
    proj.priceStart = price;
    return out;
  }
  if (!proj.firstAlert) {
    if (price >= proj.priceStart * 1.3) {
      proj.firstAlert = { t: Date.now(), price, priceStart: proj.priceStart };
      const pct = ((price / proj.priceStart - 1) * 100).toFixed(1);
      out.push({
        n: 1,
        reason: "相对异动开始价上涨 " + pct + "%（起点 $" + proj.priceStart + " → 现价 $" + price + "，阈值 ≥30%）",
      });
    }
  } else if (!proj.secondAlert && proj.firstAlert.price) {
    if (price >= proj.firstAlert.price * 1.5) {
      proj.secondAlert = { t: Date.now(), price };
      const pct = ((price / proj.firstAlert.price - 1) * 100).toFixed(1);
      out.push({
        n: 2,
        reason: "相对第一次报警价再涨 " + pct + "%（一报 $" + proj.firstAlert.price + " → 现价 $" + price + "，阈值 ≥50%）",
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
