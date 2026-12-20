#!/usr/bin/env node
/**
 * gas-watch monitor — no AI / no paid keys
 * Chains: BTC (mempool.space), ETH mainnet (public RPC), OKB/X Layer (chainId 196)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ID from "./identify.mjs";
import * as SOL from "./solana.mjs";
import * as GR from "./graded.mjs";
import * as HP from "./honeypot.mjs";
import { autoClean } from "./autoclean.mjs";

/** Run async work over items with a fixed concurrency limit. */
async function mapPool(items, concurrency, fn) {
  const list = Array.isArray(items) ? items : [];
  const ret = new Array(list.length);
  let next = 0;
  const workers = Math.max(1, Math.min(concurrency || 1, list.length || 1));
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= list.length) return;
      ret[i] = await fn(list[i], i);
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return ret;
}

/** True when current market would trigger a 1st/2nd token alert (no mutate). */
function tokenMightAlert(proj, market) {
  if (!proj || proj.honeypot || proj.dropped) return false;
  if (proj.secondAlert) return false;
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
  if (price == null || !(price > 0)) return false;
  if (price < GR.MIN_SANE_PRICE_USD) return false;
  if (liquidityUsd == null || !(liquidityUsd >= GR.MIN_LIQUIDITY_USD)) return false;
  if (!proj.priceBootstrapped || proj.priceStart == null || proj.priceStart < GR.MIN_SANE_PRICE_USD) return false;
  if (!proj.firstAlert) {
    const pct = ((price - proj.priceStart) / proj.priceStart) * 100;
    if (pct > GR.MAX_SANE_MOVE_PCT) return false;
    return price >= proj.priceStart * 1.2;
  }
  if (!proj.firstAlert.price) return false;
  const pct2 = ((price - proj.firstAlert.price) / proj.firstAlert.price) * 100;
  if (pct2 > GR.MAX_SANE_MOVE_PCT) return false;
  return price >= proj.firstAlert.price * 1.3;
}


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA = path.join(ROOT, "data");

const ETH_RPCS = [
  "https://eth.drpc.org",
  "https://ethereum-rpc.publicnode.com",
  "https://rpc.mevblocker.io",
];
const BASE_RPCS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.drpc.org",
];
const BSC_RPCS = [
  "https://bsc-rpc.publicnode.com",
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc.drpc.org",
];
const XLAYER_RPCS = [
  "https://rpc.xlayer.tech",
  "https://xlayerrpc.okx.com",
];
const INK_RPCS = [
  "https://ink.drpc.org",
  "https://rpc-gel.inkonchain.com",
  "https://rpc-qnd.inkonchain.com",
  "https://ink-rpc.publicnode.com",
];

const MINT_SELECTORS = {
  "0xa0712d68": "mint(uint256)",
  "0x40c10f19": "mint(address,uint256)",
  "0x6a627842": "mint(address)",
  "0x1249c58b": "mint()",
  "0x449a52f8": "mintTo(address,uint256)",
  "0x94bf804d": "mint(uint256,address)",
  "0x88313dd1": "publicMint(uint256)",
  "0x2e17de78": "claim(uint256)",
  "0x84bb1e42": "claim(...)",
  "0xa22cb465": "setApprovalForAll",
  "0x42842e0e": "safeTransferFrom",
  "0x3593564c": "execute(bytes,...) 可能是路由/兑换",
  "0x5ae401dc": "multicall",
  "0xac9650d8": "multicall(bytes[])",
  "0xa9059cbb": "transfer(address,uint256)",
  "0x095ea7b3": "approve(address,uint256)",
  "0x70a08231": "balanceOf(address)",
  "0x23b872dd": "transferFrom(address,address,uint256)",
};

const HISTORY_MAX = 288;
const ALERTS_MAX = 50;

