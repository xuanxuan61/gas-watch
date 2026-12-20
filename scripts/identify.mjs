// Identification helpers for gas-watch: contract identity, metadata websites, BTC inscriptions/runes.
// No AI, no paid keys.

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TRANSFER_SINGLE = "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62";
const TRANSFER_BATCH = "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb";
const ZERO_TOPIC = "0x" + "0".repeat(64);

export const SEL = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  totalSupply: "0x18160ddd",
  decimals: "0x313ce567",
  contractURI: "0xe8a3d485",
  tokenURI: "0xc87b56dd",
  uri1155: "0x0e89341c",
  maxSupply: "0xd5abeb01",
  token: "0xfc0c546a",
  supportsInterface: "0x01ffc9a7",
};

// Well-known infrastructure: never reported as a mint project.
export const INFRA = {
  1: {
    "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT (Tether)",
    "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
    "0x6b175474e89094c44da98b954eedeac495271d0f": "DAI",
    "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": "WETH",
    "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599": "WBTC",
    "0x7a250d5630b4cf539739df2c5dacb4c659f2488d": "Uniswap V2 Router",
    "0xe592427a0aece92de3edee1f18e0157c05861564": "Uniswap V3 Router",
    "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45": "Uniswap V3 Router 2",
    "0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad": "Uniswap Universal Router",
    "0x66a9893cc07d91d95644aedd05d03f95e1dba8af": "Uniswap Universal Router",
    "0xef1c6e67703c7bd7107eed8303fbe6ec2554bf6b": "Uniswap Universal Router",
    "0x1111111254eeb25477b68fb85ed929f73a960582": "1inch Router",
    "0x111111125421ca6dc452d289314280a0f8842a65": "1inch Router v6",
    "0xdef1c0ded9bec7f1a1670819833240f027b25eff": "0x Exchange Proxy",
    "0x00000000006c3852cbef3e08e8df289169ede581": "OpenSea Seaport 1.1",
    "0x00000000000000adc04c56bf30ac9d3c0aaf14dc": "OpenSea Seaport 1.5",
    "0x0000000000000068f116a894984e2db1123eb395": "OpenSea Seaport 1.6",
    "0x00000000000001ad428e4906ae43d8f9852d0dd6": "OpenSea Seaport 1.4",
    "0x000000000000ad05ccc4f10045630fb830b95127": "Blur",
    "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2",
    "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789": "ERC-4337 EntryPoint v0.6",
    "0x0000000071727de22e5e9d8baf0edac6f37da032": "ERC-4337 EntryPoint v0.7",
    "0xca11bde05977b3631167028862be2a173976ca11": "Multicall3",
    "0x881d40237659c251811cec9c364ef91dc08d300c": "MetaMask Swap Router",
    "0x3a23f943181408eac424116af7b7790c94cb97a5": "Socket Gateway",
    "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae": "LI.FI Diamond",
  },
  196: {},
  8453: {
    "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC (Base)",
    "0x4200000000000000000000000000000000000006": "WETH (Base)",
    "0x4200000000000000000000000000000000000010": "L2StandardBridge (Base)",
    "0x4200000000000000000000000000000000000015": "L1Block (Base)",
    "0xca11bde05977b3631167028862be2a173976ca11": "Multicall3",
    "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2",
    "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789": "ERC-4337 EntryPoint v0.6",
    "0x0000000071727de22e5e9d8baf0edac6f37da032": "ERC-4337 EntryPoint v0.7",
    "0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad": "Uniswap Universal Router",
    "0x6ff5693b99212da76ad316178a184ab56d299b43": "Uniswap Universal Router",
  },
  // Ink (chainId 57073)
  57073: {
    "0x4200000000000000000000000000000000000006": "WETH (Ink)",
    "0x4200000000000000000000000000000000000010": "L2StandardBridge (Ink)",
    "0x4200000000000000000000000000000000000015": "L1Block (Ink)",
    "0x0200c29006150606b650577bbe7b6248f58470c1": "USD₮0 (Ink)",
    "0x2d270e6886d130d724215a266106e6832161eaed": "USDC (Ink)",
    "0xca11bde05977b3631167028862be2a173976ca11": "Multicall3",
    "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2",
    "0xa8c1c38ff57428e5c3a34e0899be5cb385476507": "InkySwap V2 Router",
    "0x177778f19e89dd1012bdbe603f144088a95c4b53": "Reservoir SwapRouter02",
  },
  56: {
    "0x55d398326f99059ff775485246999027b3197955": "USDT (BSC)",
    "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d": "USDC (BSC)",
    "0xe9e7cea3dedca5984780bafc599bd69add087d56": "BUSD",
    "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c": "WBNB",
    "0x10ed43c718714eb63d5aa57b78b54704e256024e": "PancakeSwap V2 Router",
    "0x13f4ea83d0bd40e75c8222255bc855a974568dd4": "PancakeSwap Smart Router",
    "0xca11bde05977b3631167028862be2a173976ca11": "Multicall3",
    "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2",
    "0x22da1810b194ca018378464a58f6ac2b10c9d244": "predict.fun 预测市场结果代币（ERC-1155）",
  },
};

