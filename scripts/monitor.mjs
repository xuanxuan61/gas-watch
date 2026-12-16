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

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      "User-Agent": "gas-watch/1.0 (+https://github.com/xuanxuan61/gas-watch)",
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) throw new Error(url + " HTTP " + res.status);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { "User-Agent": "gas-watch/1.0 (+https://github.com/xuanxuan61/gas-watch)" } });
  if (!res.ok) throw new Error(url + " HTTP " + res.status);
  return res.text();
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
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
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
  const fees = await fetchJson("https://mempool.space/api/v1/fees/recommended");
  let mempoolBlocks = null;
  try {
    mempoolBlocks = await fetchJson("https://mempool.space/api/v1/fees/mempool-blocks");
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

async function attributeEvm(rpcs, explorerAddr, blocksToScan, chainId, endBlockOverride) {
  const caller = ID.makeCaller(rpcs, fetchJson);
  const latestNum = endBlockOverride || Number(ID.hexToBig(await caller.rpc('eth_blockNumber', [])));
  const scan = await ID.scanBlocks(caller, { endBlock: latestNum, count: blocksToScan, chainId });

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

  const base = {
    scannedBlocks: scan.scanned,
    endBlock: latestNum,
    skipped,
    topContracts: scan.targets.slice(0, 6),
    mintCollections: scan.collections.slice(0, 6),
  };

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
  try { scan = await ID.scanBtcBlocks(fetchText, fetchJson, 3); } catch (e) { scan = null; }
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
    supply: proj.supply || (proj.kind === "TOKEN" ? (proj.priceUnknown ? "价格未知" : ("现价 $" + proj.priceNow)) : "总量未知"),
    explorer: proj.explorer || chainReading.explorer,
    kind: proj.kind,
    contract: proj.address,
    twitter: proj.twitter || null,
  };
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
    if (seed.twitter && !p.twitter) p.twitter = seed.twitter;
  }
  return tr.projects[key];
}

async function gradedFromEvmAttribution({ chainReading, spike, attribution, tracking, chainId, newAlerts }) {
  const tr = ensureTracker(tracking, chainReading.chain, spike);
  const now = Date.now();
  const id = attribution.identity;
  const top = attribution.top;
  if (!top || !top.address) {
    tr.status = "有 gas 异动但未归因到合约";
    return;
  }
  let kind = "OTHER";
  if (attribution.kind === "mint" || attribution.kind === "mint-selector") kind = "NFT";
  if (id && (id.standard === "ERC-721" || id.standard === "ERC-1155")) kind = "NFT";
  if (id && id.standard === "ERC-20") kind = "TOKEN";
  const name = attribution.projectName || null;
  const proj = ensureProj(tr, top.address.toLowerCase(), {
    address: top.address.toLowerCase(),
    kind,
    name,
    mintSite: attribution.mintSite || null,
    twitter: (id && id.twitter) || null,
    supply: attribution.supplyHint || null,
    explorer: top.explorer,
    priceToken: (id && id.address) || top.address,
  });
  const parts = {};
  for (const c of attribution.mintCollections || []) {
    if ((c.address || "").toLowerCase() === proj.address && Array.isArray(c.senders)) {
      for (const s of c.senders) if (s) parts[String(s).toLowerCase()] = 1;
    }
  }
  for (const c of attribution.topContracts || []) {
    if ((c.address || "").toLowerCase() === proj.address && Array.isArray(c.senders)) {
      for (const s of c.senders) if (s) parts[String(s).toLowerCase()] = 1;
    }
  }
  GR.mergeParticipants(proj, parts, now);

  if (kind === "TOKEN") {
    const price = await GR.fetchTokenPriceUsd(chainId, proj.priceToken || proj.address);
    const hits = GR.evalTokenAlerts(proj, price);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj, n: h.n, reason: h.reason }));
  } else {
    const hits = GR.evalParticipantAlerts(proj, now);
    for (const h of hits) newAlerts.push(buildGradedAlert({ chainReading, spike, proj, n: h.n, reason: h.reason }));
  }
  GR.pruneDropped(tr);
  tr.status = "监测中 · 项目 " + Object.keys(tr.projects).length + "（未达标不写入告警）";
}