function nowShanghai() {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

function isoNow() {
  return new Date().toISOString();
}

const FETCH_TIMEOUT_MS = Number(process.env.GASWATCH_FETCH_TIMEOUT_MS || 8000);

async function fetchJson(url, opts = {}) {
  const timeoutMs = opts.timeoutMs || FETCH_TIMEOUT_MS;
  const { timeoutMs: _drop, ...rest } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...rest,
      signal: ctrl.signal,
      headers: {
        "User-Agent": "gas-watch/1.0 (+https://github.com/xuanxuan61/gas-watch)",
        ...(rest.headers || {}),
      },
    });
    if (!res.ok) throw new Error(url + " HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "gas-watch/1.0 (+https://github.com/xuanxuan61/gas-watch)" },
    });
    if (!res.ok) throw new Error(url + " HTTP " + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function rpcCall(urls, method, params) {
  let lastErr;
  for (const url of urls) {
    try {
      const body = await fetchJson(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (body.error) throw new Error(JSON.stringify(body.error));
      return { result: body.result, url };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("all RPCs failed");
}

function hexToInt(h) {
  return parseInt(h || "0x0", 16);
}

function weiToGwei(weiHex) {
  return hexToInt(weiHex) / 1e9;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Atomic write: a killed/crashed run can never leave a half-written file.
  const tmp = file + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

function median(nums) {
  if (!nums.length) return null;
  const a = [...nums].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function percentile(nums, p) {
  if (!nums.length) return null;
  const a = [...nums].sort((x, y) => x - y);
  const idx = Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1));
  return a[idx];
}

function fmtNum(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (n >= 100) return n.toFixed(0);
  if (n >= 10) return n.toFixed(1);
  if (n >= 1) return n.toFixed(2);
  return n.toFixed(4);
}

function detectSpike(current, historyValues, { minAbs = 0, ratio = 2.0, absDelta = null, minSamples = 4 } = {}) {
  if (historyValues.length < minSamples) {
    return { anomaly: false, reason: "样本不足，仅记录基线", baseline: median(historyValues) };
  }
  const med = median(historyValues);
  const p75 = percentile(historyValues, 75);
  const baseline = med;
  if (baseline == null) return { anomaly: false, reason: "无基线", baseline: null };

  const reasons = [];
  if (current >= minAbs && current >= baseline * ratio && current > baseline + (absDelta ?? 0)) {
    reasons.push("相对中位数×" + ratio + "（基线 " + fmtNum(baseline) + " → 当前 " + fmtNum(current) + "）");
  }
  if (absDelta != null && current >= minAbs && current >= baseline + absDelta && current >= (p75 ?? baseline) * 1.25) {
    reasons.push("绝对抬升 ≥ " + fmtNum(absDelta) + "（基线 " + fmtNum(baseline) + "）");
  }
  const last = historyValues[historyValues.length - 1];
  if (last != null && current >= minAbs && current >= last * 1.8 && current > last + (absDelta ?? 0) / 2) {
    reasons.push("较上次跳涨（" + fmtNum(last) + " → " + fmtNum(current) + "）");
  }
  return {
    anomaly: reasons.length > 0,
    reason: reasons.join("；") || "未触发阈值",
    baseline,
    p75,
  };
}

async function readBtc() {
  const fees = await fetchJson("https://mempool.space/api/v1/fees/recommended", { timeoutMs: 15000 });
  let mempoolBlocks = null;
  try {
    mempoolBlocks = await fetchJson("https://mempool.space/api/v1/fees/mempool-blocks", { timeoutMs: 15000 });
  } catch {
    /* optional */
  }
  const fastest = Number(fees.fastestFee);
  return {
    chain: "BTC",
    chainLabel: "Bitcoin 主网",
    unit: "sat/vB",
    gas: fastest,
    metrics: {
      fastestFee: fastest,
      halfHourFee: Number(fees.halfHourFee),
      hourFee: Number(fees.hourFee),
      economyFee: Number(fees.economyFee),
      minimumFee: Number(fees.minimumFee),
      pendingBlocks: mempoolBlocks ? mempoolBlocks.length : null,
      nextBlockMedianFee: mempoolBlocks?.[0]?.medianFee ?? null,
      nextBlockTxCount: mempoolBlocks?.[0]?.nTx ?? null,
    },
    source: "https://mempool.space/api",
    explorer: "https://mempool.space/",
  };
}

async function readEvm({ name, label, rpcs, explorerTx, explorerAddr, native }) {
  const gasRes = await rpcCall(rpcs, "eth_gasPrice", []);
  const blockRes = await rpcCall([gasRes.url], "eth_getBlockByNumber", ["latest", false]);
  const block = blockRes.result;
  const gasGwei = weiToGwei(gasRes.result);
  const baseFeeGwei = block.baseFeePerGas != null ? weiToGwei(block.baseFeePerGas) : null;
  const gasUsed = hexToInt(block.gasUsed);
  const gasLimit = hexToInt(block.gasLimit);
  const util = gasLimit ? gasUsed / gasLimit : null;
  let feeHistory = null;
  try {
    const fh = await rpcCall([gasRes.url], "eth_feeHistory", ["0x14", "latest", [50]]);
    feeHistory = fh.result;
  } catch {
    /* optional */
  }
  return {
    chain: name,
    chainLabel: label,
    unit: "gwei",
    native,
    gas: gasGwei,
    metrics: {
      gasPriceGwei: gasGwei,
      baseFeeGwei,
      blockNumber: hexToInt(block.number),
      txCount: Array.isArray(block.transactions) ? block.transactions.length : hexToInt(block.transactions?.length || "0x0") || block.transactions?.length || 0,
      gasUsed,
      gasLimit,
      utilization: util,
      feeHistoryBaseFees: feeHistory ? feeHistory.baseFeePerGas.map((x) => weiToGwei(x)) : null,
      feeHistoryUtil: feeHistory ? feeHistory.gasUsedRatio : null,
    },
    source: gasRes.url,
    explorer: explorerTx,
    explorerAddr,
    rpcUsed: gasRes.url,
  };
}

function shortAddr(a) {
  if (!a || a === "create") return a;
  return a.slice(0, 6) + "…" + a.slice(-4);
}

const LP_RE = /positions?|liquidity|deposit|slipstream/i;

/** NFT Feishu gate: only alert when we can confirm mint still open (minted < max). */
function nftCanAlert(proj, id) {
  let max = (id && id.maxSupply) || (proj && proj.maxSupply) || null;
  let minted = (id && id.totalSupply) || (proj && proj.totalSupply) || null;
  if ((max == null || minted == null) && proj && proj.supply) {
    const parsed = GR.parseSupplyText(proj.supply);
    if (max == null && parsed.max != null) max = parsed.max;
    if (minted == null && parsed.minted != null) minted = parsed.minted;
  }
  if (id && id.totalSupply != null && proj && proj.totalSupply != null) {
    try {
      if (BigInt(id.totalSupply) > BigInt(proj.totalSupply)) minted = id.totalSupply;
      else minted = proj.totalSupply;
    } catch { /* keep */ }
  }
  if (proj && proj.supply && /进度\s*100\s*%/.test(proj.supply)) {
    proj.nftMintStatus = "full";
    return false;
  }
  const status = GR.nftMintability(max, minted);
  if (status === "mintable") {
    if (max != null) proj.maxSupply = max;
    if (minted != null) proj.totalSupply = minted;
    return true;
  }
  proj.nftMintStatus = status;
  return false;
}

async function attributeEvm(rpcs, explorerAddr, blocksToScan, chainId, endBlockOverride, opts = {}) {
  const lite = !!opts.lite;
  const caller = ID.makeCaller(rpcs, fetchJson);
  const latestNum = endBlockOverride || Number(ID.hexToBig(await caller.rpc('eth_blockNumber', [])));
  const scan = await ID.scanBlocks(caller, { endBlock: latestNum, count: blocksToScan, chainId });

  const base = {
    scannedBlocks: scan.scanned,
    endBlock: latestNum,
    skipped: [],
    topContracts: scan.targets.slice(0, 12),
    mintCollections: scan.collections.slice(0, 12),
    tokenParts: (scan.tokenParts || []).slice(0, 12),
    // Full ERC-20 Transfer list (before the gas top-12 slice), compact: used to add the
    // top tokens by transfer count as candidates. Not written to status in projects mode.
    tokenPartsAll: (scan.tokenParts || []).map((t) => ({
      address: t.address, gasUsed: t.gasUsed || 0, txCount: t.txCount || 0,
      uniqueSenders: t.uniqueSenders || 0, infra: t.infra || null,
    })),
  };

  if (lite) {
    const topColl = (scan.collections || []).find((c) => c && !c.infra);
    const nonInfra = (scan.targets || []).filter((x) => x && !x.infra && x.address !== 'CREATE');
    const pick = topColl || nonInfra[0] || null;
    return {
      ...base,
      top: pick
        ? { address: pick.address, explorer: explorerAddr.replace('{addr}', pick.address), method: pick.method || ID.methodLabel(pick.topSelector), mintLike: !!topColl }
        : null,
      kind: topColl ? 'mint' : (pick ? 'gas-top' : 'none'),
      identity: null,
      projectName: null,
      supplyHint: null,
      mintSite: null,
      mintSiteNote: 'lite',
      summary: '轻量扫描近 ' + scan.scanned + ' 块，候选 NFT ' + (scan.collections || []).length + ' / 代币日志 ' + (scan.tokenParts || []).length + ' / 调用目标 ' + (scan.targets || []).length + '（分级判定自行识别前 4）。',
    };
  }

  const idCache = new Map();
  async function ident(addr) {
    if (!idCache.has(addr)) idCache.set(addr, await ID.identifyContract(caller, addr, { fetchText, fetchJson, chainId }));
    return idCache.get(addr);
  }
  const isLp = (id) => !!(id && (LP_RE.test(id.name || '') || LP_RE.test(id.symbol || '') || /liquidity position/i.test(id.description || '')));

  const mintCandidates = [];
  const skipped = [];
  for (const c of scan.collections.slice(0, 6)) {
    const id = await ident(c.address);
    if (c.infra || id.infra) { skipped.push({ address: c.address, why: '基础设施 ' + (c.infra || id.infra) }); continue; }
    if (isLp(id)) { skipped.push({ address: c.address, why: '流动性仓位 NFT：' + (id.name || id.symbol) }); continue; }
    if (id.standard === 'ERC-20') { skipped.push({ address: c.address, why: 'ERC-20' }); continue; }
    mintCandidates.push({ c, id });
  }
  base.skipped = skipped;

  if (mintCandidates.length) {
    const { c, id } = mintCandidates[0];
    const projectName = id.name ? id.name + (id.symbol && id.symbol !== id.name ? '（' + id.symbol + '）' : '') : null;
    let supply = ID.formatSupply(id);
    if (!supply && id.description) {
      const m = /([\d][\d,]{2,})\s*(?:tokens|枚|个)/i.exec(id.description);
      if (m) supply = '总量 ' + m[1].replace(/,/g, '') + '（来自链上元数据描述）';
    }
    const callers = c.calledContracts.slice(0, 3).map((x) => shortAddr(x.address)).join('、');
    const share = scan.totalGas ? ((c.gasUsed / scan.totalGas) * 100).toFixed(1) : '?';
    const summary =
      '近 ' + scan.scanned + ' 个区块（至 ' + latestNum + '）检测到 ' + (projectName || '未命名合约 ' + shortAddr(c.address)) +
      ' 的铸造事件 ' + c.minted + ' 次、' + c.txCount + ' 笔交易，相关交易消耗约 ' + c.gasUsed.toLocaleString('en-US') +
      ' gas（约占这些区块交易 gas 的 ' + share + '%）；交易直接调用的合约：' + callers +
      (c.topSelector ? '，调用方法 ' + ID.methodLabel(c.topSelector) : '') + '。';
    return {
      ...base,
      top: { address: c.address, explorer: explorerAddr.replace('{addr}', c.address), method: ID.methodLabel(c.topSelector), mintLike: true },
      kind: 'mint',
      identity: id,
      projectName,
      supplyHint: supply,
      mintSite: id.website || null,
      mintSiteNote: id.website ? '来自 ' + id.websiteField : '未找到（链上元数据 contractURI/tokenURI 与已验证源码中没有明确官网）',
      description: id.description,
      summary,
    };
  }

  const nonInfra = scan.targets.filter((x) => !x.infra && x.address !== 'CREATE');
  const mintSel = nonInfra.filter((x) => x.mintSelector);
  const pick = mintSel[0] || nonInfra[0] || null;
  if (!pick) {
    const infraTop = scan.targets[0];
    return {
      ...base,
      top: infraTop ? { address: infraTop.address, explorer: explorerAddr.replace('{addr}', infraTop.address), method: infraTop.method, mintLike: false } : null,
      kind: 'none', projectName: null, supplyHint: null, mintSite: null, mintSiteNote: '未找到',
      summary: '近 ' + scan.scanned + ' 个区块没有发现 NFT 铸造事件；耗 gas 最多的是基础设施合约' + (infraTop ? '（' + (infraTop.infra || shortAddr(infraTop.address)) + '）' : '') + '，未能归因到具体 mint 项目。',
    };
  }
  const id = await ident(pick.address);
  const nm = id.name ? id.name + (id.symbol && id.symbol !== id.name ? '（' + id.symbol + '）' : '') : null;
  const infraLike = id.standard === 'ERC-20';
  return {
    ...base,
    top: { address: pick.address, explorer: explorerAddr.replace('{addr}', pick.address), method: pick.method, mintLike: !!mintSel[0] },
    kind: mintSel[0] ? 'mint-selector' : 'gas-top',
    identity: id,
    projectName: infraLike ? null : nm,
    supplyHint: infraLike ? null : ID.formatSupply(id),
    mintSite: infraLike ? null : id.website || null,
    mintSiteNote: !infraLike && id.website ? '来自 ' + id.websiteField : '未找到',
    summary:
      '近 ' + scan.scanned + ' 个区块没有发现 NFT 铸造事件。' +
      (mintSel[0] ? '调用方法像 mint/claim 的合约：' : '耗 gas 最多的非基础设施合约：') +
      (nm || shortAddr(pick.address)) + ' ' + shortAddr(pick.address) + '，' + pick.txCount + ' 笔，约 ' + pick.gasUsed.toLocaleString('en-US') + ' gas，方法 ' + pick.method +
      (infraLike ? '。该合约是 ERC-20，不作为 mint 项目。' : '。'),
  };
}

async function attributeBtc(reading) {
  let scan = null;
  try { scan = await ID.scanBtcBlocks(fetchText, fetchJson, 2); } catch (e) { scan = null; }
  const note = 'BTC 没有 mint 网站概念；铭文/符文项目通常没有可从链上确认的官网，因此不给 mint 网站。';
  if (!scan) {
    return { projectName: null, supplyHint: null, mintSite: null, mintSiteNote: note, summary: '当前最快 ' + reading.gas + ' sat/vB。BTC 区块扫描失败，无法判断铭文/符文聚集。', topContracts: [], top: null, scannedBlocks: 0 };
  }
  const feeShare = (x) => (scan.totalFees ? ((x / scan.totalFees) * 100).toFixed(1) + '%' : '?');
  const names = Object.entries(scan.names).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const heights = scan.blocks.map((b) => b.height).join('、');
  const parts = [];
  parts.push('最近 ' + scan.blocks.length + ' 个区块（' + heights + '）共 ' + scan.txCount + ' 笔交易');
  parts.push('铭文交易 ' + scan.inscriptions + ' 笔（手续费占比 ' + feeShare(scan.inscriptionFees) + '）');
  const ids = Object.entries(scan.runeMintIds || {}).sort((a, b) => b[1] - a[1]);
  parts.push('含符文协议输出的交易 ' + scan.runeStones + ' 笔（手续费占比 ' + feeShare(scan.runeFees) + '），其中符文铸造 ' + scan.runeMints + ' 笔（铸造手续费占比 ' + feeShare(scan.runeMintFees || 0) + '）' + (scan.runeEtchings ? '，符文蚀刻 ' + scan.runeEtchings + ' 笔' : ''));
  if (ids.length) parts.push('铸造标记里出现最多的符文 ID 字段 ' + ids[0][0] + ' 共 ' + ids[0][1] + ' 笔' + (Number(ids[0][0].split(':')[0]) < 840000 ? '（该 ID 早于符文启用高度 840000，含义不明，不当作项目名）' : '') + (ids.length > 1 ? '，其次 ' + ids[1][0] + ' 共 ' + ids[1][1] + ' 笔' : ''));
  if (names.length) parts.push('铭文铸造/部署内容里出现的名称：' + names.map(([k, v]) => k + '×' + v).join('、'));
  if (scan.runeMints > 0) parts.push('符文名称无法从免费公开接口解析');
  let topName = null;
  if (names.length && names[0][1] >= 3 && scan.inscriptionFees > (scan.runeMintFees || 0)) topName = names[0][0].split(':').slice(1).join(':') + '（铭文）';
  else if (ids.length && Number(ids[0][0].split(':')[0]) >= 840000 && ids[0][1] >= 20 && ids[0][1] >= scan.runeMints * 0.5 && (scan.runeMintFees || 0) >= scan.totalFees * 0.3) topName = '符文 ID ' + ids[0][0] + '（名称无法解析）';
  return {
    projectName: topName, supplyHint: null, mintSite: null, mintSiteNote: note,
    summary: '当前最快 ' + reading.gas + ' sat/vB。' + parts.join('；') + '。',
    btcScan: scan, topContracts: [], top: null, scannedBlocks: scan.blocks.length,
  };
}
const KIND_LABEL = { NFT: "NFT", TOKEN: "代币", OTHER: "其他", BTC: "BTC" };

function buildGradedAlert({ chainReading, spike, proj, n, reason }) {
  return {
    id: chainReading.chain + "-" + (proj.key || proj.address) + "-a" + n + "-" + Date.now(),
    title: (KIND_LABEL[proj.kind] || proj.kind) + " · 第" + n + "次报警",
    graded: true,
    alertN: n,
    triggerReason: reason,
    chain: chainReading.chain,
    chainLabel: chainReading.chainLabel,
    timeShanghai: nowShanghai(),
    timeUtc: isoNow(),
    gas: chainReading.gas,
    unit: chainReading.unit,
    baseline: spike.baseline,
    spikeReason: spike.reason,
    project: proj.name || ("未知 " + shortAddr(proj.address)),
    mintSite: proj.mintSite || "未找到",
    oneLiner: reason + "。项目：" + (proj.name || shortAddr(proj.address)) + "（" + (KIND_LABEL[proj.kind] || proj.kind) + "）。",
    supply: proj.kind === "NFT" ? nftAlertSupply(proj.supply) : (proj.supply || (proj.kind === "TOKEN" ? (proj.priceUnknown ? "价格未知" : ("现价 $" + proj.priceNow)) : "总量未知")),
    explorer: proj.explorer || chainReading.explorer,
    kind: proj.kind,
    contract: proj.address,
    twitter: proj.twitter || null,
  };
}

// NFT alert supply: always show total and minted progress. Legacy strings are converted without inventing numbers.
function nftAlertSupply(sup) {
  if (!sup) return "总量未知 · 已铸造未知";
  const s = String(sup);
  if (/总量/.test(s) && /已铸造/.test(s)) return s;
  let m = /^已铸造\/当前供应 (\d+)/.exec(s);
  if (m) return "总量未知 · 已铸造 " + m[1];
  m = /^总量 ([\d,]+)/.exec(s);
  if (m) return "总量 " + m[1].replace(/,/g, "") + " · 已铸造未知" + (s.includes("来自链上元数据描述") ? "（总量来自链上元数据描述）" : "");
  if (s === "总量未知") return "总量未知 · 已铸造未知";
  return s;
}

const NFT_SUPPLY_RPCS = { ETH: ETH_RPCS, BSC: BSC_RPCS, BASE: BASE_RPCS, XLAYER: XLAYER_RPCS, INK: INK_RPCS };
const nftSupplyCache = new Map(); // key -> { at, text }
const NFT_SUPPLY_TTL_MS = 60 * 1000;

async function nftEthCall(rpcs, to, data) {
  for (const url of rpcs) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const j = await res.json();
      if (j && typeof j.result === "string") return { ok: true, result: j.result };
      if (j && j.error) return { ok: true, result: "0x" }; // reverted: method not present
    } catch { /* try next rpc */ }
  }
  return { ok: false, result: null };
}

/** Read NFT cap (maxSupply) and minted (totalSupply) from chain. Returns text or null if RPC failed. */
async function readNftSupplyText(chain, addr) {
  const rpcs = NFT_SUPPLY_RPCS[chain];
  if (!rpcs || !/^0x[0-9a-fA-F]{40}$/.test(addr || "")) return null;
  const key = chain + ":" + addr.toLowerCase();
  const hit = nftSupplyCache.get(key);
  if (hit && Date.now() - hit.at < NFT_SUPPLY_TTL_MS) return hit.text;
  const [tsR, msR] = await Promise.all([
    nftEthCall(rpcs, addr, "0x18160ddd"),
    nftEthCall(rpcs, addr, "0xd5abeb01"),
  ]);
  if (!tsR.ok && !msR.ok) return null;
  const ts = tsR.ok ? ID.decodeUint(tsR.result || "") : null;
  const ms = msR.ok ? ID.decodeUint(msR.result || "") : null;
  const minted = ts != null && ts < 10n ** 40n ? ts.toString() : null;
  const max = ms != null && ms > 0n && ms < 10n ** 30n ? ms.toString() : null;
  const text = ID.formatNftSupply(max, minted);
  nftSupplyCache.set(key, { at: Date.now(), text });
  return text;
}

/** Refresh NFT supply text on tracked projects and stored graded alerts (display only; does not resend). */
async function refreshNftSupplies(tracking, alerts) {
  const jobs = [];
  for (const chain of Object.keys(tracking || {})) {
    const tr = tracking[chain];
    if (!tr || !tr.projects) continue;
    for (const p of Object.values(tr.projects)) {
      if (p && p.kind === "NFT") jobs.push({ chain, addr: p.address || p.key, set: (t) => { p.supply = t; } });
    }
  }
  for (const a of (alerts && alerts.items) || []) {
    if (a && a.kind === "NFT") jobs.push({ chain: a.chain, addr: a.contract, set: (t) => { a.supply = t; } });
  }
  await Promise.all(jobs.map(async (j) => {
    try {
      const t = await readNftSupplyText(j.chain, j.addr);
      if (t) j.set(t);
      else if (j.chain in NFT_SUPPLY_RPCS) { /* RPC failed: keep previous text */ }
    } catch { /* keep previous */ }
  }));
  // Legacy NFT alert strings that could not be refreshed still show both labels.
  for (const a of (alerts && alerts.items) || []) {
    if (a && a.kind === "NFT") a.supply = nftAlertSupply(a.supply);
  }
}

function ensureTracker(tracking, chain, spike) {
  if (!tracking[chain]) {
    tracking[chain] = { startedAt: Date.now(), spikeReason: spike.reason, projects: {}, lastAnomalyAt: Date.now() };
  } else {
    tracking[chain].lastAnomalyAt = Date.now();
    tracking[chain].spikeReason = spike.reason;
  }
  return tracking[chain];
}

function ensureProj(tr, key, seed) {
  if (!tr.projects[key]) tr.projects[key] = { key, events: [], firstAlert: null, secondAlert: null, priceStart: null, priceNow: null, priceUnknown: true, ...seed };
  else {
    const p = tr.projects[key];
    if (seed.name && !p.name) p.name = seed.name;
    if (seed.mintSite && !p.mintSite) p.mintSite = seed.mintSite;
    if (seed.kind) p.kind = seed.kind;
    if (seed.supply && !p.supply) p.supply = seed.supply;
    // NFT: keep the total + minted progress text current when re-identified
    if (seed.supply && p.kind === "NFT" && seed.kind === "NFT" && /已铸造/.test(seed.supply)) p.supply = seed.supply;
    if (seed.twitter && !p.twitter) p.twitter = seed.twitter;
  }
  return tr.projects[key];
}

function participantsMap(entry) {
  const out = {};
  if (!entry) return out;
  if (Array.isArray(entry.senders)) {
    for (const s of entry.senders) if (s) out[String(s).toLowerCase()] = 1;
  } else if (entry.senders && typeof entry.senders === "object") {
    for (const s of Object.keys(entry.senders)) if (s) out[String(s).toLowerCase()] = 1;
  }
  if (entry.signers && typeof entry.signers === "object") {
    for (const s of Object.keys(entry.signers)) if (s) out[String(s)] = 1;
  }
  if (entry.participants && typeof entry.participants === "object") {
    for (const s of Object.keys(entry.participants)) if (s) out[String(s).toLowerCase()] = 1;
  }
  return out;
}

/**
 * Align with live.js updateEvmTracker:
 * - each round look at top 4 candidates (NFT mint / ERC-20 Transfer / other targets by gas)
 * - already-tracked non-TOKEN projects keep advancing check windows even if not in top 4
 * - tracked TOKEN projects get a price check every round (improvement over page-only-top)
 */
async function gradedFromEvmAttribution({ chainReading, spike, attribution, tracking, chainId, newAlerts, rpcs }) {
  const tr = ensureTracker(tracking, chainReading.chain, spike);
  const now = Date.now();
  const explorerTmpl = chainReading.explorerAddr || "https://etherscan.io/address/{addr}";
  const caller = ID.makeCaller(rpcs || ETH_RPCS, fetchJson);
  const idCache = new Map();
  async function ident(addr) {
    const key = String(addr).toLowerCase();
    if (!idCache.has(key)) idCache.set(key, await ID.identifyContract(caller, key, { fetchText, fetchJson, chainId }));
    return idCache.get(key);
  }

  const candidates = [];
  for (const c of attribution.mintCollections || []) {
    if (!c || !c.address || c.infra) continue;
    candidates.push({
      address: String(c.address).toLowerCase(),
      gas: c.gasUsed || 0,
      hintKind: "NFT",
      participants: participantsMap(c),
      minted: c.minted || 0,
    });
  }
  for (const c of attribution.tokenParts || []) {
    if (!c || !c.address || c.infra) continue;
    if ((c.txCount || 0) < 3) continue;
    candidates.push({
      address: String(c.address).toLowerCase(),
      gas: c.gasUsed || 0,
      hintKind: "TOKEN",
      participants: participantsMap(c),
      minted: 0,
    });
  }
  for (const c of attribution.topContracts || []) {
    if (!c || !c.address || c.infra || c.address === "CREATE") continue;
    candidates.push({
      address: String(c.address).toLowerCase(),
      gas: c.gasUsed || 0,
      hintKind: "OTHER",
      participants: participantsMap(c),
      minted: 0,
    });
  }
  candidates.sort((a, b) => b.gas - a.gas);
  const seen = {};
  const top = [];
  for (const cand of candidates) {
    if (top.length >= 4) break;
    if (seen[cand.address]) continue;
    seen[cand.address] = 1;
    top.push(cand);
  }

  // Also track the top 4 ERC-20 tokens by Transfer count (txCount), taken from the full
  // token list rather than the gas top-12 slice, so a busy token with low gas per tx
  // (e.g. 善绵绵) is still discovered. Merged with the gas top 4; duplicates skipped.
  {
    const byCount = (attribution.tokenPartsAll || attribution.tokenParts || [])
      .filter((c) => c && c.address && !c.infra && (c.txCount || 0) >= 3)
      .map((c) => ({
        address: String(c.address).toLowerCase(),
        gas: c.gasUsed || 0,
        txCount: c.txCount || 0,
        hintKind: "TOKEN",
        participants: participantsMap(c),
        minted: 0,
        byTransferCount: true,
      }))
      .sort((a, b) => b.txCount - a.txCount || b.gas - a.gas);
    let added = 0;
    const seenCount = {};
    for (const cand of byCount) {
      if (added >= 4) break;
      if (seenCount[cand.address]) continue;
      seenCount[cand.address] = 1;
      added++;
      if (seen[cand.address]) continue;
      seen[cand.address] = 1;
      top.push(cand);
    }
  }

  const pricedThisRound = {};

  // Identify top candidates in parallel (big win vs sequential metadata fetches)
  const idByAddr = {};
  await Promise.all(top.map(async (cand) => {
    try { idByAddr[cand.address] = await ident(cand.address); }
    catch { idByAddr[cand.address] = null; }
  }));

  for (const cand of top) {
    const id = idByAddr[cand.address];
    if (id && id.infra) continue;
    if (id && LP_RE.test((id.name || "") + " " + (id.symbol || ""))) continue;
    let kind = GR.classifyFromIdentity(id, cand.hintKind || "OTHER");
    if (cand.minted && kind === "OTHER") kind = "NFT";
    if (cand.hintKind === "TOKEN" && kind === "OTHER") kind = "TOKEN";
    const name = id && id.name
      ? id.name + (id.symbol && id.symbol !== id.name ? "（" + id.symbol + "）" : "")
      : null;
    const proj = ensureProj(tr, cand.address, {
      address: cand.address,
      kind,
      name,
      mintSite: (id && id.website) || null,
      twitter: (id && id.twitter) || null,
      supply: id ? ID.formatSupply(id) : null,
      explorer: explorerTmpl.replace("{addr}", cand.address),
      priceToken: (id && id.address) || cand.address,
    });
    if (id) {
      if (id.maxSupply != null) proj.maxSupply = id.maxSupply;
      if (id.totalSupply != null) proj.totalSupply = id.totalSupply;
      if (id.website && !proj.mintSite) proj.mintSite = id.website;
      if (id.implementation) proj.implementation = id.implementation;
    }
    if (kind && proj.kind !== kind && !proj.firstAlert) proj.kind = kind;
    if (name && !proj.name) proj.name = name;
    GR.mergeParticipants(proj, cand.participants, now);

    if (kind === "TOKEN") {
      pricedThisRound[cand.address] = 1;
      const block = await HP.isBlockedToken(chainId, proj.address, rpcs);
      if (block.blocked) {
        proj.honeypot = true; // reuse hide/alert/feishu filters
        if (block.reason === "unrenounced") proj.unrenounced = true;
        continue;
      }
      proj.honeypot = false;
      proj.unrenounced = false;
      const market = await GR.fetchTokenMarket(chainId, proj.priceToken || proj.address);
      const hits = GR.evalTokenAlerts(proj, market);
      for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj, n: h.n, reason: h.reason }));
    } else {
      if (kind === "NFT" && !nftCanAlert(proj, id)) {
        // full or unknown mintability → do not Feishu-alert
        continue;
      }
      const hits = GR.evalParticipantAlerts(proj);
      for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj, n: h.n, reason: h.reason }));
    }
  }

  // Advance already-tracked NFT/OTHER not in top this round (same as live.js)
  for (const key of Object.keys(tr.projects || {})) {
    const p = tr.projects[key];
    if (!p || p.dropped || p.kind === "TOKEN") continue;
    if (seen[key]) continue;
    if (!p.discovered) continue;
    if (p.kind === "NFT") {
      // Re-check mintability from stored supply text is weak; require identity refresh when possible.
      let id2 = null;
      try { id2 = await ident(p.address || key); } catch {}
      if (!nftCanAlert(p, id2)) continue;
    }
    const hits = GR.evalParticipantAlerts(p);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj: p, n: h.n, reason: h.reason }));
  }

  // Tracked TOKEN projects: price every round even if not in top 4.
  // Security APIs are expensive; only run full isBlockedToken when a price alert
  // might fire (or cache says blocked). Disk security cache + global concurrency
  // keep child rounds under the daemon timeout.
  const trackedTokens = Object.keys(tr.projects || {})
    .map((key) => tr.projects[key])
    .filter((p) => p && !p.dropped && p.kind === "TOKEN" && !p.honeypot && !p.secondAlert && !pricedThisRound[p.key || p.address]);
  const trackConc = Math.max(2, Number(process.env.GASWATCH_TRACK_CONCURRENCY || 12));
  await mapPool(trackedTokens, trackConc, async (p) => {
    const market = await GR.fetchTokenMarket(chainId, p.priceToken || p.address || p.key);
    const cached = HP.peekBlockedFromCache(chainId, p.address || p.key);
    if (cached && cached.blocked) {
      p.honeypot = true;
      if (cached.reason === "unrenounced") p.unrenounced = true;
      return;
    }
    if (!tokenMightAlert(p, market)) {
      // Still bootstrap / refresh price fields; no Feishu alert path this round.
      GR.evalTokenAlerts(p, market);
      return;
    }
    const block = await HP.isBlockedToken(chainId, p.address || p.key, rpcs);
    if (block.blocked) {
      p.honeypot = true;
      if (block.reason === "unrenounced") p.unrenounced = true;
      return;
    }
    p.honeypot = false;
    p.unrenounced = false;
    const hits = GR.evalTokenAlerts(p, market);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj: p, n: h.n, reason: h.reason }));
  });

  GR.pruneDropped(tr);
  tr.status = "监测中 · 项目 " + Object.keys(tr.projects).length + "（前4+已跟踪继续累计；未达标不写入告警）";
}