export const METHOD_NAMES = {
  "0xa9059cbb": "transfer(address,uint256)",
  "0x23b872dd": "transferFrom(address,address,uint256)",
  "0x095ea7b3": "approve(address,uint256)",
  "0x42842e0e": "safeTransferFrom(address,address,uint256)",
  "0xb88d4fde": "safeTransferFrom(address,address,uint256,bytes)",
  "0xa22cb465": "setApprovalForAll(address,bool)",
  "0x3593564c": "execute(...)（路由/兑换类）",
  "0xac9650d8": "multicall(bytes[])",
  "0x5ae401dc": "multicall(uint256,bytes[])",
  "0x1249c58b": "mint()",
  "0xa0712d68": "mint(uint256)",
  "0x6a627842": "mint(address)",
  "0x40c10f19": "mint(address,uint256)",
  "0x40d097c3": "safeMint(address)",
  "0xa1448194": "safeMint(address,uint256)",
  "0x84bb1e42": "safeMint(address,uint256,uint256,bytes)",
  "0x731133e9": "mint(address,uint256,uint256,bytes)",
  "0x94bf804d": "mint(uint256,address)",
  "0x449a52f8": "mintTo(address,uint256)",
  "0xefef39a1": "purchase(uint256)",
  "0x4e71d92d": "claim()",
  "0x379607f5": "claim(uint256)",
  "0x2e17de78": "claim(uint256)",
};

export function methodLabel(sel) {
  if (!sel) return "无调用数据";
  return METHOD_NAMES[sel] || ("selector " + sel);
}

export function isMintSelector(sel) {
  const n = METHOD_NAMES[sel];
  return !!(n && /mint|claim|purchase/i.test(n));
}

export function hexToBig(h) {
  try { return BigInt(h || "0x0"); } catch { return 0n; }
}

export function decodeString(hex) {
  if (!hex || hex === "0x") return null;
  const b = Buffer.from(hex.slice(2), "hex");
  let s = null;
  if (b.length === 32) {
    s = b.toString("utf8").replace(/\0+$/, "");
  } else if (b.length >= 64) {
    const off = Number(BigInt("0x" + b.slice(0, 32).toString("hex")));
    if (off + 32 > b.length) return null;
    const len = Number(BigInt("0x" + b.slice(off, off + 32).toString("hex")));
    if (len > 20000 || off + 32 + len > b.length) return null;
    s = b.slice(off + 32, off + 32 + len).toString("utf8");
  }
  if (!s) return null;
  s = s.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return s || null;
}

export function decodeUint(hex) {
  if (!hex || hex === "0x" || hex.length < 66) return null;
  try { return BigInt(hex.slice(0, 66)); } catch { return null; }
}

export function decodeAddress(hex) {
  if (!hex || hex.length < 66) return null;
  const a = "0x" + hex.slice(26, 66).toLowerCase();
  return a === "0x" + "0".repeat(40) ? null : a;
}