async function gradedFromBtc({ chainReading, spike, attribution, tracking, newAlerts }) {
  const tr = ensureTracker(tracking, "BTC", spike);
  const scan = attribution.btcScan;
  if (!scan) { tr.status = "BTC 扫描失败"; return; }
  const names = Object.entries(scan.names || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (!names.length && scan.runeMints > 0) {
    ensureProj(tr, "rune:cluster", { address: "rune:cluster", kind: "BTC", name: "符文活动簇", mintSite: null, explorer: chainReading.explorer });
    tr.status = "监测中 · 符文有活动，但 Actions 路径未收集唯一地址，暂不报参与地址警";
    return;
  }
  for (const [key] of names) {
    const label = key.split(":").slice(1).join(":") + "（铭文）";
    ensureProj(tr, key, { address: key, kind: "BTC", name: label, mintSite: null, explorer: chainReading.explorer });
  }
  tr.status = "监测中 · 铭文簇 " + names.length + "（完整唯一地址请看页面 30 秒检测）";
}

async function gradedFromSol({ chainReading, spike, attribution, tracking, newAlerts }) {
  const tr = ensureTracker(tracking, "SOL", spike);
  const top = attribution.top;
  if (!top) { tr.status = "Solana 未归因"; return; }
  ensureProj(tr, top.address, {
    address: top.address,
    kind: "OTHER",
    name: attribution.projectName || null,
    mintSite: null,
    explorer: top.explorer,
  });
  tr.status = "监测中 · Solana 程序级（唯一签名者请看页面实时检测）";
}

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const historyPath = path.join(DATA, "history.json");
  const statusPath = path.join(DATA, "status.json");
  const alertsPath = path.join(DATA, "alerts.json");

  const history = readJson(historyPath, { BTC: [], ETH: [], XLAYER: [], BSC: [], BASE: [], SOL: [] });
  for (const k of ["BTC", "ETH", "XLAYER", "BSC", "BASE", "SOL"]) if (!Array.isArray(history[k])) history[k] = [];
  const alerts = readJson(alertsPath, { items: [] });
  const trackingPath = path.join(DATA, "tracking.json");
  const tracking = readJson(trackingPath, {});
  const forceAttr = process.env.FORCE_ATTRIBUTION === "1";

  console.log("[gas-watch] start " + nowShanghai() + " (Asia/Shanghai)");

  const readings = {};
  const errors = {};

  try {
    readings.BTC = await readBtc();
    console.log("BTC", readings.BTC.gas, readings.BTC.unit);
  } catch (e) {
    errors.BTC = String(e.message || e);
    console.error("BTC fail", e);
  }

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

  try {
    readings.SOL = await SOL.readSolana({ blocks: 4 });
    console.log("SOL priority fee p90", readings.SOL.gas, "lamports; tps", readings.SOL.metrics.nonVoteTps);
  } catch (e) {
    errors.SOL = String(e.message || e);
    console.error("SOL fail", e);
  }

  const newAlerts = [];

  if (readings.BTC) {
    const hist = history.BTC.map((h) => h.gas);
    const spike = detectSpike(readings.BTC.gas, hist, { minAbs: 3, ratio: 2.5, absDelta: 2, minSamples: 4 });
    let attribution = null;
    if (spike.anomaly || forceAttr || tracking.BTC) {
      attribution = await attributeBtc(readings.BTC);
      if (spike.anomaly || tracking.BTC) await gradedFromBtc({ chainReading: readings.BTC, spike, attribution, tracking, newAlerts });
      if (!spike.anomaly && tracking.BTC && Date.now() - (tracking.BTC.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.BTC;
    }
    history.BTC.push({ t: isoNow(), gas: readings.BTC.gas, metrics: readings.BTC.metrics });
    readings.BTC.spike = spike;
    readings.BTC.attribution = attribution;
  }

  if (readings.ETH) {
    const hist = history.ETH.map((h) => h.gas);
    const spike = detectSpike(readings.ETH.gas, hist, { minAbs: 0.02, ratio: 1.6, absDelta: 0.02, minSamples: 4 });
    if (readings.ETH.metrics.utilization != null && readings.ETH.metrics.utilization >= 0.85) {
      const utilHist = history.ETH.map((h) => h.metrics?.utilization).filter((x) => x != null);
      if (utilHist.length >= 4 && readings.ETH.metrics.utilization > median(utilHist) + 0.10) {
        spike.anomaly = true;
        spike.reason = (spike.reason && spike.reason !== "未触发阈值" ? spike.reason + "；" : "") + "区块利用率飙高";
      }
    }
    let attribution = null;
    if (spike.anomaly || forceAttr || tracking.ETH) {
      attribution = await attributeEvm(ETH_RPCS, readings.ETH.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS || 6), 1, process.env.REPLAY_ETH_BLOCK ? Number(process.env.REPLAY_ETH_BLOCK) : null);
      if (spike.anomaly || tracking.ETH) await gradedFromEvmAttribution({ chainReading: readings.ETH, spike, attribution, tracking, chainId: 1, newAlerts });
      if (!spike.anomaly && tracking.ETH && Date.now() - (tracking.ETH.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.ETH;
    }
    history.ETH.push({ t: isoNow(), gas: readings.ETH.gas, metrics: readings.ETH.metrics });
    readings.ETH.spike = spike;
    readings.ETH.attribution = attribution;
  }

  if (readings.XLAYER) {
    const util = readings.XLAYER.metrics.utilization ?? 0;
    const histUtil = history.XLAYER.map((h) => h.metrics?.utilization).filter((x) => x != null);
    const histGas = history.XLAYER.map((h) => h.gas);
    const gasSpike = detectSpike(readings.XLAYER.gas, histGas, { minAbs: 0.025, ratio: 2.0, absDelta: 0.012, minSamples: 4 });
    let utilAnomaly = false;
    let utilReason = "";
    if (histUtil.length >= 4) {
      const medU = median(histUtil);
      if (util >= 0.20 && util >= medU * 1.8) {
        utilAnomaly = true;
        utilReason = "区块利用率异动（基线 " + fmtNum(medU) + " → 当前 " + fmtNum(util) + "）";
      } else if (util >= 0.4) {
        utilAnomaly = true;
        utilReason = "区块利用率偏高 " + fmtNum(util) + "（X Layer 平时通常很低）";
      }
    }
    const spike = {
      anomaly: gasSpike.anomaly || utilAnomaly,
      reason: [gasSpike.anomaly ? gasSpike.reason : null, utilAnomaly ? utilReason : null].filter(Boolean).join("；") || gasSpike.reason,
      baseline: gasSpike.baseline,
      baselineUtil: histUtil.length ? median(histUtil) : null,
    };
    let attribution = null;
    if (spike.anomaly || forceAttr || tracking.XLAYER) {
      attribution = await attributeEvm(XLAYER_RPCS, readings.XLAYER.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_XLAYER || 30), 196, process.env.REPLAY_XLAYER_BLOCK ? Number(process.env.REPLAY_XLAYER_BLOCK) : null);
      if (spike.anomaly || tracking.XLAYER) await gradedFromEvmAttribution({ chainReading: readings.XLAYER, spike, attribution, tracking, chainId: 196, newAlerts });
      if (!spike.anomaly && tracking.XLAYER && Date.now() - (tracking.XLAYER.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.XLAYER;
    }
    history.XLAYER.push({ t: isoNow(), gas: readings.XLAYER.gas, metrics: readings.XLAYER.metrics });
    readings.XLAYER.spike = spike;
    readings.XLAYER.attribution = attribution;
  }


  if (readings.BASE) {
    const hist = history.BASE.map((h) => h.gas);
    const spike = detectSpike(readings.BASE.gas, hist, { minAbs: 0.008, ratio: 1.8, absDelta: 0.008, minSamples: 4 });
    if (readings.BASE.metrics.utilization != null && readings.BASE.metrics.utilization >= 0.65) {
      const utilHist = history.BASE.map((h) => h.metrics?.utilization).filter((x) => x != null);
      if (utilHist.length >= 4 && readings.BASE.metrics.utilization > median(utilHist) + 0.15) {
        spike.anomaly = true;
        spike.reason = (spike.reason && spike.reason !== "未触发阈值" ? spike.reason + "；" : "") + "区块利用率飙高";
      }
    }
    let attribution = null;
    if (spike.anomaly || forceAttr || tracking.BASE) {
      attribution = await attributeEvm(BASE_RPCS, readings.BASE.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_BASE || 15), 8453, process.env.REPLAY_BASE_BLOCK ? Number(process.env.REPLAY_BASE_BLOCK) : null);
      if (spike.anomaly || tracking.BASE) await gradedFromEvmAttribution({ chainReading: readings.BASE, spike, attribution, tracking, chainId: 8453, newAlerts });
      if (!spike.anomaly && tracking.BASE && Date.now() - (tracking.BASE.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.BASE;
    }
    history.BASE.push({ t: isoNow(), gas: readings.BASE.gas, metrics: readings.BASE.metrics });
    readings.BASE.spike = spike;
    readings.BASE.attribution = attribution;
  }

  if (readings.BSC) {
    // BSC baseFee is 0 and gasPrice usually sits near 0.05 gwei; utilization is the main congestion signal.
    const hist = history.BSC.map((h) => h.gas);
    const spike = detectSpike(readings.BSC.gas, hist, { minAbs: 0.07, ratio: 1.5, absDelta: 0.02, minSamples: 4 });
    const util = readings.BSC.metrics.utilization;
    if (util != null) {
      const utilHist = history.BSC.map((h) => h.metrics?.utilization).filter((x) => x != null);
      let ur = null;
      if (utilHist.length >= 4 && util >= 0.45 && util >= median(utilHist) * 1.8) ur = "区块利用率异动（基线 " + median(utilHist).toFixed(3) + " → 当前 " + util.toFixed(3) + "）";
      else if (util >= 0.65) ur = "区块利用率偏高 " + util.toFixed(3);
      if (ur) {
        spike.anomaly = true;
        spike.reason = (spike.reason && spike.reason !== "未触发阈值" && !spike.reason.includes("样本不足") ? spike.reason + "；" : "") + ur;
      }
    }
    let attribution = null;
    if (spike.anomaly || forceAttr || tracking.BSC) {
      attribution = await attributeEvm(BSC_RPCS, readings.BSC.explorerAddr, Number(process.env.ATTRIBUTION_BLOCKS_BSC || 100), 56, process.env.REPLAY_BSC_BLOCK ? Number(process.env.REPLAY_BSC_BLOCK) : null);
      if (spike.anomaly || tracking.BSC) await gradedFromEvmAttribution({ chainReading: readings.BSC, spike, attribution, tracking, chainId: 56, newAlerts });
      if (!spike.anomaly && tracking.BSC && Date.now() - (tracking.BSC.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.BSC;
    }
    history.BSC.push({ t: isoNow(), gas: readings.BSC.gas, metrics: readings.BSC.metrics });
    readings.BSC.spike = spike;
    readings.BSC.attribution = attribution;
  }

  if (readings.SOL) {
    const hist = history.SOL.map((h) => h.gas).filter((x) => x != null);
    const spike = detectSpike(readings.SOL.gas ?? 0, hist, { minAbs: 8000, ratio: 2.0, absDelta: 8000, minSamples: 4 });
    let attribution = null;
    if (spike.anomaly || forceAttr || tracking.SOL) {
      attribution = SOL.attributeSolana(readings.SOL);
      if (spike.anomaly || tracking.SOL) await gradedFromSol({ chainReading: readings.SOL, spike, attribution, tracking, newAlerts });
      if (!spike.anomaly && tracking.SOL && Date.now() - (tracking.SOL.lastAnomalyAt || 0) > GR.TRACK_GRACE_MS) delete tracking.SOL;
    }
    history.SOL.push({ t: isoNow(), gas: readings.SOL.gas, metrics: readings.SOL.metrics });
    readings.SOL.spike = spike;
    readings.SOL.attribution = attribution;
    delete readings.SOL.programs;
    if (attribution) readings.SOL.attribution = attribution;
  }

  for (const k of Object.keys(history)) {
    history[k] = history[k].slice(-HISTORY_MAX);
  }
  if (newAlerts.length) {
    alerts.items = [...newAlerts, ...alerts.items].slice(0, ALERTS_MAX);
  }
  alerts.items = alerts.items.map((a) => a.graded ? a : { ...a, graded: false, title: a.title || "gas异常(旧)" });
  writeJson(trackingPath, tracking);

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
      "NFT / 其他 / BTC：15 分钟窗口唯一参与地址 ≥8 且 ≥前窗×2 → 第1次；之后 ≥第1次时×2 → 第2次。",
      "代币：相对异动起点涨≥30% → 第1次；相对第1次报警价再涨≥50% → 第2次；无可靠 DexScreener 价格则标价格未知且不报价格警。",
      "EVM 分类用 ERC165 / decimals；代理尽量看 EIP-1967 implementation。Solana 分不清就归其他。BTC 按铭文/符文聚类。",
      "mint 网站只在链上元数据明确写出时展示，否则写未找到，不编造。",
      "页面打开时每 30 秒检查（浏览器）；Actions 约每 5 分钟作慢速记录。提示音只在分级报警时播报。",
      "X Layer 的 eth_gasPrice 常钉在约 0.02 gwei；异动更多看区块利用率。",
      "BSC baseFee 为 0，gasPrice 常约 0.05 gwei；异动主要看利用率。",
      "Solana 用优先费 p90；Actions 路径对唯一签名者收集有限，完整参与地址逻辑以页面实时检测为准。",
      "BTC Actions 路径对唯一地址收集不完整；铭文 tick 能读到时写项目名，否则不编。",
    ],
    chains: readings,
    errors,
    alertCount: alerts.items.length,
    lastAlerts: alerts.items.slice(0, 5),
  };

  writeJson(historyPath, history);
  writeJson(statusPath, status);
  writeJson(alertsPath, alerts);
  console.log("[gas-watch] done. newAlerts=" + newAlerts.length + " errors=" + JSON.stringify(errors));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