async function gradedFromBtc({ chainReading, spike, attribution, tracking, newAlerts }) {
  const tr = ensureTracker(tracking, "BTC", spike);
  const scan = attribution && attribution.btcScan;
  if (!scan) {
    for (const p of Object.values(tr.projects || {})) {
      if (!p || p.dropped || !p.discovered) continue;
      const hits = GR.evalParticipantAlerts(p);
      for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj: p, n: h.n, reason: h.reason }));
    }
    GR.pruneDropped(tr);
    tr.status = "BTC 扫描失败，已推进已跟踪簇的检测窗口";
    return;
  }
  const partsByKey = scan.participants || {};
  const names = Object.entries(scan.names || {}).sort((a, b) => b[1] - a[1]);
  const seen = {};
  const tipHeight = (scan.blocks && scan.blocks[0] && scan.blocks[0].height) || null;

  for (const [key, n] of names.slice(0, 8)) {
    seen[key] = 1;
    let label;
    let mintSite = null;
    if (key === "rune:cluster") label = "符文活动簇";
    else if (key.startsWith("BRC-20:")) {
      const tick = key.slice("BRC-20:".length);
      label = tick + "（BRC-20）";
      if (tick) mintSite = "https://unisat.io/brc20/" + encodeURIComponent(tick);
    } else if (key.startsWith("Bitmap:")) label = "Bitmap（铭文）";
    else if (key.startsWith("inscription:")) label = "未识别铭文簇";
    else label = key.split(":").slice(1).join(":") + "（铭文）";

    const proj = ensureProj(tr, key, {
      address: key,
      kind: "BTC",
      name: label,
      mintSite,
      explorer: tipHeight ? ("https://mempool.space/block/" + tipHeight) : chainReading.explorer,
    });
    const parts = partsByKey[key] || {};
    GR.mergeParticipants(proj, parts, Date.now());
    const hits = GR.evalParticipantAlerts(proj);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj, n: h.n, reason: h.reason }));
  }

  for (const key of Object.keys(tr.projects || {})) {
    const p = tr.projects[key];
    if (!p || p.dropped || seen[key] || !p.discovered) continue;
    const hits = GR.evalParticipantAlerts(p);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj: p, n: h.n, reason: h.reason }));
  }

  GR.pruneDropped(tr);
  tr.status = "监测中 · BTC 簇 " + Object.keys(tr.projects).length + "（唯一地址分级；未达标不报警）";
}

