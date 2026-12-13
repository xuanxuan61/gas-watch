#!/usr/bin/env node
/**
 * gas-watch monitor — no AI / no paid keys
 * Chains: BTC (mempool.space), ETH mainnet (public RPC), OKB/X Layer (chainId 196)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA = path.join(ROOT, "data");

const ETH_RPCS = [
  "https://eth.drpc.org",
  "https://ethereum-rpc.publicnode.com",
  "https://rpc.mevblocker.io",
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

const HISTORY_MAX = 96;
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

async function attributeEvm(rpcs, explorerAddr, blocksToScan = 3) {
  const latest = await rpcCall(rpcs, "eth_blockNumber", []);
  const latestNum = hexToInt(latest.result);
  const gasByTo = new Map();
  const txCountByTo = new Map();
  const selectorByTo = new Map();
  const sampleTxByTo = new Map();

  for (let i = 0; i < blocksToScan; i++) {
    const num = "0x" + (latestNum - i).toString(16);
    let block, receipts;
    try {
      const b = await rpcCall(rpcs, "eth_getBlockByNumber", [num, true]);
      block = b.result;
      const r = await rpcCall(rpcs, "eth_getBlockReceipts", [num]);
      receipts = r.result;
    } catch {
      continue;
    }
    if (!block || !receipts) continue;
    const txByHash = new Map(block.transactions.map((t) => [t.hash, t]));
    for (const rc of receipts) {
      const to = rc.to ? rc.to.toLowerCase() : "CREATE";
      const used = hexToInt(rc.gasUsed);
      gasByTo.set(to, (gasByTo.get(to) || 0) + used);
      txCountByTo.set(to, (txCountByTo.get(to) || 0) + 1);
      const tx = txByHash.get(rc.transactionHash);
      if (tx && tx.input && tx.input.length >= 10) {
        const sel = tx.input.slice(0, 10).toLowerCase();
        if (!selectorByTo.has(to)) selectorByTo.set(to, new Map());
        const m = selectorByTo.get(to);
        m.set(sel, (m.get(sel) || 0) + 1);
        if (!sampleTxByTo.has(to)) sampleTxByTo.set(to, tx.hash);
      }
    }
  }

  const ranked = [...gasByTo.entries()]
    .map(([to, gasUsed]) => {
      const sels = [...(selectorByTo.get(to) || new Map()).entries()].sort((a, b) => b[1] - a[1]);
      const topSel = sels[0]?.[0];
      let method = topSel ? MINT_SELECTORS[topSel] || ("selector " + topSel) : "未知方法";
      if (to === "CREATE") method = "合约创建 (CREATE)";
      const known = topSel ? MINT_SELECTORS[topSel] : "";
      const mintLike = !!(known && /mint|claim/i.test(known));
      return {
        address: to,
        gasUsed,
        txCount: txCountByTo.get(to) || 0,
        topSelector: topSel || null,
        method,
        mintLike,
        sampleTx: sampleTxByTo.get(to) || null,
        explorer: to === "CREATE" ? null : explorerAddr.replace("{addr}", to),
      };
    })
    .sort((a, b) => b.gasUsed - a.gasUsed)
    .slice(0, 8);

  const top = ranked[0] || null;
  return {
    scannedBlocks: blocksToScan,
    topContracts: ranked,
    top,
    projectName: null,
    supplyHint: null,
    mintSite: null,
    mintSiteNote: "未找到 mint 网站（免费公开接口无法可靠解析项目官网/铸造页，禁止编造）",
    summary: top
      ? ("近 " + blocksToScan + " 个区块中，合约 " + shortAddr(top.address) + " 消耗 gas 最多（约 " + top.gasUsed.toLocaleString() + " gas，" + top.txCount + " 笔），方法像 " + top.method)
      : "未能从近期区块归因到具体合约",
  };
}

async function attributeBtc(reading) {
  return {
    projectName: null,
    supplyHint: null,
    mintSite: null,
    mintSiteNote: "BTC 手续费异动通常是全网 mempool 拥塞，无法像 EVM 那样归因到单一 mint 网站",
    summary:
      "当前最快 " +
      reading.gas +
      " sat/vB；下一区块约 " +
      (reading.metrics.nextBlockTxCount ?? "?") +
      " 笔，中位费约 " +
      (reading.metrics.nextBlockMedianFee != null ? Number(reading.metrics.nextBlockMedianFee).toFixed(2) : "?") +
      " sat/vB。Bitcoin 无智能合约 mint 归因。",
    topContracts: [],
    top: null,
    scannedBlocks: 0,
  };
}

function buildAlert({ chainReading, spike, attribution, force = false }) {
  const top = attribution.top;
  return {
    id: chainReading.chain + "-" + Date.now(),
    title: "gas异常",
    chain: chainReading.chain,
    chainLabel: chainReading.chainLabel,
    timeShanghai: nowShanghai(),
    timeUtc: isoNow(),
    gas: chainReading.gas,
    unit: chainReading.unit,
    baseline: spike.baseline,
    spikeReason: spike.reason,
    project: attribution.projectName || (top ? "未知合约 " + shortAddr(top.address) : "未识别到具体项目"),
    mintSite: attribution.mintSite || "未找到 mint 网站",
    oneLiner: attribution.summary,
    supply: attribution.supplyHint || "总量未知",
    explorer: top?.explorer || chainReading.explorer,
    contract: top?.address || null,
    method: top?.method || null,
    mintLike: top?.mintLike || false,
    forced: force,
    rawAttribution: {
      scannedBlocks: attribution.scannedBlocks,
      topContracts: (attribution.topContracts || []).slice(0, 5),
      mintSiteNote: attribution.mintSiteNote,
    },
  };
}

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const historyPath = path.join(DATA, "history.json");
  const statusPath = path.join(DATA, "status.json");
  const alertsPath = path.join(DATA, "alerts.json");

  const history = readJson(historyPath, { BTC: [], ETH: [], XLAYER: [] });
  const alerts = readJson(alertsPath, { items: [] });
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

  const newAlerts = [];

  if (readings.BTC) {
    const hist = history.BTC.map((h) => h.gas);
    const spike = detectSpike(readings.BTC.gas, hist, { minAbs: 5, ratio: 2.5, absDelta: 8, minSamples: 4 });
    let attribution = null;
    if (spike.anomaly || forceAttr) {
      attribution = await attributeBtc(readings.BTC);
      newAlerts.push(buildAlert({ chainReading: readings.BTC, spike, attribution, force: forceAttr && !spike.anomaly }));
    }
    history.BTC.push({ t: isoNow(), gas: readings.BTC.gas, metrics: readings.BTC.metrics });
    readings.BTC.spike = spike;
    readings.BTC.attribution = attribution;
  }

  if (readings.ETH) {
    const hist = history.ETH.map((h) => h.gas);
    const spike = detectSpike(readings.ETH.gas, hist, { minAbs: 0.03, ratio: 2.0, absDelta: 0.05, minSamples: 4 });
    if (readings.ETH.metrics.utilization != null && readings.ETH.metrics.utilization >= 0.92) {
      const utilHist = history.ETH.map((h) => h.metrics?.utilization).filter((x) => x != null);
      if (utilHist.length >= 4 && readings.ETH.metrics.utilization > median(utilHist) + 0.15) {
        spike.anomaly = true;
        spike.reason = (spike.reason && spike.reason !== "未触发阈值" ? spike.reason + "；" : "") + "区块利用率飙高";
      }
    }
    let attribution = null;
    if (spike.anomaly || forceAttr) {
      attribution = await attributeEvm(ETH_RPCS, readings.ETH.explorerAddr, 4);
      newAlerts.push(buildAlert({ chainReading: readings.ETH, spike, attribution, force: forceAttr && !spike.anomaly }));
    }
    history.ETH.push({ t: isoNow(), gas: readings.ETH.gas, metrics: readings.ETH.metrics });
    readings.ETH.spike = spike;
    readings.ETH.attribution = attribution;
  }

  if (readings.XLAYER) {
    const util = readings.XLAYER.metrics.utilization ?? 0;
    const histUtil = history.XLAYER.map((h) => h.metrics?.utilization).filter((x) => x != null);
    const histGas = history.XLAYER.map((h) => h.gas);
    const gasSpike = detectSpike(readings.XLAYER.gas, histGas, { minAbs: 0.05, ratio: 3, absDelta: 0.05, minSamples: 4 });
    let utilAnomaly = false;
    let utilReason = "";
    if (histUtil.length >= 4) {
      const medU = median(histUtil);
      if (util >= 0.35 && util >= medU * 2.5) {
        utilAnomaly = true;
        utilReason = "区块利用率异动（基线 " + fmtNum(medU) + " → 当前 " + fmtNum(util) + "）";
      } else if (util >= 0.6) {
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
    if (spike.anomaly || forceAttr) {
      attribution = await attributeEvm(XLAYER_RPCS, readings.XLAYER.explorerAddr, 5);
      newAlerts.push(buildAlert({ chainReading: readings.XLAYER, spike, attribution, force: forceAttr && !spike.anomaly }));
    }
    history.XLAYER.push({ t: isoNow(), gas: readings.XLAYER.gas, metrics: readings.XLAYER.metrics });
    readings.XLAYER.spike = spike;
    readings.XLAYER.attribution = attribution;
  }

  for (const k of Object.keys(history)) {
    history[k] = history[k].slice(-HISTORY_MAX);
  }
  if (newAlerts.length) {
    alerts.items = [...newAlerts, ...alerts.items].slice(0, ALERTS_MAX);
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
      "不消耗 Grok/AI token；全部用公开 RPC / mempool.space。",
      "mint 网站与项目名/总量：免费接口无法可靠解析时一律写「未找到/未知」，绝不编造。",
      "BTC 无法像 EVM 那样归因到单一 mint 合约。",
      "X Layer 的 eth_gasPrice 经常长期钉在约 0.02 gwei；异动更多看区块利用率。",
      "归因基于异动时段附近若干区块的 gasUsed 聚合，是启发式，可能把基础设施合约（DEX 路由、MEV、跨链桥）排到前面。",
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
