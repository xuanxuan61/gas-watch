// gas-watch browser live monitor: polls public CORS-enabled APIs every 30s while the page is open.
// No AI, no paid keys. Attribution runs in the browser only when a chain shows an anomaly.
(function () {
  var INTERVAL_MS = 30000;
  var LIVE_MAX = 240; // 2 hours of 30s samples
  var CHAINS = {
    BTC: { label: 'Bitcoin 主网', voice: 'BTC异动', unit: 'sat/vB' },
    ETH: { label: 'Ethereum 主网', voice: 'ETH异动', unit: 'gwei', rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://rpc.mevblocker.io'], explorer: 'https://etherscan.io/address/', chainId: 1, scan: 6 },
    XLAYER: { label: 'OKB 主网（X Layer）', voice: 'OKB异动', unit: 'gwei', rpcs: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'], explorer: 'https://www.okx.com/web3/explorer/xlayer/address/', chainId: 196, scan: 30 },
    BASE: { label: 'Base 主网', voice: 'Base异动', unit: 'gwei', rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'], explorer: 'https://basescan.org/address/', chainId: 8453, scan: 15 },
    SOL: { label: 'Solana 主网', voice: 'Solana异动', unit: 'lamports 优先费(p90)', rpcs: ['https://solana-rpc.publicnode.com'] },
    BSC: { label: 'BSC 主网（BNB Smart Chain）', voice: 'BSC异动', unit: 'gwei', rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org', 'https://bsc.drpc.org'], explorer: 'https://bscscan.com/address/', chainId: 56, scan: 100 }
  };
  var ORDER = ['BTC', 'ETH', 'XLAYER', 'BSC', 'BASE', 'SOL'];
  // Display order requested by the user: BTC, ETH, BNB (= BSC), OKB, BASE, SOL.
  var DISPLAY = ['BTC', 'ETH', 'BSC', 'XLAYER', 'BASE', 'SOL'];
  var SHORT = { BTC: 'BTC', ETH: 'ETH', BSC: 'BNB', XLAYER: 'OKB', BASE: 'BASE', SOL: 'SOL' };
  var COLOR = { BTC: '#f7931a', ETH: '#627eea', BSC: '#e0a800', XLAYER: '#2b2b2b', BASE: '#0052ff', SOL: '#9945ff' };

  var live = {};      // chain -> reading
  var samples = {};   // chain -> [{t, gas, util}]
  var active = {};    // chain -> live alert while anomaly ongoing
  var liveAlerts = [];
  var serverStatus = null;
  var serverAlerts = [];
  var soundOn = false;
  var lastCheck = null;
  var checkErrors = {};
  var checks = 0;

  try { samples = JSON.parse(localStorage.getItem('gaswatch.samples') || '{}') || {}; } catch (e) { samples = {}; }
  ORDER.forEach(function (k) { if (!Array.isArray(samples[k])) samples[k] = []; });

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function median(a) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }); var m = Math.floor(b.length / 2); return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  function fmt(n, d) { if (n == null || isNaN(n)) return '—'; return Number(n).toFixed(d); }
  function nowSh() { return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()); }
  function fmtNum(n) { if (n == null || isNaN(n)) return '—'; if (n >= 100) return n.toFixed(0); if (n >= 10) return n.toFixed(1); if (n >= 1) return n.toFixed(2); return n.toFixed(4); }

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
        Object.keys(set).forEach(function (p) { var st = prog[p] || { program: p, txCount: 0, prio: 0 }; st.txCount++; st.prio += prio; prog[p] = st; });
      });
    }
    if (!got) throw new Error('Solana 区块读取失败');
    return { gas: pct(prios, 90), median: pct(prios, 50), programs: Object.keys(prog).map(function (p) { return prog[p]; }).sort(function (a, b) { return b.prio - a.prio; }) };
  }

  // ---------- spike rules (same idea as the Actions monitor) ----------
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
      // BSC baseFee is 0; gasPrice is usually pinned near 0.05 gwei, so block utilization is the main congestion signal.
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

  // ---------- browser attribution (EVM) ----------
  var TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  var TSINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
  var TBATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
  var ZERO = '0x' + new Array(65).join('0');
  var INFRA = {
    1: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 'WETH' },
    8453: { '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC (Base)', '0x4200000000000000000000000000000000000006': 'WETH (Base)' },
    196: {},
    56: { '0x55d398326f99059ff775485246999027b3197955': 'USDT (BSC)', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 'USDC (BSC)', '0xe9e7cea3dedca5984780bafc599bd69add087d56': 'BUSD', '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': 'WBNB', '0x10ed43c718714eb63d5aa57b78b54704e256024e': 'PancakeSwap V2 Router', '0x13f4ea83d0bd40e75c8222255bc855a974568dd4': 'PancakeSwap Smart Router', '0xca11bde05977b3631167028862be2a173976ca11': 'Multicall3', '0x22da1810b194ca018378464a58f6ac2b10c9d244': 'predict.fun' }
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
    var out = { address: addr, name: null, symbol: null, standard: null, totalSupply: null, website: null, description: null };
    var target = addr;
    var name = decodeString(await call(rpcs, addr, '0x06fdde03'));
    var sym = decodeString(await call(rpcs, addr, '0x95d89b41'));
    if (!name && !sym) {
      var t = decodeAddr(await call(rpcs, addr, '0xfc0c546a'));
      if (t && t !== addr) { var n2 = decodeString(await call(rpcs, t, '0x06fdde03')); var s2 = decodeString(await call(rpcs, t, '0x95d89b41')); if (n2 || s2) { target = t; name = n2; sym = s2; } }
    }
    out.name = name; out.symbol = sym; out.predict = false;
    var is721 = await supports(rpcs, target, '80ac58cd'), is1155 = await supports(rpcs, target, 'd9b67a26');
    var dec = decodeUint(await call(rpcs, target, '0x313ce567'));
    out.standard = is721 ? 'ERC-721' : is1155 ? 'ERC-1155' : (dec != null && dec <= 36n ? 'ERC-20' : null);
    var ts = decodeUint(await call(rpcs, target, '0x18160ddd'));
    if (ts != null && ts < 10n ** 40n) out.totalSupply = ts.toString();
    var uris = [];
    var cu = decodeString(await call(rpcs, target, '0xe8a3d485')); if (cu) uris.push(cu);
    if (out.standard !== 'ERC-20') {
      var tu = decodeString(await call(rpcs, target, '0xc87b56dd' + new Array(64).join('0') + '1')); if (tu) uris.push(tu);
      if (is1155) { var u0 = decodeString(await call(rpcs, target, '0x0e89341c' + new Array(65).join('0'))); if (u0) uris.push(u0.replace('{id}', '0')); }
    }
    uris.forEach(function (u) { if (/predict\.fun/i.test(u)) out.predict = true; });
    if (false) {
    }
    for (var i = 0; i < uris.length; i++) {
      var m = await resolveMeta(uris[i]);
      if (!m) continue;
      if (!out.description && typeof m.description === 'string') out.description = m.description;
      var s = siteOf(m); if (s && !out.website) out.website = s;
    }
    return out;
  }
  function shortA(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : ''; }
  function supplyText(id) {
    if (!id || id.standard === 'ERC-20' || !id.totalSupply) return null;
    var v = BigInt(id.totalSupply);
    var t = '已铸造/当前供应 ' + v.toString();
    if (v >= 10000n && v % 10000n === 0n && v < 100000000n) t += '（' + (v / 10000n).toString() + 'W）';
    return t;
  }
  async function attributeEVM(k) {
    var c = CHAINS[k];
    var latest = hx(await rpc(c.rpcs, 'eth_blockNumber', []));
    var coll = {}, targets = {}, scanned = 0, totalGas = 0;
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
        var sel = tx && tx.input && tx.input.length >= 10 ? tx.input.slice(0, 10).toLowerCase() : null;
        var ts = targets[to] || { address: to, gas: 0, n: 0 }; ts.gas += gas; ts.n++; targets[to] = ts;
        var minted = {};
        (rc.logs || []).forEach(function (lg) {
          var tp = lg.topics || [], a = (lg.address || '').toLowerCase();
          if (tp[0] === TRANSFER && tp.length === 4 && tp[1] === ZERO) minted[a] = (minted[a] || 0) + 1;
          else if ((tp[0] === TSINGLE || tp[0] === TBATCH) && tp.length >= 4 && tp[2] === ZERO) minted[a] = (minted[a] || 0) + 1;
        });
        Object.keys(minted).forEach(function (a) {
          var st = coll[a] || { address: a, gas: 0, n: 0, minted: 0, callers: {} };
          st.gas += gas; st.n++; st.minted += minted[a]; st.callers[to] = (st.callers[to] || 0) + 1; coll[a] = st;
        });
      });
    }
    var infra = INFRA[c.chainId] || {};
    var list = Object.keys(coll).map(function (a) { return coll[a]; }).sort(function (a, b) { return b.gas - a.gas; }).slice(0, 6);
    for (var j = 0; j < list.length; j++) {
      var cc = list[j];
      if (infra[cc.address]) continue;
      var id = await identify(c.rpcs, cc.address);
      if (id.standard === 'ERC-20') continue;
      if (id.predict || infra[cc.address]) continue;
      if (/positions?|liquidity|deposit|slipstream/i.test((id.name || '') + ' ' + (id.symbol || '')) || /liquidity position/i.test(id.description || '')) continue;
      var pn = id.name ? id.name + (id.symbol && id.symbol !== id.name ? '（' + id.symbol + '）' : '') : null;
      var callers = Object.keys(cc.callers).slice(0, 3).map(shortA).join('、');
      return {
        project: pn || ('未知合约 ' + shortA(cc.address)),
        supply: supplyText(id) || '总量未知',
        mintSite: id.website || '未找到 mint 网站',
        contract: cc.address,
        explorer: c.explorer + cc.address,
        summary: '近 ' + scanned + ' 个区块检测到 ' + (pn || '未命名合约 ' + shortA(cc.address)) + ' 的铸造事件 ' + cc.minted + ' 次、' + cc.n + ' 笔交易，相关交易消耗约 ' + cc.gas.toLocaleString('en-US') + ' gas（约占 ' + (totalGas ? (cc.gas / totalGas * 100).toFixed(1) : '?') + '%）；交易直接调用的合约：' + callers + '。'
      };
    }
    var tl = Object.keys(targets).map(function (a) { return targets[a]; }).filter(function (t) { return !infra[t.address] && t.address !== 'CREATE'; }).sort(function (a, b) { return b.gas - a.gas; });
    if (tl.length) {
      var t0 = tl[0]; var idt = await identify(c.rpcs, t0.address);
      var nm = idt.standard === 'ERC-20' ? null : idt.name;
      return { project: nm || ('未知合约 ' + shortA(t0.address)), supply: '总量未知', mintSite: '未找到 mint 网站', contract: t0.address, explorer: c.explorer + t0.address,
        summary: '近 ' + scanned + ' 个区块没有发现 NFT 铸造事件。耗 gas 最多的非基础设施合约：' + (nm ? nm + ' ' : '') + shortA(t0.address) + '，' + t0.n + ' 笔，约 ' + t0.gas.toLocaleString('en-US') + ' gas。' };
    }
    return { project: '未识别到具体项目', supply: '总量未知', mintSite: '未找到 mint 网站', summary: '近 ' + scanned + ' 个区块未能归因到具体项目。' };
  }
  function attributeSOL(r) {
    var ps = (r.programs || []).filter(function (p) { return !SOL_INFRA[p.program]; });
    var top = ps[0];
    if (!top) return { project: '未识别到具体项目', supply: '总量未知', mintSite: '未找到 mint 网站', summary: '未能归因到具体程序。' };
    var known = SOL_KNOWN[top.program];
    return { project: known ? known + '（程序）' : '未知程序 ' + shortA(top.program), supply: '总量未知', mintSite: '未找到 mint 网站', contract: top.program, explorer: 'https://solscan.io/account/' + top.program,
      summary: '优先费 p90 ' + r.gas + ' lamports；按优先费合计排第一的非基础设施程序：' + (known || '未知程序') + ' ' + shortA(top.program) + '，' + top.txCount + ' 笔。Solana 程序不等于 mint 项目。' };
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
    for (var i = 0; i < results.length; i++) {
      var k = results[i][0], r = results[i][1], err = results[i][2];
      if (err) { checkErrors[k] = err; continue; }
      var prev = samples[k];
      var spike = judge(k, r, prev);
      r.spike = spike;
      live[k] = r;
      if (spike && spike.anomaly) {
        if (!active[k]) {
          var alert = { live: true, chain: k, chainLabel: CHAINS[k].label, title: 'gas异常', gas: r.gas, unit: CHAINS[k].unit, timeShanghai: nowSh(), spikeReason: spike.reason, project: '归因中…', supply: '', mintSite: '', oneLiner: '页面实时检测：' + spike.reason, id: k + '-' + Date.now() };
          active[k] = alert;
          liveAlerts.unshift(alert);
          liveAlerts = liveAlerts.slice(0, 30);
          announce(k);
          render();
          (async function (kk, rr, al) {
            try {
              var a = kk === 'BTC' ? { project: '未识别到具体项目', supply: '总量未知', mintSite: '未找到 mint 网站', summary: 'BTC 最快 ' + rr.gas + ' sat/vB。页面实时检测不扫描铭文/符文，铭文归因见 Actions 慢速记录。' } : kk === 'SOL' ? attributeSOL(rr) : await attributeEVM(kk);
              al.project = a.project; al.supply = a.supply; al.mintSite = a.mintSite; al.oneLiner = a.summary; al.explorer = a.explorer; al.contract = a.contract;
            } catch (e) { al.project = '归因失败'; al.oneLiner = String(e && e.message || e); }
            render();
          })(k, r, alert);
        } else {
          active[k].gas = r.gas;
        }
      } else if (spike && !spike.anomaly && spike.reason.indexOf('样本不足') < 0) {
        active[k] = null; // recovered; next anomaly is a new event and may announce again
      }
      samples[k].push({ t: Date.now(), gas: r.gas, util: r.util != null ? r.util : null });
      samples[k] = samples[k].slice(-LIVE_MAX);
    }
    try { localStorage.setItem('gaswatch.samples', JSON.stringify(samples)); } catch (e) {}
    render();
  }

  // ---------- render ----------
  function pill(spike) {
    if (!spike) return '<span class="pill">未知</span>';
    if (spike.anomaly) return '<span class="pill bad">异动</span>';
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
  function statusText(spike) {
    if (!spike) return '';
    if (spike.anomaly) return '异动';
    if (spike.reason && spike.reason.indexOf('样本不足') >= 0) return '建基线';
    return '平稳';
  }
  function tag(k) {
    var c = CHAINS[k], r = reading(k);
    var style = ' style="--c:' + COLOR[k] + '"';
    if (!r) return '<span class="gtag"' + style + '><span class="dot"></span>' + SHORT[k] + ' —' + (checkErrors[k] ? '<span class="st">读取失败</span>' : '') + '</span>';
    var d = c.unit === 'gwei' ? (r.gas < 1 ? 4 : 2) : 0;
    var unit = k === 'SOL' ? 'lamports' : c.unit;
    var cls = r.spike && r.spike.anomaly ? ' bad' : '';
    var tip = [c.label];
    if (r.baseFee != null && !(k === 'BSC' && r.baseFee === 0)) tip.push('baseFee ' + fmt(r.baseFee, 3) + ' gwei');
    if (r.util != null) tip.push('利用率 ' + (r.util * 100).toFixed(1) + '%');
    if (r.spike && r.spike.baseline != null) tip.push('基线中位 ' + fmt(r.spike.baseline, d));
    if (checkErrors[k]) tip.push('本次读取失败：' + checkErrors[k]);
    return '<span class="gtag' + cls + '"' + style + ' title="' + esc(tip.join(' · ')) + '"><span class="dot"></span>' + SHORT[k] + ' ' + fmt(r.gas, d) + ' <span class="st">' + esc(unit) + (statusText(r.spike) ? ' · ' + statusText(r.spike) : '') + '</span></span>';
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
    return '<section class="col" data-chain="' + k + '" style="--c:' + COLOR[k] + '"><div class="colhead"><span class="coltitle"><span class="dot"></span>' + SHORT[k] + '</span>' + pill(r ? r.spike : null) + '</div>' +
      '<div class="colsub">' + esc(c.label) + (sub.length ? ' · ' + esc(sub.join(' · ')) : '') + '</div>' +
      (items.length ? items.map(alertHtml).join('') : '<div class="empty">暂无告警</div>') + '</section>';
  }
  function alertHtml(a) {
    var site = a.mintSite && a.mintSite.indexOf('http') === 0 ? '<span class="site"><a href="' + esc(a.mintSite) + '" target="_blank" rel="noopener">' + esc(a.mintSite) + '</a></span>' : '<span class="site">' + esc(a.mintSite || '未找到 mint 网站') + '</span>';
    var d = a.unit === 'gwei' ? 3 : 0;
    return '<article class="alert"><div class="head"><span class="title">' + esc(a.title || 'gas异常') + '</span> ' + site + (a.live ? ' <span class="pill bad">页面实时检测</span>' : ' <span class="pill">Actions 记录</span>') + '</div>' +
      '<div class="body">' + esc(a.oneLiner || '') + '</div><div class="body"><strong>' + esc(a.project || '') + '</strong>' + (a.supply ? ' · ' + esc(a.supply) : '') + '</div>' +
      '<div class="foot"><span>' + esc(a.chainLabel) + '</span><span>' + fmt(a.gas, d) + ' ' + esc(a.unit) + '</span><span>' + esc(a.timeShanghai) + ' Asia/Shanghai</span>' + (a.spikeReason ? '<span>' + esc(a.spikeReason) + '</span>' : '') + (a.explorer ? ' · <a href="' + esc(a.explorer) + '" target="_blank" rel="noopener">浏览器</a>' : '') + '</div></article>';
  }
  function render() {
    $('cards').innerHTML = DISPLAY.map(tag).join('');
    $('cols').innerHTML = DISPLAY.map(column).join('');
    var t = lastCheck ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(lastCheck) : '—';
    $('live').innerHTML = '页面实时检测：每 30 秒一次，已检测 <strong>' + checks + '</strong> 次，最近一次 ' + t + ' Asia/Shanghai。' +
      '<strong>只在本页面打开时生效，关掉或切走页面就不会每 30 秒查。</strong>GitHub Actions 作为页面没打开时的慢速记录（计划每 5 分钟，实际可能延迟）。';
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
      serverAlerts = (res[1] && res[1].items) || [];
      $('meta').innerHTML = 'Actions 记录更新时间 <strong>' + esc(serverStatus.updatedAtShanghai) + '</strong> Asia/Shanghai · <a href="https://github.com/xuanxuan61/gas-watch">仓库</a>';
      var okb = serverStatus.okbChainChoice || {};
      $('okb').innerHTML = '选用 <strong>' + esc(okb.chosen || 'X Layer') + '</strong>（chainId ' + (okb.chainId || 196) + '，gas 代币 ' + (okb.nativeGasToken || 'OKB') + '）。' + esc(okb.reason || '') + (okb.docs ? ' <a href="' + okb.docs + '" target="_blank" rel="noopener">官方文档</a>' : '');
      $('lim').innerHTML = '<ul>' + (serverStatus.limitations || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
      render();
    } catch (e) { $('err').textContent = '读取 Actions 记录失败：' + e.message; $('err').classList.add('show'); }
  }

  function enableSound() {
    soundOn = true;
    beep();
    speak('提示音已开启');
    render();
  }

  window.gaswatchLive = { attributeEVM: attributeEVM, attributeSOL: attributeSOL, identify: identify, checkAll: checkAll, state: function () { return { live: live, samples: samples, errors: checkErrors, checks: checks, liveAlerts: liveAlerts }; }, judge: judge };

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
