// Graded alert helpers for Actions monitor (Node). Same thresholds as live.js v3.
export const CHECK_WINDOW = 5;
export const FIRST_ADDR_DELTA = 20;
export const SECOND_ADDR_DELTA = 60;
export const TRACK_GRACE_MS = 45 * 60 * 1000; // Actions is slower; keep longer

/** Minimum Dex liquidity (USD) required before Feishu/token alert. */
export const MIN_LIQUIDITY_USD = 5000;
/** Start price below this is treated as bogus quote (not "cheap meme"). */
export const MIN_SANE_PRICE_USD = 1e-12;
/** One-shot move above this percent is treated as bogus quote. */
export const MAX_SANE_MOVE_PCT = 1000;

export function mergeSeen(proj, addrMap) {
  if (!proj.seenAddrs) proj.seenAddrs = {};
  for (const addr of Object.keys(addrMap || {})) {
    if (addr) proj.seenAddrs[addr] = 1;
  }
}

/** @deprecated keep name for older call sites that still push timed events */
export function mergeParticipants(proj, addrMap, t) {
  // TOKEN grading uses price only; do not accumulate address sets for tokens.
  if (!(proj && proj.kind === "TOKEN")) mergeSeen(proj, addrMap);
  if (!proj.events) proj.events = [];
  // Do not append to proj.events any more: nothing reads it and it grew without bound.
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
 * - next 5 checks: +≥20 new unique addrs → first alert
 * - after first, next 5 checks: +≥60 new unique since first → second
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

function movePct(from, to) {
  if (!(from > 0) || !(to > 0)) return null;
  return (to / from - 1) * 100;
}

/**
 * Token alerts with liquidity + sane-quote gates.
 * @param proj tracker project
 * @param market { price:number|null, liquidityUsd:number|null } | number|null
 *   number kept for backward compat (= price only, liquidity unknown)
 */
export function evalTokenAlerts(proj, market) {
  const out = [];
  let price = null;
  let liquidityUsd = null;
  if (market != null && typeof market === "object") {
    price = market.price != null ? Number(market.price) : null;
    liquidityUsd =
      market.liquidityUsd != null && Number.isFinite(Number(market.liquidityUsd))
        ? Number(market.liquidityUsd)
        : null;
  } else if (typeof market === "number") {
    price = market;
  }

  if (price == null || !(price > 0)) {
    proj.priceUnknown = true;
    proj.priceNow = null;
    proj.liquidityUsd = liquidityUsd;
    if (!proj.priceBootstrapped) proj.priceBootstrapped = true;
    return out;
  }

  // Bogus absolute price: do not treat as a valid start or alert.
  if (price < MIN_SANE_PRICE_USD) {
    proj.priceUnknown = true;
    proj.priceNow = price;
    proj.liquidityUsd = liquidityUsd;
    proj.priceBogus = true;
    if (!proj.priceBootstrapped) proj.priceBootstrapped = true;
    return out;
  }

  proj.priceUnknown = false;
  proj.priceBogus = false;
  proj.priceNow = price;
  proj.liquidityUsd = liquidityUsd;

  if (!proj.priceBootstrapped || proj.priceStart == null) {
    // Only bootstrap a sane start price.
    if (price >= MIN_SANE_PRICE_USD) {
      proj.priceStart = price;
      proj.priceBootstrapped = true;
    }
    return out;
  }

  // If stored start was absurd (legacy), reset rather than alert.
  if (proj.priceStart < MIN_SANE_PRICE_USD) {
    proj.priceStart = price;
    return out;
  }

  const pctFromStart = movePct(proj.priceStart, price);

  // Liquidity gate: below min → no alert. Unknown liquidity → no alert (do not invent).
  if (liquidityUsd == null || !(liquidityUsd >= MIN_LIQUIDITY_USD)) {
    return out;
  }

  if (!proj.firstAlert) {
    if (pctFromStart != null && pctFromStart > MAX_SANE_MOVE_PCT) {
      // Absurd one-shot move from start: do not alert; refresh start to current sane price.
      proj.priceStart = price;
      return out;
    }
    if (price >= proj.priceStart * 1.2) {
      proj.firstAlert = { t: Date.now(), price, priceStart: proj.priceStart, liquidityUsd };
      const pct = pctFromStart.toFixed(1);
      out.push({
        n: 1,
        reason:
          "相对异动开始价上涨 " +
          pct +
          "%（起点 $" +
          proj.priceStart +
          " → 现价 $" +
          price +
          "，阈值 ≥20%；流动性 $" +
          Math.round(liquidityUsd) +
          "）",
      });
    }
  } else if (!proj.secondAlert && proj.firstAlert.price) {
    const pctFromFirst = movePct(proj.firstAlert.price, price);
    if (pctFromFirst != null && pctFromFirst > MAX_SANE_MOVE_PCT) {
      return out;
    }
    // Re-check liquidity before second alert.
    if (!(liquidityUsd >= MIN_LIQUIDITY_USD)) return out;
    if (price >= proj.firstAlert.price * 1.3) {
      proj.secondAlert = { t: Date.now(), price, liquidityUsd };
      const pct = pctFromFirst.toFixed(1);
      out.push({
        n: 2,
        reason:
          "相对第一次报警价再涨 " +
          pct +
          "%（一报 $" +
          proj.firstAlert.price +
          " → 现价 $" +
          price +
          "，阈值 ≥30%；流动性 $" +
          Math.round(liquidityUsd) +
          "）",
      });
    }
  }
  return out;
}

/**
 * Fetch price + best-pair liquidity from DexScreener, with GeckoTerminal price fallback.
 * Liquidity unknown stays null (never invent). Gecko path cannot provide liquidity.
 * @returns {Promise<{ price: number|null, liquidityUsd: number|null }>}
 */
export async function fetchTokenMarket(chainId, tokenAddr) {
  if (!tokenAddr) return { price: null, liquidityUsd: null };
  const addr = String(tokenAddr).toLowerCase();
  const chainMap = { 1: "ethereum", 56: "bsc", 8453: "base", 196: "xlayer" };
  const geckoNet = { 1: "eth", 56: "bsc", 8453: "base", 196: "x-layer" };

  async function fromDex() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const res = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + addr, {
        signal: ctrl.signal,
        headers: { "User-Agent": "gas-watch/1.0" },
      });
      if (!res.ok) return null;
      const j = await res.json();
      const pairs = j.pairs || [];
      const want = chainMap[chainId];
      let bestPrice = null;
      let bestLiq = -1;
      let bestLiqKnown = null;
      for (const pass of [0, 1]) {
        for (const p of pairs) {
          if (pass === 0 && want && p.chainId && String(p.chainId).toLowerCase() !== want) continue;
          const liq = p.liquidity?.usd != null ? Number(p.liquidity.usd) : null;
          const price = p.priceUsd != null ? Number(p.priceUsd) : NaN;
          if (!Number.isFinite(price) || price <= 0) continue;
          const liqRank = liq != null && Number.isFinite(liq) ? liq : -1;
          if (liqRank >= bestLiq) {
            bestLiq = liqRank;
            bestPrice = price;
            bestLiqKnown = liq != null && Number.isFinite(liq) ? liq : null;
          }
        }
        if (bestPrice != null) break;
      }
      if (bestPrice == null) return null;
      return { price: bestPrice, liquidityUsd: bestLiqKnown };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fromGecko() {
    const net = geckoNet[chainId];
    if (!net) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const url = "https://api.geckoterminal.com/api/v2/simple/networks/" + net + "/token_price/" + addr;
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { "User-Agent": "gas-watch/1.0", Accept: "application/json" },
      });
      if (!res.ok) return null;
      const j = await res.json();
      const raw = j && j.data && j.data.attributes && j.data.attributes.token_prices
        ? j.data.attributes.token_prices[addr]
        : null;
      const price = raw != null ? Number(raw) : NaN;
      if (!(Number.isFinite(price) && price > 0)) return null;
      // Gecko simple price has no liquidity — leave null (do not invent).
      return { price, liquidityUsd: null };
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    const a = await fromDex();
    if (a != null) return a;
  } catch { /* fall through */ }
  try {
    const b = await fromGecko();
    if (b != null) return b;
  } catch { /* fall through */ }
  return { price: null, liquidityUsd: null };
}

/** @deprecated prefer fetchTokenMarket; returns price number or null */
export async function fetchTokenPriceUsd(chainId, tokenAddr) {
  const m = await fetchTokenMarket(chainId, tokenAddr);
  return m.price;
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

/**
 * NFT mintability for Feishu:
 * - minted >= max (both known) → full, do not alert
 * - max or minted unknown → cannot confirm still mintable, do not alert
 * - minted < max → mintable
 * @returns {"mintable"|"full"|"unknown"}
 */
export function nftMintability(maxSupply, mintedSupply) {
  let max = null;
  let minted = null;
  try { if (maxSupply != null && maxSupply !== "") max = BigInt(maxSupply); } catch { max = null; }
  try { if (mintedSupply != null && mintedSupply !== "") minted = BigInt(mintedSupply); } catch { minted = null; }
  if (max == null || max <= 0n || minted == null || minted < 0n) return "unknown";
  if (minted >= max) return "full";
  return "mintable";
}