async function gradedFromSol({ chainReading, spike, attribution, tracking, newAlerts }) {
  const tr = ensureTracker(tracking, "SOL", spike);
  const progs = (attribution.programs || attribution.topContracts || []).filter((p) => p && !p.infra);
  const list = progs.length
    ? progs
    : (attribution.top ? [{ address: attribution.top.address, explorer: attribution.top.explorer, signers: {}, method: null }] : []);
  const seen = {};
  const topN = list.slice(0, 3);

  for (const p of topN) {
    const addr = p.address || p.program;
    if (!addr) continue;
    seen[addr] = 1;
    const known = p.known || p.method || null;
    let kind = "OTHER";
    if (known && /pump|raydium|orca|jupiter|meteora/i.test(String(known))) kind = "TOKEN";
    const proj = ensureProj(tr, addr, {
      address: addr,
      kind,
      name: known && known !== "未知程序" ? String(known) + "（程序）" : null,
      mintSite: null,
      explorer: p.explorer || ("https://solscan.io/account/" + addr),
    });
    GR.mergeParticipants(proj, participantsMap(p), Date.now());
    if (kind === "TOKEN") {
      proj.priceUnknown = true;
      if (!proj.priceBootstrapped) proj.priceBootstrapped = true;
    } else {
      const hits = GR.evalParticipantAlerts(proj);
      for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj, n: h.n, reason: h.reason }));
    }
  }

  for (const key of Object.keys(tr.projects || {})) {
    const p = tr.projects[key];
    if (!p || p.dropped || p.kind === "TOKEN" || seen[key] || !p.discovered) continue;
    const hits = GR.evalParticipantAlerts(p);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj: p, n: h.n, reason: h.reason }));
  }

  GR.pruneDropped(tr);
  tr.status = "监测中 · Solana 程序 " + Object.keys(tr.projects).length + "（唯一签名者分级；未达标不报警）";
}

