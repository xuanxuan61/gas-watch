// gas-watch browser live monitor — graded alerts (NFT / 代币 / 其他 / BTC)
// Polls public CORS-enabled APIs every 30s while the page is open. No AI, no paid keys.
// Gas/fee spike only starts tracking; user-facing alerts fire only when graded rules hit.
(function () {
  var INTERVAL_MS = 30000;
  var LIVE_MAX = 240;
  var WINDOW_MS = 15 * 60 * 1000;
  var TRACK_GRACE_MS = 20 * 60 * 1000; // keep tracking a while after gas cools
  var CHAINS = {
    BTC: { label: 'Bitcoin 主网', voice: 'BTC异动', unit: 'sat/vB' },
    ETH: { label: 'Ethereum 主网', voice: 'ETH异动', unit: 'gwei', rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://rpc.mevblocker.io'], explorer: 'https://etherscan.io/address/', chainId: 1, scan: 6 },
    XLAYER: { label: 'OKB 主网（X Layer）', voice: 'OKB异动', unit: 'gwei', rpcs: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'], explorer: 'https://www.okx.com/web3/explorer/xlayer/address/', chainId: 196, scan: 30 },
    BASE: { label: 'Base 主网', voice: 'Base异动', unit: 'gwei', rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'], explorer: 'https://basescan.org/address/', chainId: 8453, scan: 15 },
    SOL: { label: 'Solana 主网', voice: 'Solana异动', unit: 'lamports 优先费(p90)', rpcs: ['https://solana-rpc.publicnode.com'] },
    BSC: { label: 'BSC 主网（BNB Smart Chain）', voice: 'BSC异动', unit: 'gwei', rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org', 'https://bsc.drpc.org'], explorer: 'https://bscscan.com/address/', chainId: 56, scan: 100 }
  };
  var ORDER = ['BTC', 'ETH', 'XLAYER', 'BSC', 'BASE', 'SOL'];
  var DISPLAY = ['BTC', 'ETH', 'BSC', 'XLAYER', 'BASE', 'SOL'];
  var SHORT = { BTC: 'BTC', ETH: 'ETH', BSC: 'BNB', XLAYER: 'OKB', BASE: 'BASE', SOL: 'SOL' };
  var COLOR = { BTC: '#f7931a', ETH: '#627eea', BSC: '#e0a800', XLAYER: '#2b2b2b', BASE: '#0052ff', SOL: '#9945ff' };
  var KIND_LABEL = { NFT: 'NFT', TOKEN: '代币', OTHER: '其他', BTC: 'BTC' };

  var live = {};
  var samples = {};
  var trackers = {};   // chain -> watch session
  var liveAlerts = [];
  var serverStatus = null;
  var serverAlerts = [];
  var soundOn = false;
  var lastCheck = null;
  var checkErrors = {};
  var checks = 0;
  var identifyCache = {};

  try { samples = JSON.parse(localStorage.getItem('gaswatch.samples') || '{}') || {}; } catch (e) { samples = {}; }
  try { trackers = JSON.parse(localStorage.getItem('gaswatch.trackers') || '{}') || {}; } catch (e) { trackers = {}; }
  try { liveAlerts = JSON.parse(localStorage.getItem('gaswatch.liveAlerts') || '[]') || []; } catch (e) { liveAlerts = []; }
  ORDER.forEach(function (k) { if (!Array.isArray(samples[k])) samples[k] = []; });

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function median(a) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }); var m = Math.floor(b.length / 2); return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  function fmt(n, d) { if (n == null || isNaN(n)) return '—'; return Number(n).toFixed(d); }
  function nowSh() { return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()); }
  function fmtNum(n) { if (n == null || isNaN(n)) return '—'; if (n >= 100) return n.toFixed(0); if (n >= 10) return n.toFixed(1); if (n >= 1) return n.toFixed(2); return n.toFixed(4); }
  function shortA(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : ''; }
  function saveState() {
    try { localStorage.setItem('gaswatch.samples', JSON.stringify(samples)); } catch (e) {}
    try { localStorage.setItem('gaswatch.trackers', JSON.stringify(trackers)); } catch (e) {}
    try { localStorage.setItem('gaswatch.liveAlerts', JSON.stringify(liveAlerts.slice(0, 40))); } catch (e) {}
  }

  async function rpc(urls, method, params) {
    var last;
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetch(urls[i], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }) });
        if (!r.ok) throw new Error(urls[i] + ' HTTP ' + r.status);
        var j = await r.json();
        if (j.error) throw new Error(JSON.stringify(j.error));
        return j.result;
      } catch (e) { last = e; }
    }
    throw last || new Error('rpc failed');
  }
  function hx(h) { return parseInt(h || '0x0', 16); }

  // ---------- readers ----------
  async function readBTC() {
    var r = await fetch('https://mempool.space/api/v1/fees/recommended', { cache: 'no-store' });
    if (!r.ok) throw new Error('mempool.space HTTP ' + r.status);
    var f = await r.json();
    return { gas: Number(f.fastestFee), halfHourFee: Number(f.halfHourFee) };
  }
  async function readEVM(k) {
    var c = CHAINS[k];
    var gp = await rpc(c.rpcs, 'eth_gasPrice', []);
    var b = await rpc(c.rpcs, 'eth_getBlockByNumber', ['latest', false]);
    return { gas: hx(gp) / 1e9, baseFee: b.baseFeePerGas ? hx(b.baseFeePerGas) / 1e9 : null, util: hx(b.gasUsed) / hx(b.gasLimit), block: hx(b.number), txCount: b.transactions.length };
  }
  function pct(a, p) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.min(b.length - 1, Math.floor(p / 100 * b.length))]; }
  var SOL_INFRA = { '11111111111111111111111111111111': 1, 'ComputeBudget111111111111111111111111111111': 1, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA': 1, 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb': 1, 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL': 1, 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr': 1, 'Vote111111111111111111111111111111111111111': 1 };
  var SOL_KNOWN = { '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'pump.fun', 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': 'PumpSwap', 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4': 'Jupiter v6', '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4', 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': 'Orca Whirlpool' };
  async function readSOL() {
    var slot = await rpc(CHAINS.SOL.rpcs, 'getSlot', [{ commitment: 'confirmed' }]);
    var prios = [], prog = {}, got = 0, s = slot - 3, tries = 0;
    while (got < 2 && tries < 8) {
      tries++;
      var b = null;
      try { b = await rpc(CHAINS.SOL.rpcs, 'getBlock', [s, { encoding: 'json', transactionDetails: 'full', rewards: false, maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]); } catch (e) { b = null; }
      s--;
      if (!b || !b.transactions) continue;
      got++;
      b.transactions.forEach(function (tx) {
        var meta = tx.meta || {}, msg = tx.transaction.message || {};
        var nsig = msg.header ? msg.header.numRequiredSignatures : 1;
        var prio = Math.max(0, (meta.fee || 0) - 5000 * nsig);
        prios.push(prio);
        if (meta.err) return;
        var keys = msg.accountKeys || [], set = {};
        (msg.instructions || []).forEach(function (ix) { var kk = keys[ix.programIdIndex]; if (kk) set[typeof kk === 'string' ? kk : kk.pubkey] = 1; });
        Object.keys(set).forEach(function (p) { var st = prog[p] || { program: p, txCount: 0, prio: 0, signers: {} }; st.txCount++; st.prio += prio; prog[p] = st;
          // first account key is usually fee payer / signer
          if (keys[0]) { var sk = typeof keys[0] === 'string' ? keys[0] : keys[0].pubkey; if (sk) st.signers[sk] = 1; }
        });
      });
    }
    if (!got) throw new Error('Solana 区块读取失败');
    return { gas: pct(prios, 90), median: pct(prios, 50), programs: Object.keys(prog).map(function (p) { return prog[p]; }).sort(function (a, b) { return b.prio - a.prio; }) };
  }

  // ---------- spike = watch trigger only ----------
  function detectSpike(cur, hist, o) {
    if (hist.length < 4) return { anomaly: false, reason: '样本不足，仅记录基线', baseline: median(hist) };
    var base = median(hist), reasons = [];
    if (cur >= o.minAbs && cur >= base * o.ratio && cur > base + (o.absDelta || 0)) reasons.push('相对中位数×' + o.ratio + '（基线 ' + fmtNum(base) + ' → 当前 ' + fmtNum(cur) + '）');
    var last = hist[hist.length - 1];
    if (last != null && cur >= o.minAbs && cur >= last * 1.8 && cur > last + (o.absDelta || 0) / 2) reasons.push('较上次跳涨（' + fmtNum(last) + ' → ' + fmtNum(cur) + '）');
    return { anomaly: reasons.length > 0, reason: reasons.join('；') || '未触发阈值', baseline: base };
  }
  function judge(k, r, prev) {
    var gases = prev.map(function (x) { return x.gas; }).filter(function (x) { return x != null; });
    var utils = prev.map(function (x) { return x.util; }).filter(function (x) { return x != null; });
    if (k === 'BTC') return detectSpike(r.gas, gases, { minAbs: 5, ratio: 2.5, absDelta: 8 });
    if (k === 'ETH') {
      var s = detectSpike(r.gas, gases, { minAbs: 0.03, ratio: 2.0, absDelta: 0.05 });
      if (r.util >= 0.92 && utils.length >= 4 && r.util > median(utils) + 0.15) { s.anomaly = true; s.reason = (s.reason !== '未触发阈值' && s.reason.indexOf('样本不足') < 0 ? s.reason + '；' : '') + '区块利用率飙高'; }
      return s;
    }
    if (k === 'BASE') {
      var s2 = detectSpike(r.gas, gases, { minAbs: 0.01, ratio: 2.5, absDelta: 0.02 });
      if (r.util >= 0.8 && utils.length >= 4 && r.util > median(utils) + 0.25) { s2.anomaly = true; s2.reason = (s2.reason !== '未触发阈值' && s2.reason.indexOf('样本不足') < 0 ? s2.reason + '；' : '') + '区块利用率飙高'; }
      return s2;
    }
    if (k === 'XLAYER') {
      var g = detectSpike(r.gas, gases, { minAbs: 0.05, ratio: 3, absDelta: 0.05 });
      var ua = false, ur = '';
      if (utils.length >= 4) {
        var mu = median(utils);
        if (r.util >= 0.35 && r.util >= mu * 2.5) { ua = true; ur = '区块利用率异动（基线 ' + fmtNum(mu) + ' → 当前 ' + fmtNum(r.util) + '）'; }
        else if (r.util >= 0.6) { ua = true; ur = '区块利用率偏高 ' + fmtNum(r.util); }
      }
      return { anomaly: g.anomaly || ua, reason: [g.anomaly ? g.reason : null, ua ? ur : null].filter(Boolean).join('；') || g.reason, baseline: g.baseline };
    }
    if (k === 'BSC') {
      var gb = detectSpike(r.gas, gases, { minAbs: 0.2, ratio: 3, absDelta: 0.15 });
      var ub = false, urb = '';
      if (utils.length >= 4) {
        var mub = median(utils);
        if (r.util >= 0.6 && r.util >= mub * 2.5) { ub = true; urb = '区块利用率异动（基线 ' + fmtNum(mub) + ' → 当前 ' + fmtNum(r.util) + '）'; }
        else if (r.util >= 0.85) { ub = true; urb = '区块利用率偏高 ' + fmtNum(r.util); }
      }
      return { anomaly: gb.anomaly || ub, reason: [gb.anomaly ? gb.reason : null, ub ? urb : null].filter(Boolean).join('；') || gb.reason, baseline: gb.baseline };
    }
    if (k === 'SOL') return detectSpike(r.gas || 0, gases, { minAbs: 20000, ratio: 3, absDelta: 50000 });
  }

  // ---------- identify / classify ----------
  var TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  var TSINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
  var TBATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
  var ZERO = '0x' + new Array(65).join('0');
  var INFRA = {
    1: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 'WETH' },
    8453: { '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC (Base)', '0x4200000000000000000000000000000000000006': 'WETH (Base)' },
    196: {},
    56: { '0x55d398326f99059ff775485246999027b3197955': 'USDT (BSC)', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 'USDC (BSC)', '0xe9e7cea3dedca5984780bafc599bd69add087d56': 'BUSD', '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': 'WBNB', '0x10ed43c718714eb63d5aa57b78b54704e256024e': 'PancakeSwap V2 Router', '0x13f4ea83d0bd40e75c8222255bc855a974568dd4': 'PancakeSwap Smart Router', '0xca11bde05977b3631167028862be2a173976ca11': 'Multicall3' }
  };
  function hexToBytes(hex) { hex = (hex || '').replace(/^0x/, ''); var out = new Uint8Array(Math.floor(hex.length / 2)); for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16); return out; }
  function decodeString(hex) {
    if (!hex || hex === '0x') return null;
    var b = hexToBytes(hex), s = null, dv = new DataView(b.buffer);
    try {
      if (b.length === 32) s = new TextDecoder().decode(b).replace(/\0+$/, '');
      else if (b.length >= 64) {
        var off = Number(dv.getBigUint64(24));
        if (off + 32 > b.length) return null;
        var len = Number(dv.getBigUint64(off + 24));
        if (len > 20000 || off + 32 + len > b.length) return null;
        s = new TextDecoder().decode(b.slice(off + 32, off + 32 + len));
      }
    } catch (e) { return null; }
    if (!s) return null;
    s = s.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return s || null;
  }
  function decodeUint(hex) { if (!hex || hex.length < 66) return null; try { return BigInt(hex.slice(0, 66)); } catch (e) { return null; } }
  function decodeAddr(hex) { if (!hex || hex.length < 66) return null; var a = '0x' + hex.slice(26, 66).toLowerCase(); return /^0x0{40}$/.test(a) ? null : a; }
  async function call(rpcs, to, data) { try { return await rpc(rpcs, 'eth_call', [{ to: to, data: data }, 'latest']); } catch (e) { return null; } }
  async function supports(rpcs, addr, id) { var r = await call(rpcs, addr, '0x01ffc9a7' + id + new Array(57).join('0')); if (!r || r === '0x') return false; try { return BigInt(r.slice(0, 66)) !== 0n; } catch (e) { return false; } }
  function b64utf8(s) { var bin = atob(s); var bytes = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder().decode(bytes); }
  async function resolveMeta(uri) {
    if (!uri) return null;
    if (uri.indexOf('data:') === 0) {
      var i = uri.indexOf(','); if (i < 0) return null;
      try { var txt = /;base64/i.test(uri.slice(0, i)) ? b64utf8(uri.slice(i + 1)) : decodeURIComponent(uri.slice(i + 1)); try { return JSON.parse(txt); } catch (e) { return null; } } catch (e) { return null; }
    }
    var urls = [];
    if (uri.indexOf('ipfs://') === 0) { var p = uri.slice(7).replace(/^ipfs\//, ''); urls = ['https://gateway.pinata.cloud/ipfs/' + p, 'https://ipfs.io/ipfs/' + p]; }
    else if (/^https?:\/\//.test(uri)) urls = [uri];
    for (var j = 0; j < urls.length; j++) { try { var r = await fetch(urls[j]); if (r.ok) return await r.json(); } catch (e) {} }
    return null;
  }
  var BAD_HOST = /(^|\.)(ipfs\.io|w3\.org|github\.com|opensea\.io|etherscan\.io|arweave\.net|x\.com|twitter\.com|discord\.gg|t\.me)$/i;
  function siteOf(meta) {
    if (!meta || typeof meta !== 'object') return null;
    var keys = ['external_url', 'external_link', 'website', 'site', 'homepage', 'url'];
    for (var i = 0; i < keys.length; i++) {
      var v = meta[keys[i]];
      if (typeof v === 'string' && /^https?:\/\//i.test(v.trim())) { try { if (!BAD_HOST.test(new URL(v.trim()).hostname)) return v.trim(); } catch (e) {} }
    }
    return null;
  }
  async function identify(rpcs, addr) {
    var key = (rpcs[0] || '') + ':' + addr;
    if (identifyCache[key]) return identifyCache[key];
    var out = { address: addr, name: null, symbol: null, standard: null, kind: 'OTHER', totalSupply: null, website: null, description: null, priceToken: addr };
    var target = addr;
    var name = decodeString(await call(rpcs, addr, '0x06fdde03'));
    var sym = decodeString(await call(rpcs, addr, '0x95d89b41'));
    // proxy: implementation() EIP-1967 is hard without storage; try token() for minters
    if (!name && !sym) {
      var t = decodeAddr(await call(rpcs, addr, '0xfc0c546a'));
      if (t && t !== addr) {
        var n2 = decodeString(await call(rpcs, t, '0x06fdde03')); var s2 = decodeString(await call(rpcs, t, '0x95d89b41'));
        if (n2 || s2) { target = t; name = n2; sym = s2; out.priceToken = t; }
      }
    }
    // EIP-1967 implementation slot
    try {
      var implSlot = await rpc(rpcs, 'eth_getStorageAt', [addr, '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc', 'latest']);
      if (implSlot && !/^0x0+$/.test(implSlot)) {
        var impl = '0x' + implSlot.slice(-40).toLowerCase();
        if (impl !== addr) {
          var n3 = decodeString(await call(rpcs, impl, '0x06fdde03')); var s3 = decodeString(await call(rpcs, impl, '0x95d89b41'));
          if ((n3 || s3) && !name && !sym) { name = n3; sym = s3; }
          var is721i = await supports(rpcs, impl, '80ac58cd');
          var is1155i = await supports(rpcs, impl, 'd9b67a26');
          if (is721i || is1155i) target = impl;
        }
      }
    } catch (e) {}
    out.name = name; out.symbol = sym;
    var is721 = await supports(rpcs, target, '80ac58cd');
    var is1155 = await supports(rpcs, target, 'd9b67a26');
    var dec = decodeUint(await call(rpcs, target, '0x313ce567'));
    if (is721) { out.standard = 'ERC-721'; out.kind = 'NFT'; }
    else if (is1155) { out.standard = 'ERC-1155'; out.kind = 'NFT'; }
    else if (dec != null && dec <= 36n) { out.standard = 'ERC-20'; out.kind = 'TOKEN'; out.priceToken = target; }
    else { out.standard = null; out.kind = 'OTHER'; }
    var ts = decodeUint(await call(rpcs, target, '0x18160ddd'));
    if (ts != null && ts < 10n ** 40n) out.totalSupply = ts.toString();
    var uris = [];
    var cu = decodeString(await call(rpcs, target, '0xe8a3d485')); if (cu) uris.push(cu);
    if (out.kind !== 'TOKEN') {
      var tu = decodeString(await call(rpcs, target, '0xc87b56dd' + new Array(64).join('0') + '1')); if (tu) uris.push(tu);
      if (is1155) { var u0 = decodeString(await call(rpcs, target, '0x0e89341c' + new Array(65).join('0'))); if (u0) uris.push(u0.replace('{id}', '0')); }
    }
    for (var i = 0; i < uris.length; i++) {
      var m = await resolveMeta(uris[i]);
      if (!m) continue;
      if (!out.description && typeof m.description === 'string') out.description = m.description;
      var s = siteOf(m); if (s && !out.website) out.website = s;
    }
    identifyCache[key] = out;
    return out;
  }
  function supplyText(id) {
    if (!id || id.kind === 'TOKEN' || !id.totalSupply) return null;
    var v = BigInt(id.totalSupply);
    var t = '已铸造/当前供应 ' + v.toString();
    if (v >= 10000n && v % 10000n === 0n && v < 100000000n) t += '（' + (v / 10000n).toString() + 'W）';
    return t;
  }

  // DexScreener price (CORS-friendly public API). Returns USD or null.
  async function fetchTokenPriceUsd(chainId, tokenAddr) {
    if (!tokenAddr) return null;
    var chainMap = { 1: 'ethereum', 56: 'bsc', 8453: 'base', 196: 'xlayer' };
    try {
      var r = await fetch('https://api.dexscreener.com/latest/dex/tokens/' + tokenAddr, { cache: 'no-store' });
      if (!r.ok) return null;
      var j = await r.json();
      var pairs = j.pairs || [];
      if (!pairs.length) return null;
      var want = chainMap[chainId];
      var best = null, bestLiq = -1;
      for (var i = 0; i < pairs.length; i++) {
        var p = pairs[i];
        if (want && p.chainId && String(p.chainId).toLowerCase() !== want && p.chainId !== String(chainId)) continue;
        var liq = p.liquidity && p.liquidity.usd != null ? Number(p.liquidity.usd) : 0;
        var price = p.priceUsd != null ? Number(p.priceUsd) : NaN;
        if (!isFinite(price) || price <= 0) continue;
        if (liq >= bestLiq) { bestLiq = liq; best = price; }
      }
      // if chain filter emptied everything, fall back to highest liquidity any chain
      if (best == null) {
        for (var j2 = 0; j2 < pairs.length; j2++) {
          var p2 = pairs[j2];
          var liq2 = p2.liquidity && p2.liquidity.usd != null ? Number(p2.liquidity.usd) : 0;
          var price2 = p2.priceUsd != null ? Number(p2.priceUsd) : NaN;
          if (!isFinite(price2) || price2 <= 0) continue;
          if (liq2 >= bestLiq) { bestLiq = liq2; best = price2; }
        }
      }
      return best;
    } catch (e) { return null; }
  }

  // ---------- EVM scan: collect project activity + unique participants ----------
  async function scanEvmActivity(k) {
    var c = CHAINS[k];
    var latest = hx(await rpc(c.rpcs, 'eth_blockNumber', []));
    var coll = {}; // collection addr -> {minted, gas, n, participants:{}, callers:{}}
    var targets = {}; // to addr -> {gas, n, froms:{}}
    var tokenParts = {}; // token addr -> {froms:{}, gas, n}
    var scanned = 0, totalGas = 0;
    var now = Date.now();
    for (var i = 0; i < c.scan; i++) {
      var num = '0x' + (latest - i).toString(16);
      var block, rec;
      try { block = await rpc(c.rpcs, 'eth_getBlockByNumber', [num, true]); rec = await rpc(c.rpcs, 'eth_getBlockReceipts', [num]); } catch (e) { continue; }
      if (!block || !rec) continue;
      scanned++;
      var byHash = {}; block.transactions.forEach(function (t) { byHash[t.hash] = t; });
      rec.forEach(function (rc) {
        if (rc.status === '0x0') return;
        var to = rc.to ? rc.to.toLowerCase() : 'CREATE';
        var gas = hx(rc.gasUsed); totalGas += gas;
        var tx = byHash[rc.transactionHash];
        var from = (rc.from || (tx && tx.from) || '').toLowerCase();
        var ts = targets[to] || { address: to, gas: 0, n: 0, froms: {} };
        ts.gas += gas; ts.n++; if (from) ts.froms[from] = 1; targets[to] = ts;
        (rc.logs || []).forEach(function (lg) {
          var tp = lg.topics || [], a = (lg.address || '').toLowerCase();
          // NFT mint: Transfer from zero
          if (tp[0] === TRANSFER && tp.length === 4 && tp[1] === ZERO) {
            var st = coll[a] || { address: a, gas: 0, n: 0, minted: 0, participants: {}, callers: {} };
            st.gas += gas; st.n++; st.minted++;
            var toAddr = '0x' + tp[3].slice(26).toLowerCase();
            if (toAddr && !/^0x0{40}$/.test(toAddr)) st.participants[toAddr] = 1;
            if (from) st.participants[from] = 1;
            st.callers[to] = (st.callers[to] || 0) + 1;
            coll[a] = st;
          } else if ((tp[0] === TSINGLE || tp[0] === TBATCH) && tp.length >= 4 && tp[2] === ZERO) {
            var st2 = coll[a] || { address: a, gas: 0, n: 0, minted: 0, participants: {}, callers: {} };
            st2.gas += gas; st2.n++; st2.minted++;
            var to2 = '0x' + tp[3].slice(26).toLowerCase();
            if (to2 && !/^0x0{40}$/.test(to2)) st2.participants[to2] = 1;
            if (from) st2.participants[from] = 1;
            st2.callers[to] = (st2.callers[to] || 0) + 1;
            coll[a] = st2;
          } else if (tp[0] === TRANSFER && tp.length === 3) {
            // ERC20 Transfer — track participants (not counting contract-internal alone)
            var tp20 = tokenParts[a] || { address: a, gas: 0, n: 0, participants: {} };
            tp20.gas += gas; tp20.n++;
            var f20 = '0x' + tp[1].slice(26).toLowerCase();
            var t20 = '0x' + tp[2].slice(26).toLowerCase();
            if (f20 && !/^0x0{40}$/.test(f20)) tp20.participants[f20] = 1;
            if (t20 && !/^0x0{40}$/.test(t20)) tp20.participants[t20] = 1;
            if (from) tp20.participants[from] = 1;
            tokenParts[a] = tp20;
          }
        });
      });
    }
    return { scanned: scanned, totalGas: totalGas, coll: coll, targets: targets, tokenParts: tokenParts, latest: latest, at: now };
  }

  function uniqueCount(map) { return Object.keys(map || {}).length; }
  function mergeParticipants(into, fromMap, t) {
    into.events = into.events || [];
    Object.keys(fromMap || {}).forEach(function (addr) {
      into.events.push({ t: t, addr: addr });
    });
    // prune older than 2 windows
    var cut = t - 2 * WINDOW_MS - 60000;
    into.events = into.events.filter(function (e) { return e.t >= cut; });
  }
  function windowUniques(proj, now, offset) {
    // offset 0 = current 15m, 1 = previous 15m
    var start = now - (offset + 1) * WINDOW_MS;
    var end = now - offset * WINDOW_MS;
    var set = {};
    (proj.events || []).forEach(function (e) {
      if (e.t >= start && e.t < end) set[e.addr] = 1;
    });
    return Object.keys(set).length;
  }
  function currentWindowUniques(proj, now) { return windowUniques(proj, now, 0); }
  function prevWindowUniques(proj, now) { return windowUniques(proj, now, 1); }

  function ensureProject(tr, key, seed) {
    if (!tr.projects[key]) {
      tr.projects[key] = {
        key: key,
        address: seed.address || key,
        kind: seed.kind || 'OTHER',
        name: seed.name || null,
        symbol: seed.symbol || null,
        standard: seed.standard || null,
        mintSite: seed.mintSite || null,
        supply: seed.supply || null,
        explorer: seed.explorer || null,
        priceToken: seed.priceToken || seed.address || key,
        priceStart: null,
        priceNow: null,
        priceUnknown: true,
        events: [],
        firstAlert: null,
        secondAlert: null,
        summary: seed.summary || ''
      };
    } else {
      var p = tr.projects[key];
      if (seed.name && !p.name) p.name = seed.name;
      if (seed.mintSite && !p.mintSite) p.mintSite = seed.mintSite;
      if (seed.kind) p.kind = seed.kind;
      if (seed.supply && !p.supply) p.supply = seed.supply;
    }
    return tr.projects[key];
  }

  function evalParticipantAlerts(chain, proj, now) {
    var cur = currentWindowUniques(proj, now);
    var prev = prevWindowUniques(proj, now);
    var out = [];
    // First: >=8 unique in 15m AND at least 2x previous window (prev=0: treat as surge if cur>=8)
    if (!proj.firstAlert) {
      var doubled = prev === 0 ? cur >= 8 : cur >= prev * 2;
      if (cur >= 8 && doubled) {
        proj.firstAlert = { t: now, uniqueCount: cur, prevUnique: prev };
        out.push({ n: 1, reason: '15 分钟内唯一参与地址 ' + cur + ' 个' + (prev === 0 ? '（前一窗口几乎无人）' : '，约为前一窗口 ' + prev + ' 的 ' + (cur / Math.max(prev, 1)).toFixed(1) + ' 倍') + '，疑似 FOMO 加速' });
      }
    } else if (!proj.secondAlert) {
      if (cur >= proj.firstAlert.uniqueCount * 2) {
        proj.secondAlert = { t: now, uniqueCount: cur };
        out.push({ n: 2, reason: '15 分钟唯一参与地址 ' + cur + '，较第一次报警时的 ' + proj.firstAlert.uniqueCount + ' 再翻倍' });
      }
    }
    return out;
  }

  function evalTokenAlerts(proj, price) {
    var out = [];
    if (price == null || !(price > 0)) {
      proj.priceUnknown = true;
      proj.priceNow = null;
      return out;
    }
    proj.priceUnknown = false;
    proj.priceNow = price;
    if (proj.priceStart == null) {
      proj.priceStart = price;
      return out; // establish baseline this tick; don't alert on first sight
    }
    if (!proj.firstAlert) {
      if (price >= proj.priceStart * 1.30) {
        proj.firstAlert = { t: Date.now(), price: price, priceStart: proj.priceStart };
        var pct1 = ((price / proj.priceStart - 1) * 100).toFixed(1);
        out.push({ n: 1, reason: '相对异动开始价上涨 ' + pct1 + '%（起点 $' + fmtNum(proj.priceStart) + ' → 现价 $' + fmtNum(price) + '，阈值 ≥30%）' });
      }
    } else if (!proj.secondAlert && proj.firstAlert.price) {
      if (price >= proj.firstAlert.price * 1.50) {
        proj.secondAlert = { t: Date.now(), price: price };
        var pct2 = ((price / proj.firstAlert.price - 1) * 100).toFixed(1);
        out.push({ n: 2, reason: '相对第一次报警价再涨 ' + pct2 + '%（一报 $' + fmtNum(proj.firstAlert.price) + ' → 现价 $' + fmtNum(price) + '，阈值 ≥50%）' });
      }
    }
    return out;
  }

  function pushAlert(chain, proj, n, reason) {
    var title = (KIND_LABEL[proj.kind] || proj.kind) + ' · 第' + n + '次报警';
    var alert = {
      live: true,
      graded: true,
      chain: chain,
      chainLabel: CHAINS[chain].label,
      title: title,
      kind: proj.kind,
      alertN: n,
      gas: live[chain] ? live[chain].gas : null,
      unit: CHAINS[chain].unit,
      timeShanghai: nowSh(),
      spikeReason: (trackers[chain] && trackers[chain].spikeReason) || '',
      triggerReason: reason,
      project: proj.name || ('未知 ' + shortA(proj.address)),
      supply: proj.supply || (proj.kind === 'TOKEN' ? (proj.priceUnknown ? '价格未知' : ('现价 $' + fmtNum(proj.priceNow))) : '总量未知'),
      mintSite: proj.mintSite || '未找到 mint 网站',
      oneLiner: reason + '。项目：' + (proj.name || shortA(proj.address)) + '（' + (KIND_LABEL[proj.kind] || proj.kind) + '）。',
      explorer: proj.explorer,
      contract: proj.address,
      id: chain + '-' + (proj.key || proj.address) + '-a' + n + '-' + Date.now()
    };
    // avoid duplicate same n for same project
    var dup = liveAlerts.some(function (a) { return a.chain === chain && a.contract === proj.address && a.alertN === n && a.graded; });
    if (dup) return null;
    liveAlerts.unshift(alert);
    liveAlerts = liveAlerts.slice(0, 40);
    announce(chain);
    return alert;
  }

  async function updateEvmTracker(k) {
    var tr = trackers[k];
    if (!tr) return;
    var c = CHAINS[k];
    var infra = INFRA[c.chainId] || {};
    var scan = await scanEvmActivity(k);
    var now = scan.at;
    var candidates = [];

    // NFT mint collections
    Object.keys(scan.coll).forEach(function (a) {
      if (infra[a]) return;
      var st = scan.coll[a];
      candidates.push({ address: a, gas: st.gas, hintKind: 'NFT', participants: st.participants, minted: st.minted });
    });
    // heavy ERC20 transfer tokens
    Object.keys(scan.tokenParts).forEach(function (a) {
      if (infra[a]) return;
      var st = scan.tokenParts[a];
      if (st.n < 3) return;
      candidates.push({ address: a, gas: st.gas, hintKind: 'TOKEN', participants: st.participants });
    });
    // other top gas contracts
    Object.keys(scan.targets).forEach(function (a) {
      if (infra[a] || a === 'CREATE') return;
      var st = scan.targets[a];
      candidates.push({ address: a, gas: st.gas, hintKind: 'OTHER', participants: st.froms });
    });
    candidates.sort(function (a, b) { return b.gas - a.gas; });

    var seen = {};
    var top = [];
    for (var i = 0; i < candidates.length && top.length < 4; i++) {
      if (seen[candidates[i].address]) continue;
      seen[candidates[i].address] = 1;
      top.push(candidates[i]);
    }

    for (var j = 0; j < top.length; j++) {
      var cand = top[j];
      var id = await identify(c.rpcs, cand.address);
      if (infra[cand.address] || id.predict) continue;
      if (/positions?|liquidity|deposit|slipstream/i.test((id.name || '') + ' ' + (id.symbol || ''))) continue;
      var kind = id.kind || cand.hintKind || 'OTHER';
      // if we saw mint events, prefer NFT
      if (cand.minted && kind === 'OTHER') kind = 'NFT';
      if (cand.hintKind === 'TOKEN' && kind === 'OTHER') kind = 'TOKEN';
      var pn = id.name ? id.name + (id.symbol && id.symbol !== id.name ? '（' + id.symbol + '）' : '') : null;
      var proj = ensureProject(tr, cand.address, {
        address: cand.address,
        kind: kind,
        name: pn,
        symbol: id.symbol,
        standard: id.standard,
        mintSite: id.website || null,
        supply: supplyText(id),
        explorer: c.explorer + cand.address,
        priceToken: id.priceToken || cand.address
      });
      mergeParticipants(proj, cand.participants, now);

      if (kind === 'TOKEN') {
        var price = await fetchTokenPriceUsd(c.chainId, proj.priceToken);
        var tokenHits = evalTokenAlerts(proj, price);
        if (price == null) {
          proj.priceUnknown = true;
          // no price alert; still track participants as context only
        }
        for (var ti = 0; ti < tokenHits.length; ti++) pushAlert(k, proj, tokenHits[ti].n, tokenHits[ti].reason);
      } else {
        var hits = evalParticipantAlerts(k, proj, now);
        for (var hi = 0; hi < hits.length; hi++) pushAlert(k, proj, hits[hi].n, hits[hi].reason);
      }
    }
    tr.lastScanAt = now;
    tr.scannedBlocks = scan.scanned;
    tr.status = '监测中：已扫描近 ' + scan.scanned + ' 块，跟踪 ' + Object.keys(tr.projects).length + ' 个相关合约';
  }

  async function updateSolTracker(k, reading) {
    var tr = trackers[k];
    if (!tr) return;
    var now = Date.now();
    var ps = (reading.programs || []).filter(function (p) { return !SOL_INFRA[p.program]; }).slice(0, 3);
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      var known = SOL_KNOWN[p.program];
      // Solana: hard to classify reliably → OTHER unless known DEX/launchpad hint
      var kind = 'OTHER';
      if (known && /pump|raydium|orca|jupiter|meteora/i.test(known)) kind = 'TOKEN'; // trading venue / launchpad activity
      var proj = ensureProject(tr, p.program, {
        address: p.program,
        kind: kind,
        name: known ? known + '（程序）' : null,
        mintSite: null,
        explorer: 'https://solscan.io/account/' + p.program,
        summary: 'Solana 程序级归因；程序 ≠ 具体 mint 项目，分类可能不准'
      });
      mergeParticipants(proj, p.signers || {}, now);
      if (kind === 'TOKEN') {
        // program id is not a mint — cannot get a meaningful token price from program ID
        proj.priceUnknown = true;
        // do not fire token price alerts without a mint address
      } else {
        var hits = evalParticipantAlerts(k, proj, now);
        for (var hi = 0; hi < hits.length; hi++) pushAlert(k, proj, hits[hi].n, hits[hi].reason);
      }
    }
    tr.lastScanAt = now;
    tr.status = '监测中：Solana 程序级跟踪 ' + Object.keys(tr.projects).length + ' 个（分类可信度有限）';
  }

  // BTC: cluster inscriptions / runes; unique addresses from vins
  function parseInscriptionBody(witnessHex) {
    try {
      var hex = witnessHex;
      var marker = '0063036f7264';
      var idx = hex.indexOf(marker);
      if (idx < 0) return null;
      // very light parse: look for JSON-ish ascii in remaining hex
      var rest = hex.slice(idx + marker.length);
      var bytes = [];
      for (var i = 0; i + 1 < Math.min(rest.length, 800); i += 2) bytes.push(parseInt(rest.substr(i, 2), 16));
      var txt = '';
      for (var j = 0; j < bytes.length; j++) {
        var c = bytes[j];
        if (c >= 32 && c < 127) txt += String.fromCharCode(c);
        else if (c === 0) txt += ' ';
      }
      var m = /\{[^{}]*"p"\s*:\s*"brc-20"[^{}]*\}/i.exec(txt);
      if (m) {
        try {
          var j = JSON.parse(m[0]);
          if (j.tick) return { kind: 'BRC-20', name: String(j.tick), op: j.op };
        } catch (e) {}
      }
      var m2 = /(\d+)\.bitmap/i.exec(txt);
      if (m2) return { kind: 'Bitmap', name: 'Bitmap' };
      return { kind: 'inscription', name: null };
    } catch (e) { return null; }
  }

  async function updateBtcTracker() {
    var tr = trackers.BTC;
    if (!tr) return;
    var now = Date.now();
    try {
      var tip = await (await fetch('https://mempool.space/api/blocks/tip/height', { cache: 'no-store' })).json();
      var height = typeof tip === 'number' ? tip : Number(tip);
      var clusters = {}; // key -> {participants, n, fees, label, kind}
      // scan last 1 block fully (25-tx pages) — keep light for browser
      var blockHash = await (await fetch('https://mempool.space/api/block-height/' + height, { cache: 'no-store' })).text();
      for (var start = 0; start < 150; start += 25) {
        var arr;
        try { arr = await (await fetch('https://mempool.space/api/block/' + blockHash + '/txs/' + start, { cache: 'no-store' })).json(); }
        catch (e) { break; }
        if (!arr || !arr.length) break;
        arr.forEach(function (tx) {
          var addrs = {};
          (tx.vin || []).forEach(function (vin) {
            var a = vin.prevout && vin.prevout.scriptpubkey_address;
            if (a) addrs[a] = 1;
          });
          var isIns = false, insMeta = null;
          (tx.vin || []).forEach(function (vin) {
            (vin.witness || []).forEach(function (w) {
              if (w && w.indexOf('0063036f7264') >= 0) { isIns = true; if (!insMeta) insMeta = parseInscriptionBody(w); }
            });
          });
          var isRune = false;
          (tx.vout || []).forEach(function (o) {
            var spk = o.scriptpubkey || '';
            if (spk.indexOf('6a5d') === 0 || (o.scriptpubkey_type === 'op_return' && (o.scriptpubkey_asm || '').indexOf('OP_RETURN OP_PUSHNUM_13') >= 0)) isRune = true;
          });
          if (!isIns && !isRune) return;
          var key, label, kind;
          if (isIns && insMeta && insMeta.name) { key = 'ins:' + insMeta.kind + ':' + insMeta.name; label = insMeta.name + '（' + insMeta.kind + '）'; kind = 'BTC'; }
          else if (isIns) { key = 'ins:unknown'; label = '未识别铭文簇'; kind = 'BTC'; }
          else { key = 'rune:cluster'; label = '符文活动簇'; kind = 'BTC'; }
          var st = clusters[key] || { key: key, label: label, kind: kind, n: 0, participants: {} };
          st.n++; Object.keys(addrs).forEach(function (a) { st.participants[a] = 1; });
          clusters[key] = st;
        });
        if (arr.length < 25) break;
      }
      Object.keys(clusters).forEach(function (key) {
        var cl = clusters[key];
        var proj = ensureProject(tr, key, {
          address: key,
          kind: 'BTC',
          name: cl.label,
          mintSite: null,
          explorer: 'https://mempool.space/block/' + height,
          summary: 'BTC 按相似铭文/符文交易聚类；单个地址反复操作只计一次'
        });
        mergeParticipants(proj, cl.participants, now);
        var hits = evalParticipantAlerts('BTC', proj, now);
        for (var hi = 0; hi < hits.length; hi++) pushAlert('BTC', proj, hits[hi].n, hits[hi].reason);
      });
      tr.lastScanAt = now;
      tr.status = '监测中：已扫 BTC 块 ' + height + '，簇 ' + Object.keys(clusters).length;
    } catch (e) {
      tr.status = 'BTC 扫描失败：' + (e && e.message || e);
    }
  }

  function startTracker(k, spike) {
    if (!trackers[k]) {
      trackers[k] = {
        startedAt: Date.now(),
        spikeReason: spike.reason,
        projects: {},
        status: '刚开始监测，正在归因…',
        lastAnomalyAt: Date.now()
      };
    } else {
      trackers[k].lastAnomalyAt = Date.now();
      trackers[k].spikeReason = spike.reason;
    }
  }

  function maybeEndTracker(k, anomaly) {
    var tr = trackers[k];
    if (!tr) return;
    if (anomaly) { tr.lastAnomalyAt = Date.now(); return; }
    if (Date.now() - (tr.lastAnomalyAt || tr.startedAt) > TRACK_GRACE_MS) {
      // end session if both alerts done or timed out
      delete trackers[k];
    }
  }

  // ---------- sound ----------
  var audioCtx = null;
  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var t0 = audioCtx.currentTime;
      [0, 0.22].forEach(function (dt) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, t0 + dt); g.gain.exponentialRampToValueAtTime(0.3, t0 + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.18);
        o.connect(g); g.connect(audioCtx.destination); o.start(t0 + dt); o.stop(t0 + dt + 0.2);
      });
    } catch (e) {}
  }
  function speak(text) {
    try {
      if (!('speechSynthesis' in window)) return;
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN'; u.rate = 1;
      var vs = speechSynthesis.getVoices() || [];
      var zh = vs.filter(function (v) { return /^zh/i.test(v.lang); })[0];
      if (zh) u.voice = zh;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  function announce(k) {
    if (!soundOn) return;
    beep();
    setTimeout(function () { speak(CHAINS[k].voice); }, 500);
  }
  window.gaswatchAnnounce = function (k) { beep(); setTimeout(function () { speak(CHAINS[k].voice); }, 500); };

  // ---------- main loop ----------
  async function seedFromHistory() {
    try {
      var h = await (await fetch('./data/history.json?ts=' + Date.now())).json();
      ORDER.forEach(function (k) {
        if (samples[k].length >= 4 || !Array.isArray(h[k])) return;
        var seeded = h[k].map(function (x) { return { t: Date.parse(x.t), gas: x.gas, util: x.metrics ? x.metrics.utilization : null, seed: true }; });
        samples[k] = seeded.concat(samples[k]).slice(-LIVE_MAX);
      });
    } catch (e) {}
  }

  async function checkAll() {
    var results = await Promise.all(ORDER.map(async function (k) {
      try {
        var r = k === 'BTC' ? await readBTC() : k === 'SOL' ? await readSOL() : await readEVM(k);
        return [k, r, null];
      } catch (e) { return [k, null, String(e && e.message || e)]; }
    }));
    checks++;
    lastCheck = new Date();
    checkErrors = {};
    var needTrack = [];
    for (var i = 0; i < results.length; i++) {
      var k = results[i][0], r = results[i][1], err = results[i][2];
      if (err) { checkErrors[k] = err; continue; }
      var prev = samples[k];
      var spike = judge(k, r, prev);
      r.spike = spike;
      live[k] = r;
      if (spike && spike.anomaly) {
        startTracker(k, spike);
        needTrack.push(k);
      } else {
        maybeEndTracker(k, false);
        if (trackers[k]) needTrack.push(k); // still in grace
      }
      samples[k].push({ t: Date.now(), gas: r.gas, util: r.util != null ? r.util : null });
      samples[k] = samples[k].slice(-LIVE_MAX);
    }
    render();
    // attribution / graded evaluation (async, after UI update)
    for (var j = 0; j < needTrack.length; j++) {
      var kk = needTrack[j];
      try {
        if (kk === 'BTC') await updateBtcTracker();
        else if (kk === 'SOL') await updateSolTracker(kk, live[kk]);
        else await updateEvmTracker(kk);
      } catch (e) {
        if (trackers[kk]) trackers[kk].status = '跟踪失败：' + (e && e.message || e);
      }
    }
    saveState();
    render();
  }

  // ---------- render ----------
  function pill(spike, tracking) {
    if (tracking) return '<span class="pill warn">监测中</span>';
    if (!spike) return '<span class="pill">未知</span>';
    if (spike.anomaly) return '<span class="pill warn">gas异动·仅监测</span>';
    if (spike.reason && spike.reason.indexOf('样本不足') >= 0) return '<span class="pill warn">建基线</span>';
    return '<span class="pill ok">平稳</span>';
  }
  function reading(k) {
    var r = live[k];
    if (!r) {
      var s = serverStatus && serverStatus.chains ? serverStatus.chains[k] : null;
      if (!s) return null;
      r = { gas: s.gas, spike: s.spike, baseFee: s.metrics ? s.metrics.baseFeeGwei : null, util: s.metrics ? s.metrics.utilization : null, halfHourFee: s.metrics ? s.metrics.halfHourFee : null, median: s.metrics ? s.metrics.priorityFeeMedianLamports : null };
    }
    return r;
  }
  function statusText(spike, tracking) {
    if (tracking) return '监测中';
    if (!spike) return '';
    if (spike.anomaly) return 'gas异动';
    if (spike.reason && spike.reason.indexOf('样本不足') >= 0) return '建基线';
    return '平稳';
  }
  function tag(k) {
    var c = CHAINS[k], r = reading(k);
    var tracking = !!trackers[k];
    var style = ' style="--c:' + COLOR[k] + '"';
    if (!r) return '<span class="gtag"' + style + '><span class="dot"></span>' + SHORT[k] + ' —' + (checkErrors[k] ? '<span class="st">读取失败</span>' : '') + '</span>';
    var d = c.unit === 'gwei' ? (r.gas < 1 ? 4 : 2) : 0;
    var unit = k === 'SOL' ? 'lamports' : c.unit;
    var cls = (r.spike && r.spike.anomaly) || tracking ? ' bad' : '';
    var tip = [c.label];
    if (r.baseFee != null && !(k === 'BSC' && r.baseFee === 0)) tip.push('baseFee ' + fmt(r.baseFee, 3) + ' gwei');
    if (r.util != null) tip.push('利用率 ' + (r.util * 100).toFixed(1) + '%');
    if (r.spike && r.spike.baseline != null) tip.push('基线中位 ' + fmt(r.spike.baseline, d));
    if (tracking && trackers[k].status) tip.push(trackers[k].status);
    if (checkErrors[k]) tip.push('本次读取失败：' + checkErrors[k]);
    return '<span class="gtag' + cls + '"' + style + ' title="' + esc(tip.join(' · ')) + '"><span class="dot"></span>' + SHORT[k] + ' ' + fmt(r.gas, d) + ' <span class="st">' + esc(unit) + (statusText(r.spike, tracking) ? ' · ' + statusText(r.spike, tracking) : '') + '</span></span>';
  }
  function trackCard(k) {
    var tr = trackers[k];
    if (!tr) return '';
    var projs = Object.keys(tr.projects).map(function (key) { return tr.projects[key]; });
    var lines = projs.slice(0, 4).map(function (p) {
      var cur = currentWindowUniques(p, Date.now());
      var prev = prevWindowUniques(p, Date.now());
      var extra = p.kind === 'TOKEN'
        ? (p.priceUnknown ? '价格未知，不报价格警' : ('现价 $' + fmtNum(p.priceNow) + (p.priceStart != null ? ' / 起点 $' + fmtNum(p.priceStart) : '')))
        : ('15m 唯一地址 ' + cur + '（前窗 ' + prev + '）');
      return '<div class="body"><strong>' + esc(p.name || shortA(p.address)) + '</strong> · ' + esc(KIND_LABEL[p.kind] || p.kind) +
        (p.firstAlert ? ' · 已第1次' : '') + (p.secondAlert ? ' · 已第2次' : '') +
        '<br>' + esc(extra) + '</div>';
    }).join('');
    return '<article class="alert" style="border-style:dashed"><div class="head"><span class="title" style="color:var(--warn)">监测中（未达报警条件）</span> <span class="pill warn">不播报</span></div>' +
      '<div class="body">' + esc(tr.status || '跟踪 gas 异动相关项目') + '</div>' +
      (tr.spikeReason ? '<div class="body">触发监测：' + esc(tr.spikeReason) + '</div>' : '') +
      lines +
      '<div class="foot"><span>gas 异动本身不报警；达分级条件才报警并播报</span></div></article>';
  }
  function column(k) {
    var c = CHAINS[k], r = reading(k);
    var items = liveAlerts.concat(serverAlerts).filter(function (a) { return a.chain === k; });
    var sub = [];
    if (r) {
      if (r.util != null) sub.push('利用率 ' + (r.util * 100).toFixed(1) + '%');
      if (r.baseFee != null && !(k === 'BSC' && r.baseFee === 0)) sub.push('baseFee ' + fmt(r.baseFee, 3));
    }
    if (checkErrors[k]) sub.push('读取失败');
    var body = trackCard(k) + (items.length ? items.map(alertHtml).join('') : (!trackers[k] ? '<div class="empty">暂无告警</div>' : ''));
    return '<section class="col" data-chain="' + k + '" style="--c:' + COLOR[k] + '"><div class="colhead"><span class="coltitle"><span class="dot"></span>' + SHORT[k] + '</span>' + pill(r ? r.spike : null, !!trackers[k]) + '</div>' +
      '<div class="colsub">' + esc(c.label) + (sub.length ? ' · ' + esc(sub.join(' · ')) : '') + '</div>' +
      body + '</section>';
  }
  function alertHtml(a) {
    var site = a.mintSite && a.mintSite.indexOf('http') === 0 ? '<span class="site"><a href="' + esc(a.mintSite) + '" target="_blank" rel="noopener">' + esc(a.mintSite) + '</a></span>' : '<span class="site">' + esc(a.mintSite || '未找到 mint 网站') + '</span>';
    var d = a.unit === 'gwei' ? 3 : 0;
    var kindPill = a.kind ? ' <span class="pill">' + esc(KIND_LABEL[a.kind] || a.kind) + '</span>' : '';
    var nPill = a.alertN ? ' <span class="pill bad">第' + a.alertN + '次</span>' : '';
    return '<article class="alert"><div class="head"><span class="title">' + esc(a.title || '分级报警') + '</span>' + kindPill + nPill + ' ' + site + (a.live ? ' <span class="pill bad">页面实时</span>' : ' <span class="pill">Actions 记录</span>') + '</div>' +
      '<div class="body">' + esc(a.triggerReason || a.oneLiner || '') + '</div><div class="body"><strong>' + esc(a.project || '') + '</strong>' + (a.supply ? ' · ' + esc(a.supply) : '') + '</div>' +
      '<div class="foot"><span>' + esc(a.chainLabel) + '</span><span>' + fmt(a.gas, d) + ' ' + esc(a.unit) + '</span><span>' + esc(a.timeShanghai) + ' Asia/Shanghai</span>' + (a.spikeReason ? '<span>gas：' + esc(a.spikeReason) + '</span>' : '') + (a.explorer ? ' · <a href="' + esc(a.explorer) + '" target="_blank" rel="noopener">浏览器</a>' : '') + '</div></article>';
  }
  function render() {
    $('cards').innerHTML = DISPLAY.map(tag).join('');
    $('cols').innerHTML = DISPLAY.map(column).join('');
    var t = lastCheck ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(lastCheck) : '—';
    var trackingN = Object.keys(trackers).length;
    $('live').innerHTML = '页面实时检测：每 30 秒一次，已检测 <strong>' + checks + '</strong> 次，最近一次 ' + t + ' Asia/Shanghai。' +
      (trackingN ? '当前有 <strong>' + trackingN + '</strong> 条链在分级监测中。' : '') +
      '<strong>只在本页面打开时生效。</strong>gas 异动只开始监测，不会播报；只有达到分级报警条件才播报「BTC异动」等。';
    $('soundBtn').textContent = soundOn ? '提示音已开启' : '开启提示音';
    $('soundBtn').classList.toggle('on', soundOn);
  }

  async function loadServer() {
    try {
      var bust = Date.now();
      var res = await Promise.all([
        fetch('./data/status.json?ts=' + bust).then(function (r) { return r.json(); }),
        fetch('./data/alerts.json?ts=' + bust).then(function (r) { return r.json(); })
      ]);
      serverStatus = res[0];
      serverAlerts = ((res[1] && res[1].items) || []).filter(function (a) { return a.graded; });
      $('meta').innerHTML = 'Actions 记录更新时间 <strong>' + esc(serverStatus.updatedAtShanghai) + '</strong> Asia/Shanghai · <a href="https://github.com/xuanxuan61/gas-watch">仓库</a>';
      var okb = serverStatus.okbChainChoice || {};
      $('okb').innerHTML = '选用 <strong>' + esc(okb.chosen || 'X Layer') + '</strong>（chainId ' + (okb.chainId || 196) + '，gas 代币 ' + (okb.nativeGasToken || 'OKB') + '）。' + esc(okb.reason || '') + (okb.docs ? ' <a href="' + okb.docs + '" target="_blank" rel="noopener">官方文档</a>' : '');
      $('lim').innerHTML = '<ul>' + (serverStatus.limitations || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') +
        '<li><strong>分级报警（页面实时）</strong>：gas/手续费异动只启动监测，不直接报警。NFT / 其他 / BTC：15 分钟窗口唯一参与地址 ≥8 且不少于前一窗口的 2 倍 → 第 1 次；之后唯一地址再达到第 1 次时的 2 倍 → 第 2 次。代币：相对异动起点涨 ≥30% → 第 1 次；相对第 1 次报警价再涨 ≥50% → 第 2 次；拿不到可靠价格则标明价格未知且不报价格警。</li>' +
        '<li>代币价格来自 DexScreener 公开接口；对不上交易对时视为价格未知。</li>' +
        '<li>Solana 通常只能归因到程序，难以可靠区分具体代币 mint 与 NFT；分不清时归「其他」。BTC 按铭文/符文相似交易聚类，能读出 tick 才写项目名。</li>' +
        '<li>mint 网站仅在链上元数据明确写出时展示，否则写「未找到 mint 网站」，不编造。</li></ul>';
      render();
    } catch (e) { $('err').textContent = '读取 Actions 记录失败：' + e.message; $('err').classList.add('show'); }
  }

  function enableSound() {
    soundOn = true;
    beep();
    speak('提示音已开启');
    render();
  }

  window.gaswatchLive = {
    checkAll: checkAll,
    state: function () { return { live: live, samples: samples, trackers: trackers, errors: checkErrors, checks: checks, liveAlerts: liveAlerts }; },
    judge: judge,
    fetchTokenPriceUsd: fetchTokenPriceUsd,
    evalParticipantAlerts: evalParticipantAlerts,
    evalTokenAlerts: evalTokenAlerts
  };

  document.addEventListener('DOMContentLoaded', async function () {
    $('soundBtn').addEventListener('click', enableSound);
    if ('speechSynthesis' in window) speechSynthesis.getVoices();
    await loadServer();
    await seedFromHistory();
    await checkAll();
    setInterval(checkAll, INTERVAL_MS);
    setInterval(loadServer, 120000);
  });
})();
