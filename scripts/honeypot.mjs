// Honeypot + ownership-renounce + tax checks for server-side monitor.
// Multi-source: GoPlus → honeypot.is → on-chain common tax views.
// One source rate-limit/timeout/fail → try next. Do NOT treat unknown as pass for Feishu.
// No AI, no paid keys. Free public APIs / public RPCs only.

const cache = Object.create(null);
const unrenounceCache = Object.create(null);
const securityCache = Object.create(null);

const ZERO = "0x0000000000000000000000000000000000000000";
const DEFAULT_RPCS = {
  1: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
  56: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.binance.org"],
  8453: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"],
  196: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"],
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
  // Rate limited → backoff retries before falling through to the next source.
  for (const wait of [1000, 2000, 4000]) {
    if (!(r.json && Number(r.json.code) === 4029)) break;
    sec.notes.push("goplus:4029_retry_" + wait);
    await new Promise((res) => setTimeout(res, wait));
    r = await fetchJson(url, 6000);
  }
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

  // Owner for unrenounce (only if field present)
  if (Object.prototype.hasOwnProperty.call(info, "owner_address")) {
    const owner = String(info.owner_address || "").toLowerCase();
    sec.unrenouncedConfirmed = true;
    sec.unrenounced = !isZeroAddr(owner);
    if (sec.unrenounced) sec.notes.push("goplus:owner=" + owner);
  }

  return sec.taxConfirmed || sec.honeypotConfirmed;
}

/** Source 2: honeypot.is simulation (buyTax/sellTax are percent 0-100). */
async function fromHoneypotIs(chainId, addr, sec) {
  if (!(chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196)) {
    sec.notes.push("honeypot.is:unsupported_chain");
    return false;
  }
  sec.sourcesTried.push("honeypot.is");
  const url =
    "https://api.honeypot.is/v2/IsHoneypot?address=" +
    addr.toLowerCase() +
    "&chainID=" +
    chainId;
  const r = await fetchJson(url, 7000);
  if (!r.json) {
    sec.notes.push("honeypot.is:no_json:" + (r.status || r.text || "err"));
    return false;
  }
  if (r.status === 404 || r.json.error) {
    sec.notes.push("honeypot.is:" + (r.json.error || "404"));
    return false;
  }
  const hpRes = r.json.honeypotResult;
  const sim = r.json.simulationResult || {};
  const buy3 = taxNum(sim.buyTax);
  const sell3 = taxNum(sim.sellTax);
  if (buy3 != null || sell3 != null) {
    applyTaxPct(sec, buy3, sell3, "honeypot.is");
  }
  const risk = r.json.summary && r.json.summary.risk;
  if (hpRes && typeof hpRes.isHoneypot === "boolean") {
    applyHoneypot(
      sec,
      hpRes.isHoneypot || risk === "honeypot" || (sell3 != null && sell3 >= 99),
      "honeypot.is"
    );
  } else if (risk === "honeypot" || (sell3 != null && sell3 >= 99)) {
    applyHoneypot(sec, true, "honeypot.is");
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
  if (!(chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196)) {
    sec.notes.push("unsupported_chain");
    return sec;
  }
  const key = cacheKey(chainId, addr);
  const cached = securityCache[key];
  if (securityFresh(cached) && cached.sec) return { ...cached.sec };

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

  // Try every free source. Merge conservatively: max tax wins, any honeypot wins.
  await fromGoPlus(chainId, addr, sec);
  await fromHoneypotIs(chainId, addr, sec);
  await fromOnchainTax(chainId, addr, rpcList, sec);

  // If GoPlus owner missing and on-chain unknown, leave unrenouncedConfirmed as-is
  // (do not invent renounce status).

  const ttl =
    sec.honeypot || sec.highTax || sec.unrenounced
      ? 30 * 24 * 3600 * 1000
      : sec.taxConfirmed && sec.honeypotConfirmed
        ? 6 * 3600 * 1000
        : 5 * 60 * 1000;
  securityCache[key] = { sec: { ...sec }, expiresAt: Date.now() + ttl };

  // Keep legacy caches in sync for callers that still use isHoneypotToken / isUnrenouncedToken
  if (sec.honeypotConfirmed) {
    remember(chainId, addr, sec.honeypot, sec.sourceUsed || "multi", ttl);
  }
  if (sec.unrenouncedConfirmed) {
    rememberUnrenounced(chainId, addr, sec.unrenounced, "multi", ttl);
  }

  return sec;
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
export async function isBlockedToken(chainId, addr, rpcs) {
  const sec = await getTokenSecurity(chainId, addr, rpcs);
  if (sec.honeypot) return { blocked: true, reason: "honeypot", security: sec };
  if (sec.unrenouncedConfirmed && sec.unrenounced) {
    return { blocked: true, reason: "unrenounced", security: sec };
  }
  if (sec.highTax) return { blocked: true, reason: "high_tax", security: sec };
  if (!sec.taxConfirmed || !sec.honeypotConfirmed) {
    return { blocked: true, reason: "security_unconfirmed", security: sec };
  }
  return { blocked: false, reason: null, security: sec };
}