export async function runOnce(opts = {}) {
  const mode = opts.mode || "full";
  fs.mkdirSync(DATA, { recursive: true });
  const historyPath = path.join(DATA, "history.json");
  const statusPath = path.join(DATA, "status.json");
  const alertsPath = path.join(DATA, "alerts.json");

  const history = readJson(historyPath, { BTC: [], ETH: [], XLAYER: [], BSC: [], BASE: [], SOL: [], INK: [] });
  for (const k of ["BTC", "ETH", "XLAYER", "BSC", "BASE", "SOL", "INK"]) if (!Array.isArray(history[k])) history[k] = [];
  const alerts = readJson(alertsPath, { items: [] });
  const trackingPath = path.join(DATA, "tracking.json");
  // Gas-only passes never use tracking; skipping the (large) file keeps gas checks light
  // and avoids holding a second copy in memory while a projects pass runs.
  const tracking = mode === "gas" ? {} : readJson(trackingPath, {});
  if (mode !== "gas") {
    // proj.events is a deprecated, write-only log that grew without bound (230MB+ file,
    // ~700MB heap) and led to heap-OOM crashes. Drop it on load.
    for (const tr of Object.values(tracking || {})) {
      if (!tr || !tr.projects || typeof tr.projects !== "object") continue;
      for (const p of Object.values(tr.projects)) {
        if (p && Array.isArray(p.events) && p.events.length) p.events = [];
        if (!p) continue;
        // TOKEN alerts are price-based; their address sets are never read. Drop them.
        if (p.kind === "TOKEN") {
          if (p.seenAddrs) delete p.seenAddrs;
          if (p.baselineAddrs) delete p.baselineAddrs;
          continue;
        }
        // NFT / OTHER / BTC: once the 2nd alert fired or its window closed, no further
        // alert can be produced, so the address sets are no longer needed. The project
        // record itself stays, so it is not rediscovered and alerted again.
        if (p.secondAlert || p.secondWindowClosed) {
          if (p.seenAddrs) delete p.seenAddrs;
          if (p.baselineAddrs) delete p.baselineAddrs;
          if (p.firstAlert && p.firstAlert.addrs) delete p.firstAlert.addrs;
        }
      }
    }
  }
  const forceAttr = process.env.FORCE_ATTRIBUTION === "1";

  console.log("[gas-watch] start " + nowShanghai() + " (Asia/Shanghai)");

  const readings = {};
  const errors = {};
  const snapshotPath = path.join(DATA, "latest_readings.json");
  const spikeLogPath = path.join(DATA, "spike_events.json");
  const cursorPath = path.join(DATA, "project_cursor.json");

  if (mode === "projects") {
    const snap = readJson(snapshotPath, null);
    if (!snap || !snap.readings) {
      console.log("[gas-watch] projects skip: no gas snapshot yet");
      return;
    }
    Object.assign(readings, snap.readings);
    Object.assign(errors, snap.errors || {});
    console.log("[gas-watch] projects start " + nowShanghai() + " from snapshot " + (snap.atShanghai || ""));
  } else {
  await Promise.all([
  (async () => {
  try {
    readings.BTC = await readBtc();
    console.log("BTC", readings.BTC.gas, readings.BTC.unit);
  } catch (e) {
    errors.BTC = String(e.message || e);
    console.error("BTC fail", e);
  }
  })(),
  (async () => {
  try {
    readings.ETH = await readEvm({
      name: "ETH",
      label: "Ethereum 主网",
      rpcs: ETH_RPCS,
      explorerTx: "https://etherscan.io/",
      explorerAddr: "https://etherscan.io/address/{addr}",
      native: "ETH",
    });
    // fix txCount when transactions is hash array
    if (readings.ETH.metrics.txCount === 0 && readings.ETH.metrics.blockNumber) {
      /* already set from length */
    }
    console.log("ETH", readings.ETH.gas, "gwei util", readings.ETH.metrics.utilization);
  } catch (e) {
    errors.ETH = String(e.message || e);
    console.error("ETH fail", e);
  }
  })(),
  (async () => {
  try {
    readings.XLAYER = await readEvm({
      name: "XLAYER",
      label: "OKB 主网（X Layer）",
      rpcs: XLAYER_RPCS,
      explorerTx: "https://www.okx.com/web3/explorer/xlayer",
      explorerAddr: "https://www.okx.com/web3/explorer/xlayer/address/{addr}",
      native: "OKB",
    });
    readings.XLAYER.okbNote =
      "「OKB 主网」按官方文档选取 X Layer（chainId 196 / 0xc4），原生 gas 代币为 OKB；旧 OKX Chain（OKC）已不是当前 OKB gas 主场景。依据：OKX Onchain OS / X Layer 网络信息页。";
    console.log("XLAYER", readings.XLAYER.gas, "gwei util", readings.XLAYER.metrics.utilization);
  } catch (e) {
    errors.XLAYER = String(e.message || e);
    console.error("XLAYER fail", e);
  }
  })(),
  (async () => {
  try {
    readings.BASE = await readEvm({
      name: "BASE",
      label: "Base 主网",
      rpcs: BASE_RPCS,
      explorerTx: "https://basescan.org/",
      explorerAddr: "https://basescan.org/address/{addr}",
      native: "ETH",
    });
    console.log("BASE", readings.BASE.gas, "gwei util", readings.BASE.metrics.utilization);
  } catch (e) {
    errors.BASE = String(e.message || e);
    console.error("BASE fail", e);
  }
  })(),
  (async () => {
  try {
    readings.BSC = await readEvm({
      name: "BSC",
      label: "BSC 主网（BNB Smart Chain）",
      rpcs: BSC_RPCS,
      explorerTx: "https://bscscan.com/",
      explorerAddr: "https://bscscan.com/address/{addr}",
      native: "BNB",
    });
    console.log("BSC", readings.BSC.gas, "gwei util", readings.BSC.metrics.utilization);
  } catch (e) {
    errors.BSC = String(e.message || e);
    console.error("BSC fail", e);
  }
  })(),
  (async () => {
  try {
    readings.INK = await readEvm({
      name: "INK",
      label: "Ink 主网",
      rpcs: INK_RPCS,
      explorerTx: "https://explorer.inkonchain.com/",
      explorerAddr: "https://explorer.inkonchain.com/address/{addr}",
      native: "ETH",
    });
    console.log("INK", readings.INK.gas, "gwei util", readings.INK.metrics.utilization);
  } catch (e) {
    errors.INK = String(e.message || e);
    console.error("INK fail", e);
  }
  })(),
  (async () => {
  try {
    readings.SOL = await SOL.readSolana({ blocks: 4 });
    console.log("SOL priority fee p90", readings.SOL.gas, "lamports; tps", readings.SOL.metrics.nonVoteTps);
  } catch (e) {
    errors.SOL = String(e.message || e);
    console.error("SOL fail", e);
  }
  })(),
  ]);
  }

  const newAlerts = [];
  const spikeLog = readJson(spikeLogPath, {});
  const projectCursor = readJson(cursorPath, {});
  function projectSpike(chain, spike) {
    if (mode !== "projects") return spike;
    const snap = readJson(snapshotPath, {});
    const stored = snap.spikes && snap.spikes[chain];
    const base = stored ? { ...stored } : { ...spike };
    const seen = Number(projectCursor[chain] || 0);
    const missed = (spikeLog[chain] || []).filter((e) => e && e.at > seen);
    if (missed.length && !base.anomaly) {
      base.anomaly = true;
      base.reason = missed[missed.length - 1].reason || base.reason;
    }
    return base;
  }

  const lite = mode === "projects";
  const chainJobs = [];

  async function processBtc() {
    if (!readings.BTC) {
      if (!(mode === "projects" && tracking.BTC)) return;
      readings.BTC = {
        chain: "BTC",
        chainLabel: "Bitcoin 主网",
        unit: "sat/vB",
        gas: null,
        metrics: {},
        explorer: "https://mempool.space/",
      };
    }
    const hist = (history.BTC || []).map((h) => h.gas);
    let spike = detectSpike(readings.BTC.gas ?? 0, hist, { minAbs: 3, ratio: 2.5, absDelta: 2, minSamples: 4 });
    let attribution = null;
    spike = projectSpike("BTC", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.BTC)) {
      const t0 = Date.now();
      try {
        attribution = await attributeBtc(readings.BTC);
        if (spike.anomaly || tracking.BTC) await gradedFromBtc({ chainReading: readings.BTC, spike, attribution, tracking, newAlerts });
      } catch (e) {
        console.error("[gas-watch] BTC projects error", e && e.message);
        // Still advance check windows for already-tracked clusters when scan fails
        const tr = tracking.BTC;
        if (tr && tr.projects) {
          for (const p of Object.values(tr.projects)) {
            if (!p || p.dropped || !p.discovered) continue;
            const hits = GR.evalParticipantAlerts(p);
            for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading: readings.BTC, spike, proj: p, n: h.n, reason: h.reason }));
          }
          tr.status = "BTC 扫描暂时失败，已推进检测窗口（" + (e && e.message || "error") + "）";
        }
      }
      if (!spike.anomaly && tracking.BTC && Date.now() - (tracking.BTC.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.BTC;
      if (lite) console.log("[gas-watch] BTC projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.BTC.push({ t: isoNow(), gas: readings.BTC.gas, metrics: readings.BTC.metrics });
    readings.BTC.spike = spike;
    readings.BTC.attribution = attribution;
  }

  async function processEth() {
    if (!readings.ETH) return;
    const hist = history.ETH.map((h) => h.gas);
    let spike = detectSpike(readings.ETH.gas, hist, { minAbs: 0.03, ratio: 2.0, absDelta: 0.05, minSamples: 4 });
    // utilization bump (kept from prior logic if present inline — see below util helper)
    spike = applyUtilSpike(spike, readings.ETH, history.ETH);
    let attribution = null;
    spike = projectSpike("ETH", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.ETH)) {
      const t0 = Date.now();
      attribution = await attributeEvm(ETH_RPCS, readings.ETH.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS || 6), 1, process.env.REPLAY_ETH_BLOCK ? Number(process.env.REPLAY_ETH_BLOCK) : null, { lite });
      if (spike.anomaly || tracking.ETH) await gradedFromEvmAttribution({ chainReading: readings.ETH, spike, attribution, tracking, chainId: 1, newAlerts, rpcs: ETH_RPCS });
      if (!spike.anomaly && tracking.ETH && Date.now() - (tracking.ETH.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.ETH;
      if (lite) console.log("[gas-watch] ETH projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.ETH.push({ t: isoNow(), gas: readings.ETH.gas, metrics: readings.ETH.metrics });
    readings.ETH.spike = spike;
    readings.ETH.attribution = attribution;
  }

  async function processXlayer() {
    if (!readings.XLAYER) return;
    const hist = history.XLAYER.map((h) => h.gas);
    // OKB/X Layer: gasPrice stays near 0.02 gwei and utilization is usually under 1%.
    // Old gates minAbs 0.05 / ratio 3 and utilMin 0.6 / utilHigh 0.85 never saw real OKB bursts.
    let spike = detectSpike(readings.XLAYER.gas ?? 0, hist, { minAbs: 0.028, ratio: 1.6, absDelta: 0.01, minSamples: 4 });
    spike = applyUtilSpike(spike, readings.XLAYER, history.XLAYER, { utilHigh: 0.05, utilRatio: 2.2, utilMin: 0.025 });
    let attribution = null;
    spike = projectSpike("XLAYER", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.XLAYER)) {
      const t0 = Date.now();
      attribution = await attributeEvm(XLAYER_RPCS, readings.XLAYER.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_XLAYER || 30), 196, process.env.REPLAY_XLAYER_BLOCK ? Number(process.env.REPLAY_XLAYER_BLOCK) : null, { lite });
      if (spike.anomaly || tracking.XLAYER) await gradedFromEvmAttribution({ chainReading: readings.XLAYER, spike, attribution, tracking, chainId: 196, newAlerts, rpcs: XLAYER_RPCS });
      if (!spike.anomaly && tracking.XLAYER && Date.now() - (tracking.XLAYER.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.XLAYER;
      if (lite) console.log("[gas-watch] XLAYER projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.XLAYER.push({ t: isoNow(), gas: readings.XLAYER.gas, metrics: readings.XLAYER.metrics });
    readings.XLAYER.spike = spike;
    readings.XLAYER.attribution = attribution;
  }

  async function processBase() {
    if (!readings.BASE) return;
    const hist = history.BASE.map((h) => h.gas);
    let spike = detectSpike(readings.BASE.gas, hist, { minAbs: 0.01, ratio: 2.5, absDelta: 0.02, minSamples: 4 });
    spike = applyUtilSpike(spike, readings.BASE, history.BASE);
    let attribution = null;
    spike = projectSpike("BASE", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.BASE)) {
      const t0 = Date.now();
      attribution = await attributeEvm(BASE_RPCS, readings.BASE.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_BASE || 15), 8453, process.env.REPLAY_BASE_BLOCK ? Number(process.env.REPLAY_BASE_BLOCK) : null, { lite });
      if (spike.anomaly || tracking.BASE) await gradedFromEvmAttribution({ chainReading: readings.BASE, spike, attribution, tracking, chainId: 8453, newAlerts, rpcs: BASE_RPCS });
      if (!spike.anomaly && tracking.BASE && Date.now() - (tracking.BASE.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.BASE;
      if (lite) console.log("[gas-watch] BASE projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.BASE.push({ t: isoNow(), gas: readings.BASE.gas, metrics: readings.BASE.metrics });
    readings.BASE.spike = spike;
    readings.BASE.attribution = attribution;
  }

  async function processBsc() {
    if (!readings.BSC) return;
    const hist = history.BSC.map((h) => h.gas);
    let spike = detectSpike(readings.BSC.gas ?? 0, hist, { minAbs: 0.05, ratio: 2.5, absDelta: 0.05, minSamples: 4 });
    spike = applyUtilSpike(spike, readings.BSC, history.BSC, { utilHigh: 0.85, utilRatio: 2.5, utilMin: 0.6 });
    let attribution = null;
    spike = projectSpike("BSC", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.BSC)) {
      const t0 = Date.now();
      attribution = await attributeEvm(BSC_RPCS, readings.BSC.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_BSC || 100), 56, process.env.REPLAY_BSC_BLOCK ? Number(process.env.REPLAY_BSC_BLOCK) : null, { lite });
      if (spike.anomaly || tracking.BSC) await gradedFromEvmAttribution({ chainReading: readings.BSC, spike, attribution, tracking, chainId: 56, newAlerts, rpcs: BSC_RPCS });
      if (!spike.anomaly && tracking.BSC && Date.now() - (tracking.BSC.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.BSC;
      if (lite) console.log("[gas-watch] BSC projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.BSC.push({ t: isoNow(), gas: readings.BSC.gas, metrics: readings.BSC.metrics });
    readings.BSC.spike = spike;
    readings.BSC.attribution = attribution;
  }

  // Ink new-chain: raise sensitivity. Before Base-like 0.01/2.5/0.02; after 0.005/1.8/0.008.
  async function processInk() {
    if (!readings.INK) return;
    const hist = history.INK.map((h) => h.gas);
    let spike = detectSpike(readings.INK.gas, hist, { minAbs: 0.0012, ratio: 1.5, absDelta: 0.0003, minSamples: 4 });
    spike = applyUtilSpike(spike, readings.INK, history.INK, { utilHigh: 0.7, utilRatio: 1.8, utilMin: 0.45 });
    let attribution = null;
    spike = projectSpike("INK", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.INK)) {
      const t0 = Date.now();
      attribution = await attributeEvm(INK_RPCS, readings.INK.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_INK || 30), 57073, process.env.REPLAY_INK_BLOCK ? Number(process.env.REPLAY_INK_BLOCK) : null, { lite });
      if (spike.anomaly || tracking.INK) await gradedFromEvmAttribution({ chainReading: readings.INK, spike, attribution, tracking, chainId: 57073, newAlerts, rpcs: INK_RPCS });
      if (!spike.anomaly && tracking.INK && Date.now() - (tracking.INK.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.INK;
      if (lite) console.log("[gas-watch] INK projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.INK.push({ t: isoNow(), gas: readings.INK.gas, metrics: readings.INK.metrics });
    readings.INK.spike = spike;
    readings.INK.attribution = attribution;
  }

  async function processSol() {
    if (!readings.SOL) return;
    const hist = history.SOL.map((h) => h.gas).filter((x) => x != null);
    let spike = detectSpike(readings.SOL.gas ?? 0, hist, { minAbs: 20000, ratio: 3, absDelta: 50000, minSamples: 4 });
    let attribution = null;
    spike = projectSpike("SOL", spike);
    if (mode !== "gas" && (spike.anomaly || forceAttr || tracking.SOL)) {
      const t0 = Date.now();
      // Refresh SOL programs/signers for this projects round
      try {
        const live = await SOL.readSolana({ blocks: 4, collectPrograms: true });
        readings.SOL.programs = live.programs;
        readings.SOL.gas = live.gas;
        readings.SOL.metrics = { ...readings.SOL.metrics, ...live.metrics };
      } catch (e) {
        console.error("[gas-watch] SOL refresh failed", e && e.message);
      }
      attribution = SOL.attributeSolana(readings.SOL);
      if (spike.anomaly || tracking.SOL) await gradedFromSol({ chainReading: readings.SOL, spike, attribution, tracking, newAlerts });
      if (!spike.anomaly && tracking.SOL && Date.now() - (tracking.SOL.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.SOL;
      if (lite) console.log("[gas-watch] SOL projects " + (Date.now() - t0) + "ms");
    }
    if (mode !== "projects") history.SOL.push({ t: isoNow(), gas: readings.SOL.gas, metrics: readings.SOL.metrics });
    readings.SOL.spike = spike;
    if (attribution) readings.SOL.attribution = attribution;
    delete readings.SOL.programs;
  }

  function applyUtilSpike(spike, reading, histRows, opts = {}) {
    const utilHigh = opts.utilHigh ?? 0.9;
    const utilRatio = opts.utilRatio ?? 2.5;
    const utilMin = opts.utilMin ?? 0.6;
    const util = reading.metrics && reading.metrics.utilization;
    if (util == null) return spike;
    const utilHist = histRows.map((h) => h.metrics?.utilization).filter((x) => x != null);
    let ur = null;
    if (utilHist.length >= 4 && util >= utilMin && util >= median(utilHist) * utilRatio) {
      ur = "区块利用率异动（基线 " + median(utilHist).toFixed(3) + " → 当前 " + util.toFixed(3) + "）";
    } else if (util >= utilHigh) {
      ur = "区块利用率偏高 " + util.toFixed(3);
    }
    if (!ur) return spike;
    const out = { ...spike, anomaly: true };
    out.reason = (spike.reason && spike.reason !== "未触发阈值" && !String(spike.reason).includes("样本不足") ? spike.reason + "；" : "") + ur;
    return out;
  }

  // Projects: all chains in parallel. Full mode: also parallel for speed.
  if (mode === "gas") {
    await Promise.all([processBtc(), processEth(), processXlayer(), processBase(), processBsc(), processInk(), processSol()]);
  } else {
    const tAll = Date.now();
    await Promise.all([processBtc(), processEth(), processXlayer(), processBase(), processBsc(), processInk(), processSol()]);
    if (mode === "projects") console.log("[gas-watch] all-chain projects wall " + (Date.now() - tAll) + "ms");
  }

  for (const k of Object.keys(history)) {
    history[k] = history[k].slice(-HISTORY_MAX);
  }
  if (newAlerts.length) {
    alerts.items = [...newAlerts, ...alerts.items].slice(0, ALERTS_MAX);
  }
  alerts.items = alerts.items.map((a) => a.graded ? a : { ...a, graded: false, title: a.title || "gas异常(旧)" });
  if (mode !== "gas") {
    try { await refreshNftSupplies(tracking, alerts); } catch (e) { console.error("[gas-watch] nft supply refresh failed:", e && e.message); }
    autoClean({ root: ROOT, tracking, trackingPath });
    writeJson(trackingPath, tracking);
    writeJson(alertsPath, alerts);
  }

  const status = {
    updatedAt: isoNow(),
    updatedAtShanghai: nowShanghai(),
    timezone: "Asia/Shanghai",
    okbChainChoice: {
      chosen: "X Layer",
      chainId: 196,
      nativeGasToken: "OKB",
      rpc: "https://rpc.xlayer.tech",
      reason: "OKX 官方文档：X Layer mainnet 的 Token symbol 为 OKB、Chain ID 196。旧 OKX Chain（OKC）不是当前「OKB 主网 gas」所指。",
      docs: "https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information",
    },
    limitations: [
      "不消耗 Grok/AI token；全部用公开 RPC、mempool.space、DexScreener、Sourcify。",
      "gas/手续费异动只启动监测，不直接作为用户报警；达到分级条件才写入 graded 报警。",
      "NFT / 其他 / BTC：首次归因后 5 次检测内新增唯一地址 ≥20 → 第1次；之后 5 次内再新增 ≥60 → 第2次。",
      "代币：相对异动起点涨≥20% → 第1次；相对第1次报警价再涨≥30% → 第2次；无可靠 DexScreener 价格则标价格未知且不报价格警。",
      "EVM 分类用 ERC165 / decimals；代理尽量看 EIP-1967 implementation。Solana 分不清就归其他。BTC 按铭文/符文聚类。",
      "mint 网站只在链上元数据明确写出时展示，否则写未找到，不编造。",
      "页面打开时每 30 秒检查（浏览器）；Actions 约每 5 分钟作慢速记录。提示音只在分级报警时播报。",
      "X Layer 的 eth_gasPrice 常钉在约 0.02 gwei；异动更多看区块利用率。",
      "BSC baseFee 为 0，gasPrice 常约 0.05 gwei；异动主要看利用率。",
      "Solana 用优先费 p90；服务端按程序统计唯一签名者并做分级报警（与页面一致）。",
      "BTC 按铭文/符文簇统计唯一地址并做分级报警（与页面一致）。",
    ],
    chains: readings,
    errors,
    alertCount: alerts.items.length,
    lastAlerts: alerts.items.slice(0, 5),
  };

  if (mode !== "projects") {
    writeJson(historyPath, history);
    writeJson(statusPath, status);
    const spikes = {};
    const at = Date.now();
    for (const chain of ["BTC", "ETH", "XLAYER", "BASE", "BSC", "SOL", "INK"]) {
      const sp = readings[chain] && readings[chain].spike;
      if (!sp) continue;
      spikes[chain] = { anomaly: !!sp.anomaly, reason: sp.reason, baseline: sp.baseline, at };
      if (sp.anomaly) {
        if (!Array.isArray(spikeLog[chain])) spikeLog[chain] = [];
        spikeLog[chain].push({ at, reason: sp.reason || "" });
        spikeLog[chain] = spikeLog[chain].slice(-30);
      }
    }
    writeJson(spikeLogPath, spikeLog);
    const snapReadings = {};
    for (const chain of Object.keys(readings)) {
      const copy = { ...readings[chain] };
      delete copy.attribution;
      snapReadings[chain] = copy;
    }
    writeJson(snapshotPath, { at, atShanghai: nowShanghai(), readings: snapReadings, spikes, errors });
  } else {
    writeJson(alertsPath, alerts);
    const snap = readJson(snapshotPath, {});
    const cursorAt = snap.at || Date.now();
    for (const chain of ["BTC", "ETH", "XLAYER", "BASE", "BSC", "SOL", "INK"]) {
      projectCursor[chain] = Math.max(Number(projectCursor[chain] || 0), cursorAt);
    }
    writeJson(cursorPath, projectCursor);
  }
  if (mode === "full") {
    writeJson(alertsPath, alerts);
  }
  console.log("[gas-watch] done mode=" + mode + " newAlerts=" + newAlerts.length + " errors=" + JSON.stringify(errors));
}

async function main() {
  await runOnce();
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