export function makeCaller(rpcs, fetchJson) {
  async function rpc(method, params) {
    let lastErr;
    for (const url of rpcs) {
      try {
        const body = await fetchJson(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        if (body.error) throw new Error(JSON.stringify(body.error));
        return body.result;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("rpc failed");
  }
  async function call(to, data, block = "latest") {
    try { return await rpc("eth_call", [{ to, data }, block]); } catch { return null; }
  }
  async function getStorageAt(addr, slot, block = "latest") {
    try { return await rpc("eth_getStorageAt", [addr, slot, block]); } catch { return null; }
  }
  return { rpc, call, getStorageAt };
}

function pad32(n) { return BigInt(n).toString(16).padStart(64, "0"); }

async function supportsInterface(call, addr, id) {
  const r = await call(addr, SEL.supportsInterface + id.padEnd(64, "0"));
  if (!r || r === "0x") return false;
  try { return BigInt(r.slice(0, 66)) !== 0n; } catch { return false; }
}

// ---------- metadata ----------
const IPFS_GWS = ["https://gateway.pinata.cloud/ipfs/", "https://ipfs.io/ipfs/"];
function normalizeUri(u) {
  if (!u) return null;
  u = u.trim();
  if (u.startsWith("ipfs://ipfs/")) return IPFS_GWS.map((g) => g + u.slice(12));
  if (u.startsWith("ipfs://")) return IPFS_GWS.map((g) => g + u.slice(7));
  if (u.startsWith("ar://")) return "https://arweave.net/" + u.slice(5);
  return u;
}

export function parseDataUri(u) {
  const m = /^data:([^,]*?),(.*)$/s.exec(u);
  if (!m) return null;
  const meta = m[1];
  try {
    if (/;base64/i.test(meta)) return Buffer.from(m[2], "base64").toString("utf8");
    return decodeURIComponent(m[2]);
  } catch { return null; }
}

async function resolveMetadata(uri, fetchText) {
  if (!uri) return null;
  if (uri.startsWith("data:")) {
    const txt = parseDataUri(uri);
    if (!txt) return null;
    try { return JSON.parse(txt); } catch { return { __raw: txt.slice(0, 2000) }; }
  }
  const n = normalizeUri(uri);
  const urls = Array.isArray(n) ? n : [n];
  for (const url of urls) {
    if (!/^https?:\/\//.test(url)) continue;
    try {
      const txt = await fetchText(url);
      try { return JSON.parse(txt); } catch { return { __raw: txt.slice(0, 2000) }; }
    } catch { continue; }
  }
  return null;
}


function normalizeTwitter(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^@?[A-Za-z0-9_]{1,15}$/.test(s)) return "https://x.com/" + s.replace(/^@/, "");
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (!/(^|\.)(twitter\.com|x\.com)$/i.test(u.hostname)) return null;
      const path = u.pathname.replace(/\/+$/, "");
      const m = /^\/([A-Za-z0-9_]{1,15})$/.exec(path);
      if (m) return "https://x.com/" + m[1];
      return null;
    } catch { return null; }
  }
  return null;
}

function twitterOf(meta) {
  if (!meta || typeof meta !== "object") return null;
  const keys = ["twitter", "twitter_url", "twitter_link", "twitter_username", "x", "x_url", "x_username"];
  for (const k of keys) {
    const t = normalizeTwitter(meta[k]);
    if (t) return t;
  }
  if (meta.social && typeof meta.social === "object") {
    const t = normalizeTwitter(meta.social.twitter || meta.social.x);
    if (t) return t;
  }
  const arr = meta.socials || meta.social_links || meta.links;
  if (Array.isArray(arr)) {
    for (const item of arr) {
      if (typeof item === "string") {
        const t = normalizeTwitter(item);
        if (t) return t;
      } else if (item && typeof item === "object") {
        const t = normalizeTwitter(item.url || item.href || item.link || item.value);
        if (t) return t;
      }
    }
  }
  return null;
}

const SITE_KEYS = ["external_url", "external_link", "website", "site", "homepage", "home_url", "url", "mint_url", "mintUrl"];
const BAD_HOSTS = /(^|\.)(ipfs\.io|w3\.org|github\.com|githubusercontent\.com|opensea\.io|etherscan\.io|arweave\.net|pinata\.cloud|cloudflare-ipfs\.com|mypinata\.cloud|nftstorage\.link|google\.com|x\.com|twitter\.com|discord\.gg|t\.me)$/i;

function siteFromValue(v) {
  if (typeof v !== "string") return null;
  const u = v.trim();
  if (!/^https?:\/\//i.test(u)) return null;
  try {
    const h = new URL(u).hostname;
    if (BAD_HOSTS.test(h)) return null;
    return u;
  } catch { return null; }
}

export function extractSite(meta) {
  if (!meta || typeof meta !== "object") return null;
  for (const k of SITE_KEYS) {
    const s = siteFromValue(meta[k]);
    if (s) return { url: s, field: k };
  }
  return null;
}

// ---------- contract identity ----------
export const EIP1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

function urlFromText(text) {
  if (!text || typeof text !== "string") return null;
  const m = text.match(/https?:\/\/[^\s)\]"'<>]+/i);
  if (!m) return null;
  return siteFromValue(m[0].replace(/[.,;]+$/, ""));
}

function siteFromMetadataUri(uri) {
  if (!uri || typeof uri !== "string") return null;
  if (!/^https?:\/\//i.test(uri)) return null;
  try {
    const u = new URL(uri);
    if (BAD_HOSTS.test(u.hostname)) return null;
    let host = u.hostname.replace(/^(api|metadata|meta|static|cdn|img|images)\./i, "");
    if (!host || BAD_HOSTS.test(host)) return null;
    return siteFromValue("https://" + host + "/");
  } catch { return null; }
}

export async function identifyContract(caller, addr, opts = {}) {
  const { call } = caller;
  const fetchText = opts.fetchText;
  const chainId = opts.chainId || 1;
  const out = {
    address: addr,
    name: null, symbol: null, standard: null,
    totalSupply: null, maxSupply: null, decimals: null,
    via: null, tokenContract: null, implementation: null,
    metadataSources: [], website: null, websiteField: null, twitter: null, description: null,
  };
  if (!addr || addr === "CREATE") return out;
  const infra = (INFRA[chainId] || {})[addr.toLowerCase()];
  if (infra) out.infra = infra;

  let target = addr;
  // Resolve implementation:
  // - EIP-1967: record impl but KEEP calling the proxy (storage lives there).
  // - EIP-1167 / clones: switch target to embedded implementation.
  try {
    let impl = null;
    if (typeof caller.getStorageAt === "function") {
      const raw = await caller.getStorageAt(addr, EIP1967_IMPL_SLOT);
      impl = decodeAddress(raw || "");
      if (impl && impl !== addr.toLowerCase() && impl !== "0x0000000000000000000000000000000000000000") {
        out.implementation = impl;
        out.via = (out.via ? out.via + "+" : "") + "eip1967";
        // do not retarget: transparent/UUPS proxies must be called on the proxy address
      }
    }
    if (!out.implementation && typeof caller.rpc === "function") {
      const code = await caller.rpc("eth_getCode", [addr, "latest"]);
      const hex = (code || "").toLowerCase().replace(/^0x/, "");
      let m = /363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3/.exec(hex);
      if (!m) m = /3d3d3d3d363d3d37363d73([0-9a-f]{40})5af43d3d93803e602a57fd5bf3/.exec(hex);
      if (!m) m = /3673([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3/.exec(hex);
      if (!m) m = /363d3d373d3d3d363d73([0-9a-f]{40})5af43d/.exec(hex);
      if (m) {
        impl = ("0x" + m[1]).toLowerCase();
        if (impl !== addr.toLowerCase()) {
          out.implementation = impl;
          out.via = (out.via ? out.via + "+" : "") + "eip1167";
        }
      }
    }
  } catch {}

  // Prefer the proxy/clone name when present (EIP-1167 clones often have the project name).
  let [nameR, symR] = await Promise.all([call(addr, SEL.name), call(addr, SEL.symbol)]);
  if (!decodeString(nameR) && !decodeString(symR) && target !== addr) {
    [nameR, symR] = await Promise.all([call(target, SEL.name), call(target, SEL.symbol)]);
  }
  let name = decodeString(nameR), symbol = decodeString(symR);
  if (!name && !symbol) {
    // maybe a minter contract pointing at its token
    const tR = await call(addr, SEL.token);
    const t = decodeAddress(tR || "");
    if (t && t !== addr.toLowerCase()) {
      const [n2, s2] = await Promise.all([call(t, SEL.name), call(t, SEL.symbol)]);
      const nm = decodeString(n2), sy = decodeString(s2);
      if (nm || sy) {
        target = t; name = nm; symbol = sy; out.via = "minter.token()"; out.tokenContract = t;
      }
    }
  }
  out.name = name; out.symbol = symbol;

  const [is721, is1155] = await Promise.all([
    supportsInterface(call, target, "80ac58cd"),
    supportsInterface(call, target, "d9b67a26"),
  ]);
  const decR = await call(target, SEL.decimals);
  const dec = decodeUint(decR || "");
  if (is721) out.standard = "ERC-721";
  else if (is1155) out.standard = "ERC-1155";
  else if (dec != null && dec <= 36n) out.standard = "ERC-20";
  if (out.standard === "ERC-20") out.decimals = Number(dec);

  const tsR = await call(target, SEL.totalSupply);
  const ts = decodeUint(tsR || "");
  if (ts != null && ts < 10n ** 40n) out.totalSupply = ts.toString();
  const msR = await call(target, SEL.maxSupply);
  const ms = decodeUint(msR || "");
  if (ms != null && ms > 0n && ms < 10n ** 30n) out.maxSupply = ms.toString();
  if (out.maxSupply == null && out.via === "minter.token()") {
    const s2 = decodeUint((await call(addr, "0xc50497ae")) || "");
    if (s2 != null && s2 > 0n && s2 < 10n ** 30n) out.maxSupply = s2.toString();
  }

  // metadata
  const metas = [];
  const cu = decodeString(await call(target, SEL.contractURI));
  if (cu) metas.push(["contractURI", cu]);
  if (out.standard !== "ERC-20") {
    for (const id of [1, 0]) {
      const tu = decodeString(await call(target, SEL.tokenURI + pad32(id)));
      if (tu) { metas.push(["tokenURI(" + id + ")", tu]); break; }
    }
    if (out.standard === "ERC-1155") {
      const u = decodeString(await call(target, SEL.uri1155 + pad32(0)));
      if (u) metas.push(["uri(0)", u]);
    }
  }
  for (const [src, uri] of metas) {
    // predict.fun outcome tokens (ERC-1155) emit mint-like TransferBatch events but are not NFT mint projects.
    if (!out.infra && /predict\.fun/i.test(uri)) out.infra = "predict.fun 预测市场结果代币";
    out.metadataSources.push({ source: src, uri: uri.startsWith("data:") ? uri.slice(0, 40) + "…（链上 data URI）" : uri.slice(0, 200) });
    const meta = await resolveMetadata(uri.replace("{id}", "1"), fetchText);
    if (!meta) continue;
    if (!out.description && typeof meta.description === "string") out.description = meta.description.slice(0, 300);
    if (!out.name && typeof meta.name === "string") out.name = meta.name;
    const site = extractSite(meta);
    if (site && !out.website) { out.website = site.url; out.websiteField = src + "." + site.field; }
    if (!out.website && typeof meta.description === "string") {
      const fromDesc = urlFromText(meta.description);
      if (fromDesc) { out.website = fromDesc; out.websiteField = src + ".description_url"; }
    }
    const tw = twitterOf(meta);
    if (tw && !out.twitter) out.twitter = tw;
  }
  // Derive site from metadata URI host when no explicit website field (Objekt / api.cosmo.fans).
  if (!out.website) {
    for (const ms of out.metadataSources) {
      const s = siteFromMetadataUri(ms && ms.uri);
      if (s) { out.website = s; out.websiteField = (ms.source || "metadata") + ".uri_host"; break; }
    }
  }
  if (!out.website && out.description) {
    const fromDesc2 = urlFromText(out.description);
    if (fromDesc2) { out.website = fromDesc2; out.websiteField = "description_url"; }
  }

  // verified source on Sourcify (free, public): look for an explicit website declaration only
  if (!out.website && opts.sourcify !== false) {
    try {
      const j = await opts.fetchJson("https://sourcify.dev/server/v2/contract/" + chainId + "/" + target + "?fields=sources");
      const srcs = j && j.sources ? Object.values(j.sources).map((v) => (typeof v === "string" ? v : v.content || "")).join("\n") : "";
      const m = /(?:website|official\s*site|homepage|mint\s*site)\s*[:=]\s*(https?:\/\/[^\s"'<>*]+)/i.exec(srcs);
      if (m) {
        const s = siteFromValue(m[1]);
        if (s) { out.website = s; out.websiteField = "Sourcify 已验证源码注释"; }
      }
      out.sourcifyVerified = !!srcs;
    } catch { out.sourcifyVerified = false; }
  }
  return out;
}

function wanSuffix(v) {
  return v >= 10000n && v % 10000n === 0n && v < 100000000n ? "（" + (v / 10000n).toString() + "W）" : "";
}

function toBigOrNull(x) {
  if (x == null || x === "") return null;
  try { const v = BigInt(x); return v >= 0n ? v : null; } catch { return null; }
}

/** minted/max as percent, up to 2 decimals; adds decimals (max 6) so a non-zero mint is not shown as 0%. */
export function nftProgressPct(minted, max) {
  const m = toBigOrNull(minted), t = toBigOrNull(max);
  if (m == null || t == null || t === 0n) return null;
  for (let d = 2; d <= 6; d++) {
    const scale = 10n ** BigInt(d);
    let q = (m * 100n * scale) / t;
    const rem = (m * 100n * scale) % t;
    if (rem * 2n >= t) q += 1n;
    if (q === 0n && m > 0n && d < 6) continue;
    let s = q.toString().padStart(d + 1, "0");
    let intp = s.slice(0, s.length - d), frac = s.slice(s.length - d).replace(/0+$/, "");
    return frac ? intp + "." + frac : intp;
  }
  return null;
}

/**
 * NFT supply line: total (cap) and minted progress together.
 * max = maxSupply (cap), minted = totalSupply() (ERC-721/1155 current minted count).
 */
export function formatNftSupply(max, minted) {
  const t = toBigOrNull(max), m = toBigOrNull(minted);
  const totalTxt = t != null && t > 0n ? "总量 " + t.toString() : "总量未知";
  const mintTxt = m != null ? "已铸造 " + m.toString() : "已铸造未知";
  let out = totalTxt + " · " + mintTxt;
  if (t != null && t > 0n && m != null) {
    const pct = nftProgressPct(m, t);
    if (pct != null) out += " · 进度 " + pct + "%";
  }
  return out;
}

export function formatSupply(id) {
  if (!id) return null;
  if (id.standard === "ERC-20") return null; // ERC-20 总量不作为 mint 总量展示
  if (id.standard === "ERC-721" || id.standard === "ERC-1155") {
    if (!id.maxSupply && !id.totalSupply) return null;
    return formatNftSupply(id.maxSupply, id.totalSupply);
  }
  const n = id.maxSupply || id.totalSupply;
  if (!n) return null;
  const v = BigInt(n);
  const label = id.maxSupply ? "总量 " : "已铸造/当前供应 ";
  return label + v.toString() + wanSuffix(v);
}

// ---------- block scan ----------
function mintCollectionsFromLogs(logs) {
  const found = new Map();
  for (const lg of logs || []) {
    const t = lg.topics || [];
    const a = (lg.address || "").toLowerCase();
    if (t[0] === TRANSFER && t.length === 4 && t[1] === ZERO_TOPIC) {
      found.set(a, (found.get(a) || 0) + 1);
    } else if ((t[0] === TRANSFER_SINGLE || t[0] === TRANSFER_BATCH) && t.length >= 4 && t[2] === ZERO_TOPIC) {
      found.set(a, (found.get(a) || 0) + 1);
    }
  }
  return found;
}

function topicAddress(topic) {
  if (!topic || topic.length < 66) return null;
  const a = ("0x" + topic.slice(26)).toLowerCase();
  if (/^0x0{40}$/.test(a)) return null;
  return a;
}

function ensureColl(collections, addr, sampleTx) {
  return collections.get(addr) || {
    address: addr, gasUsed: 0, txCount: 0, minted: 0,
    callers: new Map(), selectors: new Map(), senders: new Set(),
    blocks: new Set(), sampleTx,
  };
}

function ensureTarget(targets, to, sampleTx) {
  return targets.get(to) || {
    address: to, gasUsed: 0, txCount: 0, selectors: new Map(),
    senders: new Set(), sampleTx,
  };
}

function ensureToken(tokenParts, addr, sampleTx) {
  return tokenParts.get(addr) || {
    address: addr, gasUsed: 0, txCount: 0, senders: new Set(), sampleTx,
  };
}

/** Parallel block scan. Aligns participants with live.js: mint recipients + tx.from; ERC-20 Transfer parties. */
export async function scanBlocks(caller, { endBlock, count, chainId }) {
  const infra = INFRA[chainId] || {};
  const collections = new Map();
  const targets = new Map();
  const tokenParts = new Map();
  let scanned = 0;
  let totalGas = 0;
  const concurrency = Math.max(1, Math.min(12, Number(process.env.GASWATCH_SCAN_CONCURRENCY || 8)));

  const results = new Array(count);
  let cursor = 0;
  async function fetchOne(i) {
    const num = "0x" + (endBlock - i).toString(16);
    try {
      const [block, receipts] = await Promise.all([
        caller.rpc("eth_getBlockByNumber", [num, true]),
        caller.rpc("eth_getBlockReceipts", [num]),
      ]);
      if (!block || !receipts) return null;
      return { i, block, receipts };
    } catch {
      return null;
    }
  }
  async function worker() {
    while (true) {
      const my = cursor++;
      if (my >= count) return;
      results[my] = await fetchOne(my);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, () => worker()));

  for (let i = 0; i < count; i++) {
    const got = results[i];
    if (!got) continue;
    const { block, receipts } = got;
    scanned++;
    const txByHash = new Map((block.transactions || []).map((t) => [t.hash, t]));
    for (const rc of receipts) {
      if (rc.status === "0x0") continue;
      const tx = txByHash.get(rc.transactionHash);
      const to = rc.to ? rc.to.toLowerCase() : (rc.contractAddress ? rc.contractAddress.toLowerCase() : "CREATE");
      const gas = Number(hexToBig(rc.gasUsed));
      totalGas += gas;
      const sel = tx && tx.input && tx.input.length >= 10 ? tx.input.slice(0, 10).toLowerCase() : null;
      const from = ((rc.from || (tx && tx.from) || "") + "").toLowerCase();
      const tstat = ensureTarget(targets, to, rc.transactionHash);
      tstat.gasUsed += gas; tstat.txCount++;
      if (sel) tstat.selectors.set(sel, (tstat.selectors.get(sel) || 0) + 1);
      if (from) tstat.senders.add(from);
      targets.set(to, tstat);

      for (const lg of rc.logs || []) {
        const tp = lg.topics || [];
        const a = (lg.address || "").toLowerCase();
        if (!a) continue;
        if (tp[0] === TRANSFER && tp.length === 4 && tp[1] === ZERO_TOPIC) {
          const c = ensureColl(collections, a, rc.transactionHash);
          c.gasUsed += gas; c.txCount++; c.minted += 1;
          c.callers.set(to, (c.callers.get(to) || 0) + 1);
          if (sel) c.selectors.set(sel, (c.selectors.get(sel) || 0) + 1);
          const toAddr = topicAddress(tp[3]);
          if (toAddr) c.senders.add(toAddr);
          if (from) c.senders.add(from);
          c.blocks.add(endBlock - i);
          collections.set(a, c);
        } else if ((tp[0] === TRANSFER_SINGLE || tp[0] === TRANSFER_BATCH) && tp.length >= 4 && tp[2] === ZERO_TOPIC) {
          const c = ensureColl(collections, a, rc.transactionHash);
          c.gasUsed += gas; c.txCount++; c.minted += 1;
          c.callers.set(to, (c.callers.get(to) || 0) + 1);
          if (sel) c.selectors.set(sel, (c.selectors.get(sel) || 0) + 1);
          const toAddr = topicAddress(tp[3]);
          if (toAddr) c.senders.add(toAddr);
          if (from) c.senders.add(from);
          c.blocks.add(endBlock - i);
          collections.set(a, c);
        } else if (tp[0] === TRANSFER && tp.length === 3) {
          const t20 = ensureToken(tokenParts, a, rc.transactionHash);
          t20.gasUsed += gas; t20.txCount++;
          const f20 = topicAddress(tp[1]);
          const tto = topicAddress(tp[2]);
          if (f20) t20.senders.add(f20);
          if (tto) t20.senders.add(tto);
          if (from) t20.senders.add(from);
          tokenParts.set(a, t20);
        }
      }
    }
  }

  const topSel = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const collList = [...collections.values()].map((c) => ({
    address: c.address, gasUsed: c.gasUsed, txCount: c.txCount, minted: c.minted,
    uniqueSenders: c.senders.size, senders: [...c.senders], blocks: [...c.blocks].sort((a, b) => a - b),
    calledContracts: [...c.callers.entries()].sort((a, b) => b[1] - a[1]).map(([addr, n]) => ({ address: addr, txCount: n })),
    topSelector: topSel(c.selectors), sampleTx: c.sampleTx,
    infra: infra[c.address] || null,
  })).sort((a, b) => b.gasUsed - a.gasUsed);
  const targetList = [...targets.values()].map((t) => ({
    address: t.address, gasUsed: t.gasUsed, txCount: t.txCount, uniqueSenders: t.senders.size, senders: [...t.senders],
    topSelector: topSel(t.selectors), method: t.address === "CREATE" ? "合约创建 (CREATE)" : methodLabel(topSel(t.selectors)),
    mintSelector: isMintSelector(topSel(t.selectors)),
    infra: infra[t.address] || null, sampleTx: t.sampleTx,
  })).sort((a, b) => b.gasUsed - a.gasUsed);
  const tokenList = [...tokenParts.values()].map((t) => ({
    address: t.address, gasUsed: t.gasUsed, txCount: t.txCount,
    uniqueSenders: t.senders.size, senders: [...t.senders],
    sampleTx: t.sampleTx, infra: infra[t.address] || null,
  })).sort((a, b) => b.gasUsed - a.gasUsed);
  return { scanned, totalGas, collections: collList, targets: targetList, tokenParts: tokenList };
}

// ---------- BTC ----------
function parseScriptOps(b) {
  const out = [];
  let i = 0;
  while (i < b.length) {
    const op = b[i]; i++;
    if (op >= 1 && op <= 75) { out.push({ d: b.subarray(i, i + op) }); i += op; }
    else if (op === 0x4c) { const n = b[i]; i += 1; out.push({ d: b.subarray(i, i + n) }); i += n; }
    else if (op === 0x4d) { const n = b.readUInt16LE(i); i += 2; out.push({ d: b.subarray(i, i + n) }); i += n; }
    else if (op === 0x4e) { const n = b.readUInt32LE(i); i += 4; out.push({ d: b.subarray(i, i + n) }); i += n; }
    else if (op === 0x00) out.push({ n: 0 });
    else if (op >= 0x51 && op <= 0x60) out.push({ n: op - 0x50 });
    else if (op === 0x4f) out.push({ n: -1 });
    else out.push({ op });
  }
  return out;
}

export function parseInscription(witnessHex) {
  const b = Buffer.from(witnessHex, "hex");
  const k = b.indexOf(Buffer.from("0063036f7264", "hex"));
  if (k < 0) return null;
  const o = parseScriptOps(b.subarray(k + 6));
  let ct = "", body = [];
  let i = 0;
  while (i < o.length) {
    const t = o[i];
    if (t.op === 0x68) break;
    if (t.n === 0) {
      let j = i + 1;
      while (j < o.length && o[j].op !== 0x68) { if (o[j].d) body.push(o[j].d); j++; }
      break;
    }
    let tag = null;
    if (t.n != null) tag = t.n;
    else if (t.d && t.d.length <= 2) tag = t.d.readUIntLE(0, t.d.length);
    if (tag === 1 && o[i + 1] && o[i + 1].d) ct = o[i + 1].d.toString("utf8");
    i += 2;
  }
  return { contentType: ct, body: Buffer.concat(body).toString("utf8") };
}

export function inscriptionName(ins) {
  if (!ins) return null;
  const txt = (ins.body || "").trim();
  if (txt.startsWith("{")) {
    try {
      const j = JSON.parse(txt);
      if (j.p === "brc-20" && j.tick) { const op = String(j.op || "").toLowerCase(); if (op !== "mint" && op !== "deploy") return null; return { kind: "BRC-20 " + op, name: String(j.tick) }; }
      if (j.name) return { kind: "铭文 JSON", name: String(j.name) };
    } catch { /* ignore */ }
  }
  const m = /^(\d+)\.bitmap$/i.exec(txt);
  if (m) return { kind: "Bitmap", name: "Bitmap" };
  return null;
}

function leb128(buf) {
  const ints = []; let n = 0n; let sh = 0n;
  for (const byte of buf) {
    n |= BigInt(byte & 0x7f) << sh;
    if (byte & 0x80) sh += 7n;
    else { ints.push(n); n = 0n; sh = 0n; }
  }
  return ints;
}

export function parseRunestone(scriptHex) {
  const b = Buffer.from(scriptHex, "hex");
  if (b.length < 2 || b[0] !== 0x6a || b[1] !== 0x5d) return null;
  const o = parseScriptOps(b.subarray(2));
  const payload = Buffer.concat(o.filter((x) => x.d).map((x) => x.d));
  const ints = leb128(payload);
  const tags = [];
  for (let i = 0; i + 1 < ints.length; i += 2) tags.push(ints[i]);
  // tag 20 = Mint (rune id block), 4 = etching Rune name
  const mint = tags.includes(20n);
  let mintId = null;
  if (mint) {
    const vals = [];
    for (let i = 0; i + 1 < ints.length; i += 2) if (ints[i] === 20n) vals.push(ints[i + 1]);
    if (vals.length >= 2) mintId = vals[0].toString() + ":" + vals[1].toString();
  }
  const etch = ints.some((v, i) => i % 2 === 0 && v === 2n) && ints.some((v, i) => i % 2 === 0 && v === 4n);
  return { mint, mintId, etch, tags: tags.map(String) };
}

export async function scanBtcBlocks(fetchText, fetchJson, blocks = 2) {
  const list = await fetchJson("https://mempool.space/api/v1/blocks");
  const res = {
    blocks: [], txCount: 0, totalFees: 0, inscriptions: 0, inscriptionFees: 0,
    runeStones: 0, runeMints: 0, runeEtchings: 0, runeMintFees: 0, runeFees: 0,
    runeMintIds: {}, names: {}, participants: {}, pagesFailed: 0,
  };
  const workersN = Math.max(3, Math.min(10, Number(process.env.GASWATCH_BTC_WORKERS || 8)));
  for (const blk of list.slice(0, blocks)) {
    const starts = [];
    for (let s = 0; s < blk.tx_count; s += 25) starts.push(s);
    let idx = 0;
    const stat = { height: blk.height, txCount: blk.tx_count, medianFee: blk.extras?.medianFee ?? null };
    async function worker() {
      while (idx < starts.length) {
        const s = starts[idx++];
        let arr = null;
        for (let a = 0; a < 3 && !arr; a++) {
          try { arr = JSON.parse(await fetchText("https://mempool.space/api/block/" + blk.id + "/txs/" + s)); }
          catch { await new Promise((r) => setTimeout(r, 800 * (a + 1))); }
        }
        if (!arr) { res.pagesFailed++; continue; }
        for (const tx of arr) {
          res.txCount++; res.totalFees += tx.fee || 0;
          const addrs = {};
          for (const vin of tx.vin || []) {
            const a = vin.prevout && vin.prevout.scriptpubkey_address;
            if (a) addrs[a] = 1;
          }
          let isIns = false;
          let insMeta = null;
          for (const vin of tx.vin || []) {
            for (const w of vin.witness || []) {
              if (w && w.includes("0063036f7264")) {
                isIns = true;
                if (!insMeta) insMeta = parseInscription(w);
              }
            }
          }
          let isRune = false;
          for (const o of tx.vout || []) {
            const rs = parseRunestone(o.scriptpubkey || "");
            if (rs) {
              isRune = true;
              res.runeStones++; res.runeFees += tx.fee || 0;
              if (rs.mint) {
                res.runeMints++; res.runeMintFees += tx.fee || 0;
                if (rs.mintId) res.runeMintIds[rs.mintId] = (res.runeMintIds[rs.mintId] || 0) + 1;
              }
              if (rs.etch) res.runeEtchings++;
              break;
            }
          }
          if (isIns) {
            res.inscriptions++; res.inscriptionFees += tx.fee || 0;
            const nm = inscriptionName(insMeta);
            const key = nm ? (nm.kind + ":" + nm.name) : "inscription:unknown";
            res.names[key] = (res.names[key] || 0) + 1;
            if (!res.participants[key]) res.participants[key] = {};
            for (const a of Object.keys(addrs)) res.participants[key][a] = 1;
          } else if (isRune) {
            const key = "rune:cluster";
            res.names[key] = (res.names[key] || 0) + 1;
            if (!res.participants[key]) res.participants[key] = {};
            for (const a of Object.keys(addrs)) res.participants[key][a] = 1;
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(workersN, Math.max(1, starts.length)) }, () => worker()));
    res.blocks.push(stat);
  }
  return res;
}
