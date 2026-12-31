// gas-watch browser live monitor — graded alerts v3
// Polls public CORS-enabled APIs every 30s while the page is open. No AI, no paid keys.
// Gas/fee spike only starts tracking; user-facing alerts fire only when graded rules hit.
(function () {
  var INTERVAL_MS = 30000;
  var LIVE_MAX = 240;
  var TRACK_GRACE_MS = 20 * 60 * 1000;
  var CHECK_WINDOW = 5;
  var FIRST_ADDR_DELTA = 20;
  var SECOND_ADDR_DELTA = 60;
  var STORAGE_VER = 'v4-shelf-bust';
  var BUILD_ID = 'hp30-other-info-gate-20261231';
  var COL_MAX = 10;
  var CHAINS = {
    BTC: { label: 'Bitcoin 主网', voice: 'BTC异动', unit: 'sat/vB' },
    ETH: { label: 'Ethereum 主网', voice: 'ETH异动', unit: 'gwei', rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://rpc.mevblocker.io'], explorer: 'https://etherscan.io/address/', chainId: 1, scan: 6 },
    XLAYER: { label: 'OKB 主网（X Layer）', voice: 'OKB异动', unit: 'gwei', rpcs: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'], explorer: 'https://www.okx.com/web3/explorer/xlayer/address/', chainId: 196, scan: 30 },
    BASE: { label: 'Base 主网', voice: 'Base异动', unit: 'gwei', rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'], explorer: 'https://basescan.org/address/', chainId: 8453, scan: 15 },
    SOL: { label: 'Solana 主网', voice: 'Solana异动', unit: 'lamports 优先费(p90)', rpcs: ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'] },
    INK: { label: 'Ink 主网', voice: 'Ink异动', unit: 'gwei', rpcs: ['https://ink.drpc.org', 'https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com', 'https://ink-rpc.publicnode.com'], explorer: 'https://explorer.inkonchain.com/address/', chainId: 57073, scan: 30 },
    BSC: { label: 'BSC 主网（BNB Smart Chain）', voice: 'BSC异动', unit: 'gwei', rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org', 'https://bsc.drpc.org'], explorer: 'https://bscscan.com/address/', chainId: 56, scan: 450 }
  };
  var ORDER = ['BTC', 'ETH', 'XLAYER', 'BSC', 'BASE', 'SOL', 'INK'];
  var DISPLAY = ['BTC', 'ETH', 'BSC', 'XLAYER', 'BASE', 'SOL', 'INK'];
  var SHORT = { BTC: 'BTC', ETH: 'ETH', BSC: 'BNB', XLAYER: 'OKB', BASE: 'BASE', SOL: 'SOL', INK: 'INK' };
  var COLOR = { BTC: '#f7931a', ETH: '#627eea', BSC: '#e0a800', XLAYER: '#2b2b2b', BASE: '#0052ff', SOL: '#9945ff', INK: '#7132f5' };
  var KIND_LABEL = { NFT: 'NFT', TOKEN: '代币', OTHER: '其他', BTC: 'BTC' };

  var live = {};
  var samples = {};
  var trackers = {};
  var liveAlerts = [];
  var recentShelf = {};
  var serverStatus = null;
  var serverAlerts = [];
  var soundOn = false;
  var soundVolume = 1;
  try {
    var _sv = parseFloat(localStorage.getItem('gaswatch.soundVolume'));
    if (isFinite(_sv)) soundVolume = Math.max(0.1, Math.min(1, _sv));
  } catch (e) {}
  var vibeOn = true;
  try {
    var _vo = localStorage.getItem('gaswatch.vibeOn');
    if (_vo === '0') vibeOn = false;
    else if (_vo === '1') vibeOn = true;
  } catch (e) {}
  var lastAnnounceAt = 0;
  var lastRenderAfterAnnounceMs = null;
  var lastCheck = null;
  var checkErrors = {};
  var failStreak = {};
  var checks = 0;
  var identifyCache = {};
  var honeypotCache = {};
  try { honeypotCache = JSON.parse(localStorage.getItem('gaswatch.honeypot') || '{}') || {}; } catch (e) { honeypotCache = {}; }
  var unrenounceCache = {};
  try { unrenounceCache = JSON.parse(localStorage.getItem('gaswatch.unrenounced') || '{}') || {}; } catch (e) { unrenounceCache = {}; }


  try {
    if (localStorage.getItem('gaswatch.ver') !== STORAGE_VER) {
      localStorage.removeItem('gaswatch.liveAlerts');
      localStorage.removeItem('gaswatch.trackers');
      localStorage.removeItem('gaswatch.recentShelf');
      localStorage.setItem('gaswatch.ver', STORAGE_VER);
    }
  } catch (e) {}
  try { samples = JSON.parse(localStorage.getItem('gaswatch.samples') || '{}') || {}; } catch (e) { samples = {}; }
  try { trackers = JSON.parse(localStorage.getItem('gaswatch.trackers') || '{}') || {}; } catch (e) { trackers = {}; }
  try { liveAlerts = JSON.parse(localStorage.getItem('gaswatch.liveAlerts') || '[]') || []; } catch (e) { liveAlerts = []; }
  try { recentShelf = JSON.parse(localStorage.getItem('gaswatch.recentShelf') || '{}') || {}; } catch (e) { recentShelf = {}; }
  var alertHistory = [];
  try { alertHistory = JSON.parse(localStorage.getItem('gaswatch.alertHistory') || '[]') || []; } catch (e) { alertHistory = []; }
  if (!Array.isArray(alertHistory)) alertHistory = [];
  liveAlerts = (liveAlerts || []).filter(function (a) { return a && a.graded && a.alertN >= 1; });
  ORDER.forEach(function (k) { if (!Array.isArray(recentShelf[k])) recentShelf[k] = []; });
  ORDER.forEach(function (k) { if (!Array.isArray(samples[k])) samples[k] = []; });

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function median(a) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }); var m = Math.floor(b.length / 2); return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  function fmt(n, d) { if (n == null || isNaN(n)) return '—'; return Number(n).toFixed(d); }
  function nowSh() { return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()); }
  function fmtNum(n) { if (n == null || isNaN(n)) return '—'; if (n >= 100) return n.toFixed(0); if (n >= 10) return n.toFixed(1); if (n >= 1) return n.toFixed(2); return n.toFixed(4); }
  function shortA(a) { if (!a) return ''; if (a.length <= 14) return a; return a.slice(0, 6) + '…' + a.slice(-4); }
  function saveState() {
    try { localStorage.setItem('gaswatch.samples', JSON.stringify(samples)); } catch (e) {}
    try { localStorage.setItem('gaswatch.trackers', JSON.stringify(trackers)); } catch (e) {}
    try { localStorage.setItem('gaswatch.liveAlerts', JSON.stringify(liveAlerts.slice(0, 40))); } catch (e) {}
    try { localStorage.setItem('gaswatch.recentShelf', JSON.stringify(recentShelf)); } catch (e) {}
    try { localStorage.setItem('gaswatch.honeypot', JSON.stringify(honeypotCache)); } catch (e) {}
    try { localStorage.setItem('gaswatch.unrenounced', JSON.stringify(unrenounceCache)); } catch (e) {}
    try { localStorage.setItem('gaswatch.alertHistory', JSON.stringify(alertHistory.slice(0, 15))); } catch (e) {}
  }
  // 浏览器端拿不到通用 mint 站时，仅对已人工核实的 CA 做兜底；不能覆盖以后的新项目。
  var VERIFIED_MINT_SITES = {
    '1:0x11239f611346620aa7404a665e8fc264a79fee51': 'https://neuralady.copylefted.com/'
  };
  function verifiedMintSite(chainId, addr) {
    if (!addr) return null;
    var low = String(addr).toLowerCase();
    if (chainId) {
      var hit = VERIFIED_MINT_SITES[String(chainId) + ':' + low];
      if (hit) return hit;
    }
    var keys = Object.keys(VERIFIED_MINT_SITES);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].split(':')[1] === low) return VERIFIED_MINT_SITES[keys[i]];
    }
    return null;
  }
  function applyVerifiedSite(proj, chainKey) {
    if (!proj || proj.mintSite && String(proj.mintSite).indexOf('http') === 0) return proj;
    var chainId = CHAINS[chainKey] && CHAINS[chainKey].chainId;
    var v = verifiedMintSite(chainId, proj.address);
    if (v) proj.mintSite = v;
    return proj;
  }
  function hpKey(chainId, addr) {
    return String(chainId) + ':' + String(addr || '').toLowerCase();
  }
  function cachedHoneypot(chainId, addr) {
    if (!chainId || !addr) return false;
    var c = honeypotCache[hpKey(chainId, addr)];
    if (c && c.honeypot) return true;
    var u = unrenounceCache[hpKey(chainId, addr)];
    return !!(u && u.unrenounced);
  }
  function rememberHoneypot(chainId, addr, honeypot, source, ttlMs) {
    if (!chainId || !addr) return;
    honeypotCache[hpKey(chainId, addr)] = {
      honeypot: !!honeypot,
      t: Date.now(),
      source: source || 'goplus',
      ttlMs: ttlMs == null ? (6 * 3600 * 1000) : ttlMs
    };
    try { localStorage.setItem('gaswatch.honeypot', JSON.stringify(honeypotCache)); } catch (e) {}
    try { localStorage.setItem('gaswatch.unrenounced', JSON.stringify(unrenounceCache)); } catch (e) {}
  }
  function honeypotCacheFresh(entry) {
    if (!entry) return false;
    if (entry.honeypot) return true; // 一旦确认貔貅，长期有效
    if (entry.source === 'unknown') return (Date.now() - (entry.t || 0)) < (entry.ttlMs || 5 * 60 * 1000);
    var ttl = entry.ttlMs != null ? entry.ttlMs : (6 * 3600 * 1000);
    return (Date.now() - (entry.t || 0)) < ttl;
  }
  // 仅在明确判定为貔貅（买得进卖不出）时隐藏；查不到/失败不当作貔貅。
  function taxNum(v) {
    if (v == null || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  async function isHoneypotToken(chainId, addr) {
    if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return false;
    if (!(chainId === 1 || chainId === 56 || chainId === 8453)) return false;
    var key = hpKey(chainId, addr);
    var cached = honeypotCache[key];
    if (honeypotCacheFresh(cached)) return !!cached.honeypot;

    var decided = false;
    var honeypot = false;
    var source = 'goplus';

    function withTimeout(ms) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms) : null;
      return { signal: ctrl ? ctrl.signal : undefined, clear: function () { if (timer) clearTimeout(timer); } };
    }

    try {
      var t1 = withTimeout(4500);
      var r = await fetch('https://api.gopluslabs.io/api/v1/token_security/' + chainId + '?contract_addresses=' + addr.toLowerCase(), {
        cache: 'no-store',
        signal: t1.signal
      });
      t1.clear();
      if (r.ok) {
        var j = await r.json();
        if (j && Number(j.code) === 1) {
          var info = (j.result && (j.result[addr.toLowerCase()] || j.result[addr])) || null;
          if (!info && j.result) {
            var vals = Object.keys(j.result);
            if (vals.length === 1) info = j.result[vals[0]];
          }
          if (info) {
            var sell = taxNum(info.sell_tax);
            var cannotSell = String(info.cannot_sell_all) === '1';
            if (Object.prototype.hasOwnProperty.call(info, 'is_honeypot') || cannotSell || (sell != null && sell >= 0.99)) {
              decided = true;
              honeypot = String(info.is_honeypot) === '1' || cannotSell || (sell != null && sell >= 0.99);
              source = 'goplus';
            }
          }
        }
      }
    } catch (e) {}

    if (!decided || !honeypot) {
      try {
        var t3 = withTimeout(6000);
        var r3 = await fetch('https://api.honeypot.is/v2/IsHoneypot?address=' + addr.toLowerCase() + '&chainID=' + chainId, {
          cache: 'no-store',
          signal: t3.signal
        });
        t3.clear();
        if (r3.ok) {
          var j3 = await r3.json();
          var hpRes = j3 && j3.honeypotResult;
          var sim = (j3 && j3.simulationResult) || {};
          var sell3 = taxNum(sim.sellTax);
          var risk = j3 && j3.summary && j3.summary.risk;
          if (hpRes && typeof hpRes.isHoneypot === 'boolean') {
            decided = true;
            if (hpRes.isHoneypot || risk === 'honeypot' || (sell3 != null && sell3 >= 99)) {
              honeypot = true;
              source = 'honeypot.is';
            } else if (!honeypot) {
              source = decided && source === 'goplus' ? source : 'honeypot.is';
            }
          } else if (risk === 'honeypot' || (sell3 != null && sell3 >= 99)) {
            decided = true;
            honeypot = true;
            source = 'honeypot.is';
          }
        }
      } catch (e) {}
    }

    if (!decided) {
      rememberHoneypot(chainId, addr, false, 'unknown', 5 * 60 * 1000);
      return false;
    }
    rememberHoneypot(chainId, addr, honeypot, source, honeypot ? (30 * 24 * 3600 * 1000) : (6 * 3600 * 1000));
    return honeypot;
  }
  function cachedUnrenounced(chainId, addr) {
    if (!addr) return false;
    var c = unrenounceCache[hpKey(chainId, addr)];
    return !!(c && c.unrenounced);
  }
  function rememberUnrenounced(chainId, addr, unrenounced, source, ttlMs) {
    unrenounceCache[hpKey(chainId, addr)] = {
      unrenounced: !!unrenounced,
      source: source || null,
      expiresAt: Date.now() + (ttlMs || 0)
    };
    try { localStorage.setItem('gaswatch.unrenounced', JSON.stringify(unrenounceCache)); } catch (e) {}
  }
  function unrenounceCacheFresh(entry) {
    if (!entry) return false;
    if (entry.unrenounced) return true;
    return Date.now() < (entry.expiresAt || 0);
  }
  function isZeroOwner(a) {
    if (!a) return true;
    var s = String(a).toLowerCase();
    return s === '0x0000000000000000000000000000000000000000' || /^0x0+$/.test(s);
  }
  function taxPctNum(v) {
    if (v == null || v === '') return null;
    var n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  var securityCacheLive = {};
  function securityCacheFresh(entry) {
    if (!entry) return false;
    return Date.now() < (entry.expiresAt || 0);
  }
  async function getTokenSecurityLive(chainId, addr, rpcs) {
    var out = {
      honeypot: false, honeypotConfirmed: false,
      highTax: false, taxConfirmed: false,
      buyTaxPct: null, sellTaxPct: null,
      unrenounced: false, unrenouncedConfirmed: false, isOpenSource: null, holderConcentrated: false, holderTop10Pct: null, holderUnconfirmed: false,
      sourcesTried: [], sourceUsed: null, notes: []
    };
    if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return out;
    if (!(chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196 || chainId === 57073)) return out;
    var key = hpKey(chainId, addr);
    var cached = securityCacheLive[key];
    if (securityCacheFresh(cached) && cached.sec) return Object.assign({}, cached.sec);
    function applyTax(buyPct, sellPct, source) {
      if (buyPct != null && isFinite(buyPct)) {
        if (out.buyTaxPct == null || buyPct > out.buyTaxPct) out.buyTaxPct = buyPct;
        out.taxConfirmed = true;
        if (out.buyTaxPct > 1.6) out.highTax = true;
      }
      if (sellPct != null && isFinite(sellPct)) {
        if (out.sellTaxPct == null || sellPct > out.sellTaxPct) out.sellTaxPct = sellPct;
        out.taxConfirmed = true;
        if (out.sellTaxPct > 1.6) out.highTax = true;
      }
      if (out.highTax) out.sourceUsed = source;
      else if (out.taxConfirmed && !out.sourceUsed) out.sourceUsed = source;
    }
    function applyHp(isHp, source) {
      out.honeypotConfirmed = true;
      if (isHp) { out.honeypot = true; out.sourceUsed = source; }
      else if (!out.sourceUsed) out.sourceUsed = source;
    }
    function withTimeout(ms) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms) : null;
      return { signal: ctrl ? ctrl.signal : undefined, clear: function () { if (timer) clearTimeout(timer); } };
    }
    var list = (rpcs && rpcs.length) ? rpcs : [];
    if (!list.length) {
      try {
        var ck = Object.keys(CHAINS || {});
        for (var ci = 0; ci < ck.length; ci++) {
          var cc = CHAINS[ck[ci]];
          if (cc && cc.chainId === chainId && cc.rpcs) { list = cc.rpcs; break; }
        }
      } catch (e) {}
    }
    for (var oi = 0; oi < list.length; oi++) {
      try {
        var rawO = await call([list[oi]], addr, '0x8da5cb5b');
        if (rawO == null) { out.notes.push('owner():unknown'); continue; } if (rawO === '0x') { out.notes.push('owner():empty_ret'); continue; }
        if (typeof rawO === 'string' && rawO.length >= 66) {
          var ow = ('0x' + rawO.slice(-40)).toLowerCase();
          out.unrenouncedConfirmed = true;
          out.unrenounced = !isZeroOwner(ow);
          out.notes.push(out.unrenounced ? ('owner():' + ow) : 'owner():zero');
          break;
        }
      } catch (e) {}
    }
    out.sourcesTried.push('goplus');
    try {
      var t1 = withTimeout(5000);
      var r1 = await fetch('https://api.gopluslabs.io/api/v1/token_security/' + chainId + '?contract_addresses=' + addr.toLowerCase(), { cache: 'no-store', signal: t1.signal });
      t1.clear();
      var j1 = null;
      try { j1 = await r1.json(); } catch (e) { j1 = null; }
      if (j1 && Number(j1.code) === 1) {
        var info = (j1.result && (j1.result[addr.toLowerCase()] || j1.result[addr])) || null;
        if (!info && j1.result) {
          var vals = Object.keys(j1.result);
          if (vals.length === 1) info = j1.result[vals[0]];
        }
        if (info) {
          var buy = taxPctNum(info.buy_tax);
          var sell = taxPctNum(info.sell_tax);
          if (buy != null || sell != null) applyTax(buy != null ? buy * 100 : null, sell != null ? sell * 100 : null, 'goplus');
          var sellR = taxPctNum(info.sell_tax);
          var cannotSell = String(info.cannot_sell_all) === '1';
          applyHp(String(info.is_honeypot) === '1' || cannotSell || (sellR != null && sellR >= 0.99), 'goplus');
          if (info.is_open_source != null) out.isOpenSource = String(info.is_open_source);
          if (String(info.hidden_owner || '') === '1' || String(info.can_take_back_ownership || '') === '1') {
            out.unrenounced = true; out.unrenouncedConfirmed = true;
            out.notes.push(String(info.hidden_owner || '') === '1' ? 'goplus:hidden_owner' : 'goplus:can_take_back_ownership');
          } else if (!out.unrenouncedConfirmed && Object.prototype.hasOwnProperty.call(info, 'owner_address')) {
            var owner = String(info.owner_address || '').trim().toLowerCase();
            if (!owner) { out.notes.push('goplus:owner_address_empty'); }
            else if (isZeroOwner(owner)) { out.unrenounced = false; out.unrenouncedConfirmed = true; out.notes.push('goplus:owner=zero'); }
            else { out.unrenounced = true; out.unrenouncedConfirmed = true; out.notes.push('goplus:owner=' + owner); }
          }
          if (out.isOpenSource === '0' && out.taxConfirmed && !out.highTax) {
            var bb = out.buyTaxPct == null ? 0 : out.buyTaxPct, ss = out.sellTaxPct == null ? 0 : out.sellTaxPct;
            if (bb <= 0 && ss <= 0) { out.taxConfirmed = false; out.notes.push('goplus:zero_tax_closed_source_untrusted'); }
          }
          if (!out.unrenouncedConfirmed && out.isOpenSource === '0') {
            out.unrenounced = true; out.unrenouncedConfirmed = true; out.notes.push('goplus:closed_source_unrenounced');
          }
        } else out.notes.push('goplus:empty');
      } else if (j1) out.notes.push('goplus:code_' + j1.code);
    } catch (e) { out.notes.push('goplus:err'); }
    if (out.isOpenSource == null && (chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196 || chainId === 57073)) {
      out.sourcesTried.push('sourcify');
      try {
        var ts = withTimeout(6000);
        var rs = await fetch('https://sourcify.dev/server/v2/contract/' + chainId + '/' + addr.toLowerCase(), { cache: 'no-store', signal: ts.signal });
        ts.clear();
        if (rs.status === 404) {
          out.isOpenSource = '0';
          out.notes.push('sourcify:not_verified');
        } else if (rs.ok) {
          var js = null; try { js = await rs.json(); } catch (e) { js = null; }
          if (js && (js.match === 'match' || js.match === 'partial' || js.runtimeMatch === 'match' || js.runtimeMatch === 'partial' || js.matchId)) {
            out.isOpenSource = '1';
            out.notes.push('sourcify:verified');
          } else out.notes.push('sourcify:unknown');
        } else out.notes.push('sourcify:http_' + rs.status);
      } catch (e) { out.notes.push('sourcify:err'); }
    }
    if (!out.unrenouncedConfirmed && out.isOpenSource === '0') {
      out.unrenounced = true;
      out.unrenouncedConfirmed = true;
      out.notes.push('closed_source_unrenounced');
    }
    if (list.length) {
      out.sourcesTried.push('onchain-tax');
      var sels = [
        { sel: '0x4f7041a5', side: 'buy' }, { sel: '0xcc1776d3', side: 'sell' },
        { sel: '0x47062402', side: 'buy' }, { sel: '0x2b14ca56', side: 'sell' },
        { sel: '0xd85ba063', side: 'buy' }, { sel: '0x6a486a8e', side: 'sell' },
        { sel: '0x252d723a', side: 'buy' }, { sel: '0xb0bc85de', side: 'sell' },
        { sel: '0x42a11095', side: 'buy' }, { sel: '0xca9ec199', side: 'sell' },
        { sel: '0x62290a93', side: 'buy' }, { sel: '0x39fba650', side: 'sell' },
        { sel: '0x46469afb', side: 'buy' }, { sel: '0x1bff7898', side: 'sell' },
        { sel: '0x59b107b9', side: 'buy' }, { sel: '0x9d9241ec', side: 'sell' },
        { sel: '0x691f224f', side: 'buy' }, { sel: '0x24024efd', side: 'sell' }
      ];
      function decodeTax(raw) {
        if (!raw || raw === '0x' || raw.length < 3) return null;
        try {
          var v = BigInt(raw);
          if (v < 0n) return null;
          if (v <= 100n) return Number(v);
          if (v <= 10000n) return Number(v) / 100;
          if (v <= 10n ** 20n) return Number(v) / 1e16;
          return null;
        } catch (e) { return null; }
      }
      var buyPct = null, sellPct = null;
      for (var si = 0; si < sels.length; si++) {
        try {
          var rawT = await call([list[0]], addr, sels[si].sel);
          var pct = decodeTax(rawT);
          if (pct == null || pct < 0 || pct > 100) continue;
          if (sels[si].side === 'buy' && buyPct == null) buyPct = pct;
          if (sels[si].side === 'sell' && sellPct == null) sellPct = pct;
        } catch (e) {}
      }
      if (buyPct != null || sellPct != null) applyTax(buyPct, sellPct, 'onchain-tax');
      else out.notes.push('onchain-tax:no_view');
    }
    if (!(out.highTax || out.honeypot) && list.length && (chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 57073)) {
      out.sourcesTried.push('rpc-sim');
      try {
        var SIM_BUYER = '0x00000000000000000000000000000000000a11ce';
        var SIM_DEX = {
          1: { router: '0x7a250d5630b4cf539739df2c5dacb4c659f2488d', factory: '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f', weth: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', stables: ['0xdac17f958d2ee523a2206206994597c13d831ec7', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'] },
          56: { router: '0x10ed43c718714eb63d5aa57b78b54704e256024e', factory: '0xca143ce32fe78f1f7019d7d551a6402fc5350c73', weth: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', stables: ['0x55d398326f99059ff775485246999027b3197955', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'] },
          8453: { router: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24', factory: '0x8909dc15e40173ff4699343b6eb8132c65e18ec6', weth: '0x4200000000000000000000000000000000000006', stables: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca'] },
          57073: { router: '0xa8c1c38ff57428e5c3a34e0899be5cb385476507', factory: '0x458c5d5b75ccba22651d2c5b61cb1ea1e0b0f95d', weth: '0x4200000000000000000000000000000000000006', stables: ['0x0200c29006150606b650577bbe7b6248f58470c1', '0x2d270e6886d130d724215a266106e6832161eaed'] },
        };
        var dex = SIM_DEX[chainId];
        function pad32(hex) { return String(hex).replace(/^0x/, '').padStart(64, '0'); }
        function simAddr(a) { return pad32(String(a).toLowerCase()); }
        function simUint(n) { return pad32(BigInt(n).toString(16)); }
        function simWord(raw, i) { return BigInt('0x' + raw.slice(2 + 64 * i, 2 + 64 * (i + 1))); }
        async function rpcMethod(method, params) {
          for (var ri = 0; ri < list.length; ri++) {
            try {
              var res = await rpc([list[ri]], method, params);
              if (res != null) return res;
            } catch (e) {}
          }
          return null;
        }
        async function simPair(a, b) {
          var raw = await call(list, dex.factory, '0xe6a43905' + simAddr(a) + simAddr(b));
          if (!raw || raw.length < 66) return null;
          var pair = ('0x' + raw.slice(-40)).toLowerCase();
          if (/^0x0+$/.test(pair)) return null;
          return pair;
        }
        function buyCalldata(path) {
          return '0xb6f9de95' + simUint(0) + simUint(128) + simAddr(SIM_BUYER) + simUint(deadline) + simUint(path.length) + path.map(simAddr).join('');
        }
        function sellCalldata(amountIn, path) {
          return '0x5c11d795' + simUint(amountIn) + simUint(0) + simUint(160) + simAddr(SIM_BUYER) + simUint(deadline) + simUint(path.length) + path.map(simAddr).join('');
        }
        function quoteCalldata(amountIn, path) {
          return '0xd06ca61f' + simUint(amountIn) + simUint(64) + simUint(path.length) + path.map(simAddr).join('');
        }
        function measuredPct(expected, got) {
          if (expected <= 0n) return null;
          var pct = Number((expected - got) * 100000n / expected) / 1000;
          if (!isFinite(pct)) return null;
          if (pct < -1) return null;
          if (pct < 0) return 0;
          if (pct > 100) return 100;
          return pct;
        }
        var token = addr.toLowerCase();
        var buyPath = null;
        if (await simPair(token, dex.weth)) buyPath = [dex.weth, token];
        else {
          for (var sti = 0; sti < dex.stables.length; sti++) {
            var stable = dex.stables[sti];
            if ((await simPair(token, stable)) && (await simPair(dex.weth, stable))) { buyPath = [dex.weth, stable, token]; break; }
          }
        }
        if (!buyPath) out.notes.push('rpc-sim:no_v2_path');
        else {
          var amountIn = 10n ** 16n;
          var deadline = BigInt(Math.floor(Date.now() / 1000) + 7200);
          var quoteRaw = await call(list, dex.router, quoteCalldata(amountIn, buyPath));
          if (!quoteRaw || quoteRaw === '0x') out.notes.push('rpc-sim:quote_failed');
          else {
            var expected = simWord(quoteRaw, 2 + buyPath.length - 1);
            var buyData = buyCalldata(buyPath);
            var overrides = {};
            overrides[SIM_BUYER] = { balance: '0x' + (10n ** 19n).toString(16) };
            var buySim = await rpcMethod('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: overrides, calls: [
              { from: SIM_BUYER, to: dex.router, data: buyData, value: '0x' + amountIn.toString(16) },
              { from: SIM_BUYER, to: token, data: '0x70a08231' + simAddr(SIM_BUYER) }
            ] }], validation: false }, 'latest']);
            var buyCalls = buySim && buySim[0] && buySim[0].calls;
            if (!buyCalls || !buyCalls[0]) out.notes.push('rpc-sim:buy_no_result');
            else if (buyCalls[0].status !== '0x1') out.notes.push('rpc-sim:buy_reverted');
            else {
              var got = buyCalls[1] && buyCalls[1].status === '0x1' && buyCalls[1].returnData && buyCalls[1].returnData !== '0x' ? BigInt(buyCalls[1].returnData) : 0n;
              var buyTax = measuredPct(expected, got);
              if (got === 0n) { applyHp(true, 'rpc-sim'); out.notes.push('rpc-sim:buy_got_zero'); }
              else {
                var sellPath = buyPath.slice().reverse();
                var sellSim = await rpcMethod('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: overrides, calls: [
                  { from: SIM_BUYER, to: dex.router, data: buyData, value: '0x' + amountIn.toString(16) },
                  { from: SIM_BUYER, to: dex.router, data: quoteCalldata(got, sellPath) },
                  { from: SIM_BUYER, to: token, data: '0x095ea7b3' + simAddr(dex.router) + simUint((1n << 256n) - 1n) },
                  { from: SIM_BUYER, to: dex.router, data: sellCalldata(got, sellPath) },
                  { from: SIM_BUYER, to: dex.weth, data: '0x70a08231' + simAddr(SIM_BUYER) }
                ] }], validation: false }, 'latest']);
                var sellCalls = sellSim && sellSim[0] && sellSim[0].calls;
                if (!sellCalls || !sellCalls[3]) {
                  out.notes.push('rpc-sim:sell_no_result');
                  if (buyTax != null) applyTax(buyTax, null, 'rpc-sim');
                } else if (sellCalls[3].status !== '0x1') {
                  applyHp(true, 'rpc-sim');
                  out.notes.push('rpc-sim:sell_reverted');
                  if (buyTax != null) applyTax(buyTax, null, 'rpc-sim');
                } else {
                  var sellTax = null;
                  if (sellCalls[1] && sellCalls[1].status === '0x1' && sellCalls[1].returnData && sellCalls[1].returnData !== '0x' && sellCalls[4] && sellCalls[4].status === '0x1') {
                    sellTax = measuredPct(simWord(sellCalls[1].returnData, 2 + sellPath.length - 1), BigInt(sellCalls[4].returnData));
                  }
                  if (buyTax != null || sellTax != null) applyTax(buyTax, sellTax, 'rpc-sim');
                  applyHp(false, 'rpc-sim');
                  out.notes.push('rpc-sim:buy=' + buyTax + ',sell=' + sellTax);
                }
              }
            }
          }
        }
      } catch (e) { out.notes.push('rpc-sim:err'); }
    }

    if (!(out.highTax || out.honeypot) && !(out.taxConfirmed && out.honeypotConfirmed) && list.length && (chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 57073)) {
      out.sourcesTried.push('rpc-sim-v3');
      try {
        var V3_BUYER = '0x00000000000000000000000000000000000a11ce';
        var SIM_V3 = {
          1: { factory: '0x1f98431c8ad98523631ae4a59f267346ea31f984', quoter: '0x61ffe014ba17989e743c5f6cb21bf9697530b21e', router: '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', weth: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', stables: ['0xdac17f958d2ee523a2206206994597c13d831ec7', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'], fees: [100, 500, 3000, 10000] },
          56: { factory: '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865', quoter: '0xb048bbc1ee6b733fffcfb9e9cef7375518e25997', router: '0x13f4ea83d0bd40e75c8222255bc855a974568dd4', weth: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', stables: ['0x55d398326f99059ff775485246999027b3197955', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'], fees: [100, 500, 2500, 10000] },
          8453: { factory: '0x33128a8fc17869897dce68ed026d694621f6fdfd', quoter: '0x3d4e44eb1374240ce5f1b871ab261cd16335b76a', router: '0x2626664c2603336e57b271c5c0b26f421741e481', weth: '0x4200000000000000000000000000000000000006', stables: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca'], fees: [100, 500, 3000, 10000] },
          57073: { factory: '0x640887a9ba3a9c53ed27d0f7e8246a4f933f3424', quoter: '0x96b572d2d880cf2fa2563651bd23ade6f5516652', router: '0x177778f19e89dd1012bdbe603f144088a95c4b53', weth: '0x4200000000000000000000000000000000000006', stables: ['0x0200c29006150606b650577bbe7b6248f58470c1', '0x2d270e6886d130d724215a266106e6832161eaed'], fees: [100, 500, 3000, 10000] },
        };
        var v3 = SIM_V3[chainId];
        function v3Pad(hex) { return String(hex).replace(/^0x/, '').padStart(64, '0'); }
        function v3Addr(a) { return v3Pad(String(a).toLowerCase()); }
        function v3Uint(n) { return v3Pad(BigInt(n).toString(16)); }
        function v3DecodeAddr(raw) { if (!raw || raw.length < 66) return null; return ('0x' + raw.slice(-40)).toLowerCase(); }
        async function v3Rpc(method, params) {
          for (var ri = 0; ri < list.length; ri++) {
            try {
              var res = await rpc([list[ri]], method, params);
              if (res != null) return res;
            } catch (e) {}
          }
          return null;
        }
        async function v3BestPool(a, b) {
          var best = null;
          for (var fi = 0; fi < v3.fees.length; fi++) {
            var fee = v3.fees[fi];
            var raw = await call(list, v3.factory, '0x1698ee82' + v3Addr(a) + v3Addr(b) + v3Uint(fee));
            var pool = v3DecodeAddr(raw);
            if (!pool || /^0x0+$/.test(pool)) continue;
            var liqRaw = await call(list, pool, '0x1a686502');
            if (!liqRaw || liqRaw === '0x') continue;
            var liq = 0n;
            try { liq = BigInt(liqRaw); } catch (e) { continue; }
            if (liq <= 0n) continue;
            if (!best || liq > best.liq) best = { pool: pool, fee: fee, liq: liq };
          }
          return best;
        }
        function v3QuoteSingle(tokenIn, tokenOut, amount, fee) {
          return '0xc6a5026a' + v3Addr(tokenIn) + v3Addr(tokenOut) + v3Uint(amount) + v3Uint(fee) + v3Uint(0);
        }
        function v3SwapSingle(tokenIn, tokenOut, fee, amount) {
          return '0x04e45aaf' + v3Addr(tokenIn) + v3Addr(tokenOut) + v3Uint(fee) + v3Addr(V3_BUYER) + v3Uint(amount) + v3Uint(0) + v3Uint(0);
        }
        function v3Path(hops) {
          var outp = hops[0].token.toLowerCase().replace(/^0x/, '');
          for (var i = 1; i < hops.length; i++) {
            outp += BigInt(hops[i - 1].fee).toString(16).padStart(6, '0');
            outp += hops[i].token.toLowerCase().replace(/^0x/, '');
          }
          return outp;
        }
        function v3QuotePath(pathHex, amount) {
          var bytes = pathHex.length / 2;
          var padded = pathHex + '0'.repeat((64 - (pathHex.length % 64)) % 64);
          return '0xcdca1753' + v3Uint(64) + v3Uint(amount) + v3Uint(bytes) + padded;
        }
        function v3SwapPath(pathHex, amount) {
          var bytes = pathHex.length / 2;
          var padded = pathHex + '0'.repeat((64 - (pathHex.length % 64)) % 64);
          return '0xb858183f' + v3Uint(32) + v3Uint(128) + v3Addr(V3_BUYER) + v3Uint(amount) + v3Uint(0) + v3Uint(bytes) + padded;
        }
        function v3Pct(expected, got) {
          if (expected <= 0n) return null;
          var pct = Number((expected - got) * 100000n / expected) / 1000;
          if (!isFinite(pct)) return null;
          if (pct < -1) return null;
          if (pct < 0) return 0;
          if (pct > 100) return 100;
          return pct;
        }
        var token3 = addr.toLowerCase();
        var direct = await v3BestPool(v3.weth, token3);
        var route = null;
        if (direct) route = { kind: 'single', fee: direct.fee };
        else {
          for (var si3 = 0; si3 < v3.stables.length; si3++) {
            var st = v3.stables[si3];
            var pa = await v3BestPool(v3.weth, st);
            var pb = await v3BestPool(st, token3);
            if (pa && pb) {
              route = {
                kind: 'path',
                buyPath: v3Path([{ token: v3.weth, fee: pa.fee }, { token: st, fee: pb.fee }, { token: token3 }]),
                sellPath: v3Path([{ token: token3, fee: pb.fee }, { token: st, fee: pa.fee }, { token: v3.weth }])
              };
              break;
            }
          }
        }
        if (!route) out.notes.push('rpc-sim-v3:no_pool');
        else {
          var amount3 = 10n ** 16n;
          var quoteData3 = route.kind === 'single' ? v3QuoteSingle(v3.weth, token3, amount3, route.fee) : v3QuotePath(route.buyPath, amount3);
          var quoteRaw3 = await call(list, v3.quoter, quoteData3);
          if (!quoteRaw3 || quoteRaw3 === '0x' || quoteRaw3.length < 66) out.notes.push('rpc-sim-v3:quote_failed');
          else {
            var expected3 = BigInt('0x' + quoteRaw3.slice(2, 66));
            var buyData3 = route.kind === 'single' ? v3SwapSingle(v3.weth, token3, route.fee, amount3) : v3SwapPath(route.buyPath, amount3);
            var overrides3 = {};
            overrides3[V3_BUYER] = { balance: '0x' + (10n ** 19n).toString(16) };
            var max3 = (1n << 256n) - 1n;
            var buyPrefix3 = [
              { from: V3_BUYER, to: v3.weth, data: '0xd0e30db0', value: '0x' + amount3.toString(16) },
              { from: V3_BUYER, to: v3.weth, data: '0x095ea7b3' + v3Addr(v3.router) + v3Uint(max3) },
              { from: V3_BUYER, to: v3.router, data: buyData3 },
              { from: V3_BUYER, to: token3, data: '0x70a08231' + v3Addr(V3_BUYER) }
            ];
            var buySim3 = await v3Rpc('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: overrides3, calls: buyPrefix3 }], validation: false }, 'latest']);
            var buyCalls3 = buySim3 && buySim3[0] && buySim3[0].calls;
            if (!buyCalls3 || !buyCalls3[2]) out.notes.push('rpc-sim-v3:buy_no_result');
            else if (buyCalls3[2].status !== '0x1') out.notes.push('rpc-sim-v3:buy_reverted');
            else {
              var got3 = buyCalls3[3] && buyCalls3[3].status === '0x1' && buyCalls3[3].returnData && buyCalls3[3].returnData !== '0x' ? BigInt(buyCalls3[3].returnData) : 0n;
              var buyTax3 = v3Pct(expected3, got3);
              if (got3 === 0n) { applyHp(true, 'rpc-sim-v3'); out.notes.push('rpc-sim-v3:buy_got_zero'); }
              else {
                var sellQuote3 = route.kind === 'single' ? v3QuoteSingle(token3, v3.weth, got3, route.fee) : v3QuotePath(route.sellPath, got3);
                var sellData3 = route.kind === 'single' ? v3SwapSingle(token3, v3.weth, route.fee, got3) : v3SwapPath(route.sellPath, got3);
                var sellSim3 = await v3Rpc('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: overrides3, calls: buyPrefix3.concat([
                  { from: V3_BUYER, to: v3.quoter, data: sellQuote3 },
                  { from: V3_BUYER, to: token3, data: '0x095ea7b3' + v3Addr(v3.router) + v3Uint(max3) },
                  { from: V3_BUYER, to: v3.router, data: sellData3 },
                  { from: V3_BUYER, to: v3.weth, data: '0x70a08231' + v3Addr(V3_BUYER) }
                ]) }], validation: false }, 'latest']);
                var sellCalls3 = sellSim3 && sellSim3[0] && sellSim3[0].calls;
                if (!sellCalls3 || !sellCalls3[6]) {
                  out.notes.push('rpc-sim-v3:sell_no_result');
                  if (buyTax3 != null) applyTax(buyTax3, null, 'rpc-sim-v3');
                } else if (sellCalls3[6].status !== '0x1') {
                  applyHp(true, 'rpc-sim-v3');
                  out.notes.push('rpc-sim-v3:sell_reverted');
                  if (buyTax3 != null) applyTax(buyTax3, null, 'rpc-sim-v3');
                } else {
                  var sellTax3 = null;
                  if (sellCalls3[4] && sellCalls3[4].status === '0x1' && sellCalls3[4].returnData && sellCalls3[4].returnData !== '0x' && sellCalls3[7] && sellCalls3[7].status === '0x1') {
                    sellTax3 = v3Pct(BigInt('0x' + sellCalls3[4].returnData.slice(2, 66)), BigInt(sellCalls3[7].returnData));
                  }
                  if (buyTax3 != null || sellTax3 != null) applyTax(buyTax3, sellTax3, 'rpc-sim-v3');
                  applyHp(false, 'rpc-sim-v3');
                  out.notes.push('rpc-sim-v3:buy=' + buyTax3 + ',sell=' + sellTax3);
                }
              }
            }
          }
        }
      } catch (e) { out.notes.push('rpc-sim-v3:err'); }
    }

    if (!(out.highTax || out.honeypot) && !(out.taxConfirmed && out.honeypotConfirmed)) {
    {
      out.sourcesTried.push('honeypot.is');
      function pairAddrOf(j) {
        if (!j) return '';
        if (j.pairAddress) return String(j.pairAddress).toLowerCase();
        var nested = j.pair && j.pair.pair && j.pair.pair.address;
        return nested ? String(nested).toLowerCase() : '';
      }
      function zeroPair(j) {
        var p = pairAddrOf(j);
        return !p || /^0x0+$/.test(p);
      }
      function absorbHp(j, simulated) {
        if (!j) return;
        var hpRes = j.honeypotResult;
        var risk = j.summary && j.summary.risk;
        if (j.simulationSuccess === false) {
          out.notes.push('honeypot.is:simulation_failed');
          if ((hpRes && hpRes.isHoneypot === true) || risk === 'honeypot') applyHp(true, 'honeypot.is');
          return;
        }
        var sim = j.simulationResult || {};
        var buy3 = taxPctNum(sim.buyTax);
        var sell3 = taxPctNum(sim.sellTax);
        var isHp = (hpRes && hpRes.isHoneypot === true) || risk === 'honeypot' || (sell3 != null && sell3 >= 99);
        if (simulated) {
          if (isHp) applyHp(true, 'honeypot.is-sim');
          if ((buy3 != null && buy3 > 1.6) || (sell3 != null && sell3 > 1.6)) applyTax(buy3, sell3, 'honeypot.is-sim');
          else out.notes.push('honeypot.is:simulated_low_tax_ignored');
          return;
        }
        if (buy3 != null || sell3 != null) applyTax(buy3, sell3, 'honeypot.is');
        if (hpRes && typeof hpRes.isHoneypot === 'boolean') applyHp(isHp, 'honeypot.is');
        else if (isHp) applyHp(true, 'honeypot.is');
      }
      async function getHp(extra) {
        var t2 = withTimeout(extra ? 9000 : 7000);
        try {
          var r2 = await fetch('https://api.honeypot.is/v2/IsHoneypot?address=' + addr.toLowerCase() + '&chainID=' + chainId + (extra || ''), { cache: 'no-store', signal: t2.signal });
          t2.clear();
          var j2 = null;
          try { j2 = await r2.json(); } catch (e) { j2 = null; }
          return { ok: r2.ok, status: r2.status, json: j2 };
        } catch (e) {
          t2.clear();
          return { ok: false, status: 0, json: null };
        }
      }
      var plain = await getHp('');
      var plainOk = plain.json && plain.ok && !plain.json.error;
      if (plainOk) absorbHp(plain.json, zeroPair(plain.json));
      else out.notes.push('honeypot.is:http_' + (plain.status || 'err'));
      var realPlain = plainOk && !zeroPair(plain.json) && plain.json.simulationSuccess !== false;
      if (!realPlain) {
        out.sourcesTried.push('honeypot.is:simulateLiquidity');
        var simr = await getHp('&simulateLiquidity=true');
        if (simr.json && simr.ok && !simr.json.error) absorbHp(simr.json, zeroPair(simr.json));
        else out.notes.push('honeypot.is:sim_http_' + (simr.status || 'err'));
      }
    }
    }
    var ttl = (out.honeypot || out.highTax || out.unrenounced) ? (30 * 24 * 3600 * 1000)
      : (out.taxConfirmed && out.honeypotConfirmed) ? (6 * 3600 * 1000) : (5 * 60 * 1000);
    securityCacheLive[key] = { sec: Object.assign({}, out), expiresAt: Date.now() + ttl };
    if (out.honeypotConfirmed) rememberHoneypot(chainId, addr, out.honeypot, out.sourceUsed || 'multi', ttl);
    if (out.unrenouncedConfirmed) rememberUnrenounced(chainId, addr, out.unrenounced, 'multi', ttl);
    return out;
  }
  async function isHighTaxToken(chainId, addr, rpcs) {
    var sec = await getTokenSecurityLive(chainId, addr, rpcs);
    return !!sec.highTax;
  }
    async function fetchTop10HolderPctLive(chainId, addr, rpcs) {
    var out = { pct: null, counted: 0, source: null, notes: [] };
    var token = String(addr).toLowerCase();
    var burn = { "0x0000000000000000000000000000000000000000":1, "0x000000000000000000000000000000000000dead":1, "0x0000000000000000000000000000000000000001":1 };
    var lpRe = /pancake|uniswap|sushiswap|aerodrome|baseswap|camelot|curve|velodrome|inkyswap|reservoir|thena|ramses|solidly/i;
    function withTimeout(ms) {
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms) : null;
      return { signal: ctrl ? ctrl.signal : undefined, clear: function () { if (timer) clearTimeout(timer); } };
    }
    if (chainId === 1 || chainId === 56 || chainId === 8453) {
      try {
        var t = withTimeout(5000);
        var r = await fetch("https://api.gopluslabs.io/api/v1/token_security/" + chainId + "?contract_addresses=" + token, { cache: "no-store", signal: t.signal });
        t.clear();
        var j = await r.json();
        if (j && Number(j.code) === 1) {
          var info = (j.result && (j.result[token] || j.result[addr])) || null;
          if (!info && j.result) { var ks = Object.keys(j.result); if (ks.length === 1) info = j.result[ks[0]]; }
          var holders = (info && info.holders) || [];
          var kept = [];
          for (var i = 0; i < holders.length; i++) {
            var h = holders[i]; var a = String(h.address || "").toLowerCase(); var tag = String(h.tag || "");
            if (!a || burn[a] || /dead$/i.test(a)) continue;
            if (tag && lpRe.test(tag)) continue;
            var pct = Number(h.percent); if (!Number.isFinite(pct)) continue;
            kept.push(pct * 100);
          }
          var top = kept.slice(0, 10);
          if (top.length) {
            out.counted = top.length;
            out.pct = top.reduce(function(s,x){ return s+x; }, 0);
            out.source = "goplus";
            return out;
          }
        } else if (j) out.notes.push("holders:goplus_fail:" + j.code);
      } catch (e) { out.notes.push("holders:goplus_err"); }
    } else if (Number(chainId) === 57073) {
      out.notes.push("holders:goplus_unsupported_chain");
    }
    if (Number(chainId) === 57073) {
      try {
        var tm = withTimeout(7000);
        var metaR = await fetch("https://explorer.inkonchain.com/api/v2/tokens/" + token, { cache: "no-store", signal: tm.signal });
        tm.clear();
        var th = withTimeout(7000);
        var holdR = await fetch("https://explorer.inkonchain.com/api/v2/tokens/" + token + "/holders", { cache: "no-store", signal: th.signal });
        th.clear();
        var meta = await metaR.json();
        var holdJ = await holdR.json();
        var supply = BigInt(String((meta && meta.total_supply) || "0"));
        var items = (holdJ && holdJ.items) || [];
        if (supply > 0n && items.length) {
          var kept2 = [];
          for (var ii = 0; ii < items.length; ii++) {
            var it = items[ii];
            var aa = String((it.address && it.address.hash) || "").toLowerCase();
            if (!aa || burn[aa] || /dead$/i.test(aa)) continue;
            var name = String((it.address && it.address.name) || "");
            if (/pool|pair|liquidity|slipstream|uniswap|inkyswap/i.test(name)) continue;
            var value = BigInt(String(it.value || "0"));
            if (value <= 0n) continue;
            kept2.push(Number((value * 1000000n) / supply) / 10000);
            if (kept2.length >= 10) break;
          }
          if (kept2.length) {
            out.counted = kept2.length;
            out.pct = kept2.reduce(function(s,x){ return s+x; }, 0);
            out.source = "ink-explorer";
            return out;
          }
        }
      } catch (e) { out.notes.push("holders:ink_err"); }
    }
    var sleep = function (ms) { return new Promise(function (res) { setTimeout(res, ms); }); };
    async function rpcOnceW(url, method, params, ms) {
      var t = withTimeout(ms || 12000);
      try {
        var res = await fetch(url, { method: 'POST', signal: t.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }) });
        var txt = await res.text();
        var j = null; try { j = JSON.parse(txt); } catch (e) { return { ok: false, err: 'nonjson' }; }
        if (!j || j.error) return { ok: false, err: JSON.stringify((j && j.error) || 'no_result').slice(0, 160) };
        return { ok: true, result: j.result };
      } catch (e) { return { ok: false, err: String(e && e.message || e).slice(0, 120) }; }
      finally { t.clear(); }
    }
    async function rpcAnyW(urls, method, params, deadline, attempts) {
      attempts = attempts || 3;
      var last = '';
      for (var a = 0; a < attempts; a++) {
        for (var i = 0; i < urls.length; i++) {
          if (Date.now() > deadline) return { ok: false, err: 'deadline' };
          var r = await rpcOnceW(urls[i], method, params, 12000);
          if (r.ok) return r;
          last = r.err;
        }
        await sleep(900 * (a + 1));
      }
      return { ok: false, err: last };
    }
    function chainRpcs() {
      var list = (rpcs && rpcs.length) ? rpcs : [];
      if (!list.length) {
        try {
          var ck = Object.keys(CHAINS || {});
          for (var ci = 0; ci < ck.length; ci++) {
            var cc = CHAINS[ck[ci]];
            if (cc && cc.chainId === chainId && cc.rpcs) { list = cc.rpcs; break; }
          }
        } catch (e) {}
      }
      return list;
    }
    async function callW(urls, to, data) {
      var r = await rpcAnyW(urls, 'eth_call', [{ to: to, data: data }, 'latest'], Date.now() + 10000, 2);
      return r.ok ? r.result : null;
    }
    async function supplyW(urls) {
      var raw = await callW(urls, token, '0x18160ddd');
      if (!raw || raw === '0x') return null;
      try { var v = BigInt(raw); return v > 0n ? v : null; } catch (e) { return null; }
    }
    async function dexPairsW() {
      var out2 = [];
      try {
        var t = withTimeout(5000);
        var r = await fetch('https://api.dexscreener.com/latest/dex/tokens/' + token, { cache: 'no-store', signal: t.signal });
        t.clear();
        var j = await r.json();
        var pairs = (j && j.pairs) || [];
        for (var i = 0; i < pairs.length && i < 10; i++) if (pairs[i] && pairs[i].pairAddress) out2.push(String(pairs[i].pairAddress).toLowerCase());
      } catch (e) {}
      return out2;
    }
    async function isPoolW(urls, a) {
      try {
        var t0 = await callW(urls, a, '0x0dfe1681');
        var t1 = await callW(urls, a, '0xd21220a7');
        return !!(t0 && t0 !== '0x' && t0.length >= 66 && t1 && t1 !== '0x' && t1.length >= 66);
      } catch (e) { return false; }
    }
    function padW(a) { return String(a).replace(/^0x/, '').padStart(64, '0'); }
    var BSC_BAL_RPCS = ['https://bsc.api.pocket.network'];

    // NodeReal top holders (BSC, keyless public endpoint).
    if (Number(chainId) === 56) {
      try {
        var details = null;
        for (var na = 0; na < 2 && !details; na++) {
          try {
            var tn = withTimeout(9000);
            var nr = await fetch('https://bsc-mainnet.nodereal.io/v1/64a9df0874fb4a93b9d0a3849de012d3', { method: 'POST', signal: tn.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'nr_getTokenHolders', params: [token, '0x1e', '', '0x1e'] }) });
            tn.clear();
            var nj = await nr.json().catch(function () { return null; });
            if (nj && nj.result && Array.isArray(nj.result.details) && nj.result.details.length) { details = nj.result.details; break; }
            out.notes.push('holders:nodereal_fail:' + ((nj && nj.error && (nj.error.code || nj.error.message)) || nr.status));
          } catch (e) { out.notes.push('holders:nodereal_err'); }
          await sleep(800);
        }
        if (details) {
          var nrp = chainRpcs().concat(BSC_BAL_RPCS);
          var nsup = await supplyW(nrp);
          if (nsup) {
            var nlp = {};
            (await dexPairsW()).forEach(function (a) { nlp[a] = 1; });
            var nrows = [];
            for (var di = 0; di < details.length; di++) {
              var da = String(details[di].accountAddress || '').toLowerCase();
              if (!da) continue;
              var db = 0n; try { db = BigInt(String(details[di].tokenBalance || '0x0')); } catch (e) { continue; }
              if (db <= 0n) continue;
              nrows.push({ addr: da, pct: Number((db * 1000000n) / nsup) / 10000 });
            }
            nrows.sort(function (x, y) { return y.pct - x.pct; });
            var nkept = [];
            for (var ri = 0; ri < nrows.length; ri++) {
              var row = nrows[ri];
              if (burn[row.addr] || /dead$/i.test(row.addr)) continue;
              if (!nlp[row.addr] && (await isPoolW(nrp, row.addr))) nlp[row.addr] = 1;
              if (nlp[row.addr]) continue;
              nkept.push(row.pct);
              if (nkept.length >= 10) break;
            }
            if (nkept.length) {
              out.counted = nkept.length;
              out.pct = nkept.reduce(function (s2, x) { return s2 + x; }, 0);
              out.source = 'nodereal';
              out.complete = true; out.incomplete = false;
              return out;
            }
            out.notes.push('holders:nodereal_empty');
          } else out.notes.push('holders:nodereal_supply_fail');
        }
      } catch (e) { out.notes.push('holders:nodereal_err'); }
    }

    // Binplorer top holders (BSC, public freekey).
    if (Number(chainId) === 56) {
      try {
        var bj = null;
        for (var ba = 0; ba < 3 && !bj; ba++) {
          try {
            var tb = withTimeout(8000);
            var br = await fetch('https://api.binplorer.com/getTopTokenHolders/' + token + '?apiKey=freekey&limit=30', { cache: 'no-store', signal: tb.signal });
            tb.clear();
            var bjj = await br.json().catch(function () { return null; });
            if (bjj && Array.isArray(bjj.holders) && bjj.holders.length) { bj = bjj; break; }
            if (bjj && bjj.error && Number(bjj.error.code) === 150) { out.notes.push('holders:binplorer_not_token'); break; }
            out.notes.push('holders:binplorer_fail:' + ((bjj && bjj.error && bjj.error.code) || br.status || 'err'));
          } catch (e) { out.notes.push('holders:binplorer_err'); }
          await sleep(700 * (ba + 1));
        }
        if (bj) {
          var brp = chainRpcs().concat(BSC_BAL_RPCS);
          var bsup = await supplyW(brp);
          var blp = {};
          (await dexPairsW()).forEach(function (a) { blp[a] = 1; });
          var brows = [];
          for (var hi = 0; hi < bj.holders.length; hi++) {
            var h = bj.holders[hi];
            var ha2 = String(h.address || '').toLowerCase();
            if (!ha2) continue;
            var hp = null;
            if (bsup && h.rawBalance != null) { try { hp = Number((BigInt(String(h.rawBalance)) * 1000000n) / bsup) / 10000; } catch (e) { hp = null; } }
            if (hp == null) hp = Number(h.share);
            if (!Number.isFinite(hp)) continue;
            brows.push({ addr: ha2, pct: hp });
          }
          brows.sort(function (x, y) { return y.pct - x.pct; });
          var bkept = [];
          for (var bi2 = 0; bi2 < brows.length; bi2++) {
            var brow = brows[bi2];
            if (burn[brow.addr] || /dead$/i.test(brow.addr)) continue;
            if (!blp[brow.addr] && (await isPoolW(brp, brow.addr))) blp[brow.addr] = 1;
            if (blp[brow.addr]) continue;
            bkept.push(brow.pct);
            if (bkept.length >= 10) break;
          }
          if (bkept.length) {
            out.counted = bkept.length;
            out.pct = bkept.reduce(function (s2, x) { return s2 + x; }, 0);
            out.source = 'binplorer';
            out.complete = true; out.incomplete = false;
            return out;
          }
          out.notes.push('holders:binplorer_empty');
        }
      } catch (e) { out.notes.push('holders:binplorer_err'); }
    }

    // On-chain full-history Transfer scan (creation -> latest), same rules as the server.
    // complete only if every range was read, balances were read, and rebuilt balances add up to totalSupply.
    try {
      var HIST_LOG = {
        1: ['https://eth.api.pocket.network'],
        56: ['https://bsc.api.pocket.network'],
        8453: ['https://base.gateway.tenderly.co', 'https://base-rpc.publicnode.com', 'https://base.api.pocket.network'],
        57073: ['https://ink.drpc.org', 'https://rpc-gel.inkonchain.com', 'https://ink-rpc.publicnode.com'],
        196: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com']
      };
      var HIST_STATE = {
        8453: ['https://base.gateway.tenderly.co', 'https://base.api.pocket.network'],
        56: ['https://bsc.api.pocket.network', 'https://bsc-mainnet.public.blastapi.io', 'https://api.zan.top/bsc-mainnet']
      };
      var live = chainRpcs();
      var hist = HIST_LOG[Number(chainId)] || live;
      if (!hist.length) { out.notes.push('holders:rpc_missing'); out.incomplete = true; return out; }
      var deadline = Date.now() + (Number(chainId) === 56 ? 100000 : 70000);
      var supply = await supplyW(live.length ? live : hist);
      if (!supply) { out.notes.push('holders:supply_fail'); out.incomplete = true; return out; }
      var bnr = await rpcAnyW(hist, 'eth_blockNumber', [], deadline);
      if (!bnr.ok) { out.notes.push('holders:blocknum_fail'); out.incomplete = true; return out; }
      var latest = BigInt(bnr.result);
      var stateRpcs = (HIST_STATE[Number(chainId)] || []).concat(hist).filter(function (u, i, arr) { return arr.indexOf(u) === i; });
      // creation block: binary search on historical eth_getCode
      var created = null;
      var first = await rpcAnyW(stateRpcs, 'eth_getCode', [token, '0x' + latest.toString(16)], deadline);
      if (first.ok) {
        var lo = 1n, hi = latest, okSearch = true;
        while (lo < hi) {
          var mid = (lo + hi) / 2n;
          var rc = await rpcAnyW(stateRpcs, 'eth_getCode', [token, '0x' + mid.toString(16)], deadline);
          if (!rc.ok) { okSearch = false; break; }
          if (rc.result && rc.result !== '0x') hi = mid; else lo = mid + 1n;
        }
        if (okSearch) created = lo;
      }
      if (created == null) { out.notes.push('holders:creation_fail'); out.incomplete = true; return out; }
      var lp = {};
      (await dexPairsW()).forEach(function (a) { lp[a] = 1; });
      var cands = {};
      Object.keys(lp).forEach(function (a) { cands[a] = 1; });
      var recon = {};
      var ZERO = '0x0000000000000000000000000000000000000000';
      var TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
      var chunk = Number(chainId) === 56 ? 5000n : 10000n;
      var ranges = [];
      for (var s0 = created; s0 <= latest; s0 += chunk) ranges.push([s0, s0 + chunk - 1n > latest ? latest : s0 + chunk - 1n]);
      var logsN = 0, failedChunks = 0, chunks = 0, scannedAll = true;
      async function fetchRange(s1, e1) {
        for (var a = 0; a < 5; a++) {
          var lastErr = '', resized = null;
          for (var ui = 0; ui < hist.length; ui++) {
            if (Date.now() > deadline) return null;
            var r = await rpcOnceW(hist[ui], 'eth_getLogs', [{ fromBlock: '0x' + s1.toString(16), toBlock: '0x' + e1.toString(16), address: token, topics: [TRANSFER] }], 15000);
            if (r.ok) return Array.isArray(r.result) ? r.result : [];
            lastErr = r.err || '';
            var m = /maximum (\d+)/i.exec(lastErr) || /up to a (\d+) bloc/i.exec(lastErr);
            if (m && BigInt(m[1]) >= 1n && BigInt(m[1]) < e1 - s1 + 1n) { resized = BigInt(m[1]); break; }
            if (/range|too large|more than|limit exceeded/i.test(lastErr) && !/rate/i.test(lastErr) && e1 - s1 + 1n > 100n) { resized = (e1 - s1 + 1n) / 2n; break; }
          }
          if (resized) return { resize: resized };
          await sleep(1200 * (a + 1));
        }
        return null;
      }
      async function scanRange(s1, e1, depth) {
        var res = await fetchRange(s1, e1);
        if (res && !Array.isArray(res) && res.resize) {
          if (depth > 12) { chunks++; failedChunks++; return; }
          var step = res.resize;
          for (var x = s1; x <= e1; x += step) {
            if (Date.now() > deadline) { scannedAll = false; return; }
            await scanRange(x, x + step - 1n > e1 ? e1 : x + step - 1n, depth + 1);
          }
          return;
        }
        chunks++;
        if (!res) { failedChunks++; return; }
        logsN += res.length;
        for (var li = 0; li < res.length; li++) {
          var lg = res[li];
          if (!lg.topics || lg.topics.length < 3) continue;
          var lf = ('0x' + String(lg.topics[1]).slice(-40)).toLowerCase();
          var lt = ('0x' + String(lg.topics[2]).slice(-40)).toLowerCase();
          cands[lf] = 1; cands[lt] = 1;
          var lv = 0n;
          try { lv = lg.data && lg.data !== '0x' ? BigInt(lg.data) : 0n; } catch (e) { lv = 0n; }
          if (lf !== ZERO) recon[lf] = (recon[lf] || 0n) - lv;
          if (lt !== ZERO) recon[lt] = (recon[lt] || 0n) + lv;
        }
      }
      var nextRange = 0;
      async function worker() {
        while (nextRange < ranges.length) {
          if (Date.now() > deadline) { scannedAll = false; return; }
          var idx = nextRange++;
          await scanRange(ranges[idx][0], ranges[idx][1], 0);
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()]);
      var covered = scannedAll && failedChunks === 0;
      out.notes.push('holders:chain_scan from=' + created + ' chunks=' + chunks + ' failed=' + failedChunks + ' logs=' + logsN + ' cands=' + Object.keys(cands).length + (covered ? ' complete' : ' partial'));
      var balRpcs = live.concat(hist).filter(function (u, i, arr) { return arr.indexOf(u) === i; });
      var ranked = Object.keys(recon).filter(function (a) { return recon[a] > 0n && !burn[a]; }).sort(function (x, y) { return recon[x] < recon[y] ? 1 : -1; });
      var leaders = Object.keys(lp).concat(ranked.slice(0, 60)).filter(function (u, i, arr) { return arr.indexOf(u) === i; });
      var bals = [];
      var balFails = 0;
      async function batchBalances(url, holders) {
        var t = withTimeout(15000);
        try {
          var res = await fetch(url, { method: 'POST', signal: t.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(holders.map(function (hh, i) { return { jsonrpc: '2.0', id: i, method: 'eth_call', params: [{ to: token, data: '0x70a08231' + padW(hh) }, 'latest'] }; })) });
          var j = JSON.parse(await res.text());
          if (!Array.isArray(j)) return null;
          var o = new Array(holders.length).fill(undefined);
          for (var k = 0; k < j.length; k++) {
            var item = j[k];
            if (!item || item.error || typeof item.id !== 'number') continue;
            try { o[item.id] = item.result && item.result !== '0x' ? BigInt(item.result) : 0n; } catch (e) {}
          }
          return o;
        } catch (e) { return null; } finally { t.clear(); }
      }
      for (var i0 = 0; i0 < leaders.length; i0 += 40) {
        var batch = leaders.slice(i0, i0 + 40);
        var got = null;
        for (var bu = 0; bu < balRpcs.length; bu++) {
          got = await batchBalances(balRpcs[bu], batch);
          if (got && got.some(function (x) { return x !== undefined; })) break;
          got = null;
        }
        for (var k2 = 0; k2 < batch.length; k2++) {
          var bal = got ? got[k2] : undefined;
          if (bal === undefined) {
            var rb = await rpcAnyW(balRpcs, 'eth_call', [{ to: token, data: '0x70a08231' + padW(batch[k2]) }, 'latest'], Date.now() + 12000, 2);
            if (rb.ok) { try { bal = rb.result && rb.result !== '0x' ? BigInt(rb.result) : 0n; } catch (e) { bal = undefined; } }
          }
          if (bal === undefined) { balFails++; continue; }
          if (bal > 0n) bals.push({ addr: batch[k2], bal: bal });
        }
      }
      out.notes.push('holders:candidates=' + Object.keys(cands).length + ' leaders_checked=' + leaders.length);
      bals.sort(function (a, b) { return a.bal < b.bal ? 1 : -1; });
      for (var ti = 0; ti < Math.min(15, bals.length); ti++) {
        if (lp[bals[ti].addr]) continue;
        if (await isPoolW(balRpcs, bals[ti].addr)) lp[bals[ti].addr] = 1;
      }
      var kept3 = [];
      for (var ki = 0; ki < bals.length; ki++) {
        var rw = bals[ki];
        if (burn[rw.addr] || /dead$/i.test(rw.addr) || lp[rw.addr]) continue;
        var pc = Number((rw.bal * 1000000n) / supply) / 10000;
        if (!Number.isFinite(pc) || pc <= 0) continue;
        kept3.push(pc);
        if (kept3.length >= 10) break;
      }
      if (balFails > 0) out.notes.push('holders:balance_fail=' + balFails);
      var reconSum = 0n;
      Object.keys(recon).forEach(function (a) { if (recon[a] > 0n) reconSum += recon[a]; });
      var reconDiff = reconSum > supply ? reconSum - supply : supply - reconSum;
      var supplyMismatch = covered && reconDiff * 200n > supply;
      if (supplyMismatch) out.notes.push('holders:recon_supply_mismatch=' + (Number((reconSum * 10000n) / supply) / 100).toFixed(2) + '%');
      if (!kept3.length) { out.notes.push('holders:chain_empty'); out.incomplete = true; return out; }
      out.counted = kept3.length;
      out.pct = kept3.reduce(function (s2, x) { return s2 + x; }, 0);
      out.source = 'chain';
      out.complete = covered && balFails === 0 && !supplyMismatch;
      out.incomplete = !out.complete;
      return out;
    } catch (e) { out.notes.push('holders:chain_err'); }
    out.incomplete = true;
    return out;
  }
  async function isUnrenouncedToken(chainId, addr, rpcs) {
    if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return false;
    if (!(chainId === 1 || chainId === 56 || chainId === 8453 || chainId === 196 || chainId === 57073)) return false;
    var key = hpKey(chainId, addr);
    var cached = unrenounceCache[key];
    if (unrenounceCacheFresh(cached)) return !!cached.unrenounced;
    var list = (rpcs && rpcs.length) ? rpcs : [];
    if (!list.length) {
      try {
        var ck = Object.keys(CHAINS || {});
        for (var ci = 0; ci < ck.length; ci++) {
          var cc = CHAINS[ck[ci]];
          if (cc && cc.chainId === chainId && cc.rpcs) { list = cc.rpcs; break; }
        }
      } catch (e) {}
    }
    var chainKind = 'unknown';
    var chainOwner = null;
    for (var i = 0; i < list.length; i++) {
      try {
        var raw = await call([list[i]], addr, '0x8da5cb5b');
        if (raw == null || raw === '0x') { chainKind = 'empty'; break; }
        if (typeof raw === 'string' && raw.length >= 66) {
          chainOwner = ('0x' + raw.slice(-40)).toLowerCase();
          chainKind = isZeroOwner(chainOwner) ? 'zero' : 'owner';
          break;
        }
      } catch (e) {}
    }
    if (chainKind === 'owner') {
      rememberUnrenounced(chainId, addr, true, 'owner():' + chainOwner, 30 * 24 * 3600 * 1000);
      return true;
    }
    if (chainKind === 'zero') {
      rememberUnrenounced(chainId, addr, false, 'owner():zero', 6 * 3600 * 1000);
      return false;
    }
    if (chainId === 1 || chainId === 56 || chainId === 8453) {
      try {
        var ctrl2 = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer2 = ctrl2 ? setTimeout(function () { try { ctrl2.abort(); } catch (e) {} }, 4500) : null;
        var r2 = await fetch('https://api.gopluslabs.io/api/v1/token_security/' + chainId + '?contract_addresses=' + addr.toLowerCase(), ctrl2 ? { signal: ctrl2.signal } : undefined);
        if (timer2) clearTimeout(timer2);
        if (r2 && r2.ok) {
          var j2 = await r2.json();
          if (j2 && Number(j2.code) === 1) {
            var info2 = (j2.result && (j2.result[addr.toLowerCase()] || j2.result[addr])) || null;
            if (!info2 && j2.result) {
              var vals2 = Object.keys(j2.result);
              if (vals2.length === 1) info2 = j2.result[vals2[0]];
            }
            if (info2 && Object.prototype.hasOwnProperty.call(info2, 'owner_address')) {
              var owner = String(info2.owner_address || '').toLowerCase();
              if (!isZeroOwner(owner)) {
                rememberUnrenounced(chainId, addr, true, 'goplus:' + owner, 30 * 24 * 3600 * 1000);
                return true;
              }
              rememberUnrenounced(chainId, addr, false, 'goplus:zero', 6 * 3600 * 1000);
              return false;
            }
          }
        }
      } catch (e) {}
    }
    rememberUnrenounced(chainId, addr, false, 'unknown', 5 * 60 * 1000);
    return false;
  }
  async function isBlockedToken(chainId, addr, rpcs) {
    var sec = await getTokenSecurityLive(chainId, addr, rpcs);
    if (!sec.holderConcentrated && sec.holderTop10Pct == null && !sec.holderUnconfirmed) {
      try {
        var limH = (Number(chainId) === 57073) ? HOLDER_TOP10_LIMIT_INK : HOLDER_TOP10_LIMIT;
        var hh = await fetchTop10HolderPctLive(chainId, addr, rpcs);
        if (hh.notes && hh.notes.length) sec.notes = (sec.notes || []).concat(hh.notes);
        if (hh.pct != null && hh.counted > 0) {
          sec.holderTop10Pct = hh.pct;
          sec.notes.push('holders:top10=' + hh.pct.toFixed(2) + '%/' + limH + '%@' + (hh.source || '?'));
          if (hh.pct > limH) { sec.holderConcentrated = true; sec.notes.push('holders:concentrated'); }
          else if (hh.incomplete) {
            // Partial scan can miss early whales: a low value is not proof of "not concentrated".
            sec.holderUnconfirmed = true;
            sec.notes.push('holders:incomplete_below_limit_fail_closed');
          }
        } else {
          sec.holderUnconfirmed = true;
          sec.notes.push('holders:unconfirmed_fail_closed');
        }
      } catch (e) {
        sec.holderUnconfirmed = true;
        sec.notes.push('holders:err_fail_closed');
      }
    }
    if (sec.honeypot) return { blocked: true, reason: 'honeypot', security: sec };
    if (sec.unrenouncedConfirmed && sec.unrenounced) return { blocked: true, reason: 'unrenounced', security: sec };
    if (sec.highTax) return { blocked: true, reason: 'high_tax', security: sec };
    if (sec.holderConcentrated) return { blocked: true, reason: 'holder_concentration', security: sec };
    if (sec.holderUnconfirmed) return { blocked: true, reason: 'holder_unconfirmed', security: sec };
    if (!sec.taxConfirmed || !sec.honeypotConfirmed) return { blocked: true, reason: 'security_unconfirmed', security: sec };
    return { blocked: false, reason: null, security: sec };
  }
  function cachedBlocked(chainId, addr) {
    return cachedHoneypot(chainId, addr) || cachedUnrenounced(chainId, addr);
  }
  function dropHoneypotAlerts(chain, addr) {

    if (!addr) return;
    liveAlerts = liveAlerts.filter(function (a) {
      return !(a && a.chain === chain && a.kind === 'TOKEN' && a.contract && String(a.contract).toLowerCase() === String(addr).toLowerCase());
    });
    alertHistory = alertHistory.filter(function (a) {
      return !(a && a.chain === chain && a.kind === 'TOKEN' && a.contract && String(a.contract).toLowerCase() === String(addr).toLowerCase());
    });
  }
  var alertHpBusy = false;
  function recheckStoredTokenAlerts() {
    if (alertHpBusy) return;
    var pending = [];
    var seen = {};
    liveAlerts.forEach(function (a) {
      if (!a || a.kind !== 'TOKEN' || !a.contract) return;
      var chainId = CHAINS[a.chain] && CHAINS[a.chain].chainId;
      if (!chainId) return;
      var key = a.chain + '|' + String(a.contract).toLowerCase();
      if (seen[key]) return;
      seen[key] = 1;
      if (cachedHoneypot(chainId, a.contract)) {
        pending.push({ chain: a.chain, chainId: chainId, addr: a.contract, known: true });
        return;
      }
      var ent = honeypotCache[hpKey(chainId, a.contract)];
      if (honeypotCacheFresh(ent)) return;
      pending.push({ chain: a.chain, chainId: chainId, addr: a.contract, known: false });
    });
    if (!pending.length) return;
    alertHpBusy = true;
    var changed = false;
    pending.filter(function (x) { return x.known; }).forEach(function (x) {
      dropHoneypotAlerts(x.chain, x.addr);
      changed = true;
    });
    var rest = pending.filter(function (x) { return !x.known; }).slice(0, 3);
    Promise.all(rest.map(function (x) {
      return isHoneypotToken(x.chainId, x.addr).then(function (hp) {
        if (!hp) return;
        dropHoneypotAlerts(x.chain, x.addr);
        changed = true;
      }).catch(function () {});
    })).then(function () {
      alertHpBusy = false;
      if (!changed) return;
      saveState();
      try { render(); } catch (e) {}
    }).catch(function () { alertHpBusy = false; });
  }
  function isCopyableCa(addr) {
    if (!addr) return false;
    if (/^0x[a-fA-F0-9]{40}$/.test(addr)) return true;
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr) && addr.indexOf(':') < 0) return true;
    return false;
  }

  function fetchTimeout(url, opts, ms) {
    opts = opts || {};
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (ctrl) {
      opts = Object.assign({}, opts, { signal: ctrl.signal });
      timer = setTimeout(function () { ctrl.abort(); }, ms || 8000);
    }
    return fetch(url, opts).finally(function () { if (timer) clearTimeout(timer); });
  }
  async function rpc(urls, method, params) {
    var last;
    for (var round = 0; round < 2; round++) {
      for (var i = 0; i < urls.length; i++) {
        try {
          var r = await fetchTimeout(urls[i], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }) }, 8000);
          if (!r.ok) throw new Error(urls[i] + ' HTTP ' + r.status);
          var j = await r.json();
          if (j.error) throw new Error(JSON.stringify(j.error));
          return j.result;
        } catch (e) { last = e; }
      }
    }
    throw last || new Error('rpc failed');
  }
  function hx(h) { return parseInt(h || '0x0', 16); }

  async function readBTC() {
    var urls = [
      'https://mempool.space/api/v1/fees/recommended',
      'https://mempool.emzy.de/api/v1/fees/recommended'
    ];
    var last;
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetchTimeout(urls[i], { cache: 'no-store' }, 8000);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var f = await r.json();
        if (f && f.fastestFee != null && isFinite(Number(f.fastestFee))) {
          return { gas: Number(f.fastestFee), halfHourFee: Number(f.halfHourFee) };
        }
        throw new Error('BTC 费率格式不对');
      } catch (e) { last = e; }
    }
    try {
      var b = await fetchTimeout('https://blockstream.info/api/fee-estimates', { cache: 'no-store' }, 8000);
      if (!b.ok) throw new Error('blockstream HTTP ' + b.status);
      var est = await b.json();
      var fast = Number(est['1']);
      if (!isFinite(fast)) throw new Error('blockstream 费率缺失');
      return { gas: fast, halfHourFee: Number(est['3'] != null ? est['3'] : fast) };
    } catch (e) { last = e; }
    throw last || new Error('BTC 费率读取失败');
  }
  async function readEVM(k) {
    var c = CHAINS[k];
    var gp = await rpc(c.rpcs, 'eth_gasPrice', []);
    var b = await rpc(c.rpcs, 'eth_getBlockByNumber', ['latest', false]);
    return { gas: hx(gp) / 1e9, baseFee: b.baseFeePerGas ? hx(b.baseFeePerGas) / 1e9 : null, util: hx(b.gasUsed) / hx(b.gasLimit), block: hx(b.number), txCount: b.transactions.length };
  }
  function pct(a, p) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.min(b.length - 1, Math.floor(p / 100 * b.length))]; }
  var SOL_INFRA = { '11111111111111111111111111111111': 1, 'ComputeBudget111111111111111111111111111111': 1, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA': 1, 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb': 1, 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL': 1, 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr': 1, 'Vote111111111111111111111111111111111111111': 1 };
  var METAPLEX_CORE = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d';
  var SOL_KNOWN = { '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'pump.fun', 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': 'PumpSwap', 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4': 'Jupiter v6', '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4', 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK': 'Raydium CLMM', 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': 'Orca Whirlpool', 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo': 'Meteora DLMM' };
  SOL_KNOWN[METAPLEX_CORE] = 'Metaplex Core';
  var B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function b58decode(str) {
    if (!str) return [];
    var bytes = [0];
    for (var i = 0; i < str.length; i++) {
      var val = B58.indexOf(str.charAt(i));
      if (val < 0) return [];
      var carry = val;
      for (var j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 255; carry >>= 8; }
      while (carry > 0) { bytes.push(carry & 255); carry >>= 8; }
    }
    var zeros = 0;
    for (var z = 0; z < str.length && str.charAt(z) === '1'; z++) zeros++;
    var out = new Array(zeros + bytes.length);
    for (var k = 0; k < zeros; k++) out[k] = 0;
    for (var m = 0; m < bytes.length; m++) out[out.length - 1 - m] = bytes[m];
    return out;
  }
  function solKeyOf(k) { return typeof k === 'string' ? k : (k && k.pubkey); }
  function solResolveKeys(msg, meta) {
    var base = (msg.accountKeys || []).map(solKeyOf).filter(Boolean);
    var loaded = meta && meta.loadedAddresses ? meta.loadedAddresses : null;
    if (!loaded) return base;
    return base.concat((loaded.writable || []).map(solKeyOf).filter(Boolean), (loaded.readonly || []).map(solKeyOf).filter(Boolean));
  }
  function coreCollectionFromIx(keys, ix) {
    if (!ix || !ix.accounts || ix.accounts.length < 2) return null;
    var bytes = typeof ix.data === 'string' ? b58decode(ix.data) : [];
    var disc = bytes.length ? bytes[0] : null;
    if (disc !== 0 && disc !== 20) return null;
    var coll = keys[ix.accounts[1]];
    if (!coll || coll === METAPLEX_CORE || coll === '11111111111111111111111111111111') return null;
    return coll;
  }
  function selectSolCandidates(programs, coreCollections) {
    var list = (programs || []).filter(function (p) { return p && !SOL_INFRA[p.program]; });
    var byPrio = list.slice().sort(function (a, b) { return (b.prio || 0) - (a.prio || 0) || (b.txCount || 0) - (a.txCount || 0); });
    var top3 = byPrio.slice(0, 3);
    var topSet = {};
    top3.forEach(function (p) { topSet[p.program] = 1; });
    function signerN(p) { return Object.keys(p.signers || {}).length; }
    var extras = list.filter(function (p) {
      if (!p.program || topSet[p.program] || p.program === METAPLEX_CORE) return false;
      return signerN(p) >= 10 && (p.txCount || 0) >= 8;
    }).sort(function (a, b) { return signerN(b) - signerN(a) || (b.txCount || 0) - (a.txCount || 0); }).slice(0, 5);
    var collKeep = (coreCollections || []).filter(function (c) {
      return c && c.collection && (signerN(c) >= 3 || (c.txCount || 0) >= 3);
    }).sort(function (a, b) { return signerN(b) - signerN(a) || (b.txCount || 0) - (a.txCount || 0); }).slice(0, 8).map(function (c) {
      return { program: c.collection, txCount: c.txCount || 0, prio: c.prio || 0, signers: c.signers || {}, known: 'Metaplex Core 合集', coreCollection: true };
    });
    var haveColl = collKeep.length > 0;
    var out = [], seen = {};
    top3.concat(extras).forEach(function (p) {
      if (!p.program || seen[p.program]) return;
      if (haveColl && p.program === METAPLEX_CORE) return;
      seen[p.program] = 1; out.push(p);
    });
    collKeep.forEach(function (c) { if (seen[c.program]) return; seen[c.program] = 1; out.push(c); });
    return out;
  }
  async function readSOL(opts) {
    var needFull = !!(opts && opts.full);
    // When not tracking we only need priority-fee samples for spike detection.
    // One recent block is enough for that; tracking still reads two full blocks for programs.
    var wantBlocks = needFull ? 2 : 1;
    var slot = await rpc(CHAINS.SOL.rpcs, 'getSlot', [{ commitment: 'confirmed' }]);
    var prios = [], prog = {}, colls = {}, got = 0, s = slot - 3, tries = 0;
    while (got < wantBlocks && tries < 8) {
      tries++;
      var b = null;
      try { b = await rpc(CHAINS.SOL.rpcs, 'getBlock', [s, { encoding: 'json', transactionDetails: 'full', rewards: false, maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]); } catch (e) { b = null; }
      s--;
      if (!b || !b.transactions) continue;
      got++;
      b.transactions.forEach(function (tx) {
        var meta = tx.meta || {}, msg = (tx.transaction && tx.transaction.message) || {};
        var nsig = msg.header ? msg.header.numRequiredSignatures : ((tx.transaction && tx.transaction.signatures && tx.transaction.signatures.length) || 1);
        var prio = Math.max(0, (meta.fee || 0) - 5000 * nsig);
        prios.push(prio);
        if (!needFull) return;
        if (meta.err) return;
        var keys = solResolveKeys(msg, meta), set = {};
        var allIxs = (msg.instructions || []).slice();
        (meta.innerInstructions || []).forEach(function (inner) {
          (inner.instructions || []).forEach(function (ix) { allIxs.push(ix); });
        });
        allIxs.forEach(function (ix) {
          var kk = keys[ix.programIdIndex];
          if (!kk) return;
          set[kk] = 1;
          if (kk === METAPLEX_CORE) {
            var coll = coreCollectionFromIx(keys, ix);
            if (coll) {
              var cst = colls[coll] || { collection: coll, txCount: 0, prio: 0, signers: {} };
              cst.txCount++; cst.prio += prio;
              if (keys[0]) cst.signers[keys[0]] = 1;
              colls[coll] = cst;
            }
          }
        });
        Object.keys(set).forEach(function (p) {
          var st = prog[p] || { program: p, txCount: 0, prio: 0, signers: {} };
          st.txCount++; st.prio += prio; prog[p] = st;
          if (keys[0]) st.signers[keys[0]] = 1;
        });
      });
    }
    if (!got) throw new Error('Solana 区块读取失败');
    var programs = needFull ? Object.keys(prog).map(function (p) { return prog[p]; }).sort(function (a, b) { return b.prio - a.prio; }) : null;
    var coreCollections = needFull ? Object.keys(colls).map(function (c) { return colls[c]; }) : null;
    return { gas: pct(prios, 90), median: pct(prios, 50), programs: programs, coreCollections: coreCollections, light: !needFull };
  }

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
    if (k === 'BTC') return detectSpike(r.gas, gases, { minAbs: 3, ratio: 2.5, absDelta: 2 });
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
      var g = detectSpike(r.gas, gases, { minAbs: 0.028, ratio: 1.6, absDelta: 0.01 });
      var ua = false, ur = '';
      if (utils.length >= 4) {
        var mu = median(utils);
        if (r.util >= 0.020 && r.util >= mu * 2.0) { ua = true; ur = '区块利用率异动（基线 ' + fmtNum(mu) + ' → 当前 ' + fmtNum(r.util) + '）'; }
        else if (r.util >= 0.04) { ua = true; ur = '区块利用率偏高 ' + fmtNum(r.util); }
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
        // Ink new-chain: higher sensitivity. Before 0.01/2.5/0.02; after 0.005/1.8/0.008.
    if (k === 'INK') {
      var s3 = detectSpike(r.gas, gases, { minAbs: 0.0012, ratio: 1.5, absDelta: 0.0003 });
      if (r.util >= 0.7 && utils.length >= 4 && r.util > median(utils) + 0.15) { s3.anomaly = true; s3.reason = (s3.reason !== '未触发阈值' && s3.reason.indexOf('样本不足') < 0 ? s3.reason + '；' : '') + '区块利用率飙高'; }
      return s3;
    }
    if (k === 'SOL') return detectSpike(r.gas || 0, gases, { minAbs: 20000, ratio: 3, absDelta: 50000 });
  }

  var TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  var TSINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
  var TBATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
  var ZERO = '0x' + new Array(65).join('0');
  var INFRA = {
    1: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': 'WETH' },
    8453: { '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': 'USDC (Base)', '0x4200000000000000000000000000000000000006': 'WETH (Base)' },
    196: {},
    57073: { '0x4200000000000000000000000000000000000006': 'WETH (Ink)' },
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
  function normalizeTwitter(v) {
    if (v == null) return null;
    var s = String(v).trim();
    if (!s) return null;
    if (/^@?[A-Za-z0-9_]{1,15}$/.test(s)) return 'https://x.com/' + s.replace(/^@/, '');
    if (/^https?:\/\//i.test(s)) {
      try {
        var u = new URL(s);
        if (!/(^|\.)(twitter\.com|x\.com)$/i.test(u.hostname)) return null;
        var path = u.pathname.replace(/\/+$/, '');
        var m = /^\/([A-Za-z0-9_]{1,15})$/.exec(path);
        if (m) return 'https://x.com/' + m[1];
        return null;
      } catch (e) { return null; }
    }
    return null;
  }
  function twitterOf(meta) {
    if (!meta || typeof meta !== 'object') return null;
    var keys = ['twitter', 'twitter_url', 'twitter_link', 'twitter_username', 'x', 'x_url', 'x_username'];
    for (var i = 0; i < keys.length; i++) {
      var t = normalizeTwitter(meta[keys[i]]);
      if (t) return t;
    }
    if (meta.social && typeof meta.social === 'object') {
      var t2 = normalizeTwitter(meta.social.twitter || meta.social.x);
      if (t2) return t2;
    }
    if (Array.isArray(meta.socials) || Array.isArray(meta.social_links) || Array.isArray(meta.links)) {
      var arr = meta.socials || meta.social_links || meta.links;
      for (var j = 0; j < arr.length; j++) {
        var item = arr[j];
        if (typeof item === 'string') { var t3 = normalizeTwitter(item); if (t3) return t3; }
        else if (item && typeof item === 'object') {
          var t4 = normalizeTwitter(item.url || item.href || item.link || item.value);
          if (t4) return t4;
          if (/twitter|x/i.test(String(item.name || item.type || item.platform || '')) && (item.url || item.href)) {
            var t5 = normalizeTwitter(item.url || item.href);
            if (t5) return t5;
          }
        }
      }
    }
    if (Array.isArray(meta.attributes)) {
      for (var k = 0; k < meta.attributes.length; k++) {
        var at = meta.attributes[k];
        if (!at) continue;
        if (/twitter|x\s*handle|x\s*account/i.test(String(at.trait_type || at.key || ''))) {
          var t6 = normalizeTwitter(at.value);
          if (t6) return t6;
        }
      }
    }
    return null;
  }
  async function identify(rpcs, addr) {
    var key = (rpcs[0] || '') + ':' + addr;
    if (identifyCache[key]) return identifyCache[key];
    var out = { address: addr, name: null, symbol: null, standard: null, kind: 'OTHER', totalSupply: null, maxSupply: null, website: null, twitter: null, description: null, priceToken: addr };
    var target = addr;
    var name = decodeString(await call(rpcs, addr, '0x06fdde03'));
    var sym = decodeString(await call(rpcs, addr, '0x95d89b41'));
    if (!name && !sym) {
      var t = decodeAddr(await call(rpcs, addr, '0xfc0c546a'));
      if (t && t !== addr) {
        var n2 = decodeString(await call(rpcs, t, '0x06fdde03')); var s2 = decodeString(await call(rpcs, t, '0x95d89b41'));
        if (n2 || s2) { target = t; name = n2; sym = s2; out.priceToken = t; }
      }
    }
    try {
      var implSlot = await rpc(rpcs, 'eth_getStorageAt', [addr, '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc', 'latest']);
      if (implSlot && !/^0x0+$/.test(implSlot)) {
        var impl = '0x' + implSlot.slice(-40).toLowerCase();
        if (impl !== addr) {
          var n3 = decodeString(await call(rpcs, impl, '0x06fdde03')); var s3 = decodeString(await call(rpcs, impl, '0x95d89b41'));
          if ((n3 || s3) && !name && !sym) { name = n3; sym = s3; }
          var is721i = await supports(rpcs, impl, '80ac58cd');
          var is1155i = await supports(rpcs, impl, 'd9b67a26');
          if (is721i || is1155i) { out.implementation = impl; /* keep target=proxy for storage */ }
        }
      }
    } catch (e) {}
    if (!out.implementation) {
      try {
        var code = await rpc(rpcs, 'eth_getCode', [addr, 'latest']);
        var hex = String(code || '').toLowerCase().replace(/^0x/, '');
        var mm = /363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3/.exec(hex);
        if (!mm) mm = /3d3d3d3d363d3d37363d73([0-9a-f]{40})5af43d3d93803e602a57fd5bf3/.exec(hex);
        if (!mm) mm = /3673([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3/.exec(hex);
        if (mm) {
          var impl2 = ('0x' + mm[1]).toLowerCase();
          if (impl2 !== addr) {
            out.implementation = impl2;
            if (!name && !sym) {
              var n4 = decodeString(await call(rpcs, impl2, '0x06fdde03')); var s4 = decodeString(await call(rpcs, impl2, '0x95d89b41'));
              if (n4 || s4) { name = n4; sym = s4; }
            }
          }
        }
      } catch (e) {}
    }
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
    if (out.kind === 'NFT') {
      var ms = decodeUint(await call(rpcs, target, '0xd5abeb01'));
      if (ms != null && ms > 0n && ms < 10n ** 30n) out.maxSupply = ms.toString();
    }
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
      if (!out.website && typeof m.description === 'string') {
        var dm = m.description.match(/https?:\/\/[^\s)\]"'<>]+/i);
        if (dm) {
          try {
            var du = dm[0].replace(/[.,;]+$/, '');
            if (!BAD_HOST.test(new URL(du).hostname)) out.website = du;
          } catch (e) {}
        }
      }
      var tw = twitterOf(m); if (tw && !out.twitter) out.twitter = tw;
    }
    if (!out.website) {
      for (var ui = 0; ui < uris.length; ui++) {
        var uri = uris[ui];
        if (!uri || !/^https?:\/\//i.test(uri)) continue;
        try {
          var uh = new URL(uri).hostname.replace(/^(api|metadata|meta|static|cdn|img|images)\./i, '');
          if (uh && !BAD_HOST.test(uh)) { out.website = 'https://' + uh + '/'; break; }
        } catch (e) {}
      }
    }
    identifyCache[key] = out;
    return out;
  }
  function nftMintability(maxSupply, mintedSupply) {
    var max = null, minted = null;
    try { if (maxSupply != null && maxSupply !== '') max = BigInt(maxSupply); } catch (e) { max = null; }
    try { if (mintedSupply != null && mintedSupply !== '') minted = BigInt(mintedSupply); } catch (e) { minted = null; }
    if (max == null || max <= 0n || minted == null || minted < 0n) return 'unknown';
    if (minted >= max) return 'full';
    return 'mintable';
  }
  function nftProgressPct(minted, max) {
    var m, t;
    try { m = BigInt(minted); t = BigInt(max); } catch (e) { return null; }
    if (t <= 0n || m < 0n) return null;
    for (var d = 2; d <= 6; d++) {
      var scale = 10n ** BigInt(d);
      var q = (m * 100n * scale) / t;
      var rem = (m * 100n * scale) % t;
      if (rem * 2n >= t) q += 1n;
      if (q === 0n && m > 0n && d < 6) continue;
      var str = q.toString();
      while (str.length < d + 1) str = '0' + str;
      var intp = str.slice(0, str.length - d), frac = str.slice(str.length - d).replace(/0+$/, '');
      return frac ? intp + '.' + frac : intp;
    }
    return null;
  }
  // NFT: show total (cap) and minted progress together. max = maxSupply, minted = totalSupply().
  function formatNftSupply(max, minted) {
    var t = null, m = null;
    try { if (max != null && max !== '') t = BigInt(max); } catch (e) {}
    try { if (minted != null && minted !== '') m = BigInt(minted); } catch (e) {}
    var totalTxt = t != null && t > 0n ? '总量 ' + t.toString() : '总量未知';
    var mintTxt = m != null ? '已铸造 ' + m.toString() : '已铸造未知';
    var out = totalTxt + ' · ' + mintTxt;
    if (t != null && t > 0n && m != null) {
      var pct = nftProgressPct(m, t);
      if (pct != null) out += ' · 进度 ' + pct + '%';
    }
    return out;
  }
  function supplyText(id) {
    if (!id || id.kind === 'TOKEN') return null;
    if (id.kind === 'NFT' || id.standard === 'ERC-721' || id.standard === 'ERC-1155') {
      if (!id.totalSupply && !id.maxSupply) return null;
      return formatNftSupply(id.maxSupply, id.totalSupply);
    }
    if (!id.totalSupply) return null;
    var v = BigInt(id.totalSupply);
    var t = '已铸造/当前供应 ' + v.toString();
    if (v >= 10000n && v % 10000n === 0n && v < 100000000n) t += '（' + (v / 10000n).toString() + 'W）';
    return t;
  }

  var MIN_LIQUIDITY_USD = 5000;
  var MIN_SANE_PRICE_USD = 1e-12;
  var MAX_SANE_MOVE_PCT = 1000;
  var MAX_PRICE_MISMATCH_RATIO = 3;
  var FIRST_ADDR_DELTA_NFT = 10;
  var SECOND_ADDR_DELTA_NFT = 40;
  var SECOND_ADDR_DELTA_NFT_INK = 30;
  var HOLDER_TOP10_LIMIT = 33;
  var HOLDER_TOP10_LIMIT_INK = 35;
  async function fetchTokenMarket(chainId, tokenAddr) {
    if (!tokenAddr) return { price: null, liquidityUsd: null, poolPrice: null };
    var chainMap = { 1: 'ethereum', 56: 'bsc', 8453: 'base', 196: 'xlayer', 57073: 'ink' };
    var geckoNet = { 1: 'eth', 56: 'bsc', 8453: 'base', 196: 'x-layer', 57073: 'ink' };
    var dex = null, gecko = null;
    try {
      var r = await fetch('https://api.dexscreener.com/latest/dex/tokens/' + tokenAddr, { cache: 'no-store' });
      if (r.ok) {
        var j = await r.json();
        var pairs = j.pairs || [];
        var want = chainMap[chainId];
        var bestPrice = null, bestLiq = -1, bestLiqKnown = null;
        for (var pass = 0; pass < 2; pass++) {
          for (var i = 0; i < pairs.length; i++) {
            var p = pairs[i];
            if (pass === 0 && want && p.chainId && String(p.chainId).toLowerCase() !== want && p.chainId !== String(chainId)) continue;
            var liq = p.liquidity && p.liquidity.usd != null ? Number(p.liquidity.usd) : null;
            var price = p.priceUsd != null ? Number(p.priceUsd) : NaN;
            if (!isFinite(price) || price <= 0) continue;
            var liqRank = liq != null && isFinite(liq) ? liq : -1;
            if (liqRank >= bestLiq) {
              bestLiq = liqRank;
              bestPrice = price;
              bestLiqKnown = liq != null && isFinite(liq) ? liq : null;
            }
          }
          if (bestPrice != null) break;
        }
        if (bestPrice != null) dex = { price: bestPrice, liquidityUsd: bestLiqKnown, poolPrice: bestPrice };
      }
    } catch (e) {}
    try {
      var net = geckoNet[chainId];
      if (net) {
        var addr = String(tokenAddr).toLowerCase();
        var rg = await fetch('https://api.geckoterminal.com/api/v2/simple/networks/' + net + '/token_price/' + addr, { cache: 'no-store' });
        if (rg.ok) {
          var jg = await rg.json();
          var raw = jg && jg.data && jg.data.attributes && jg.data.attributes.token_prices ? jg.data.attributes.token_prices[addr] : null;
          var gp = raw != null ? Number(raw) : NaN;
          if (isFinite(gp) && gp > 0) gecko = { price: gp, liquidityUsd: null, poolPrice: gp };
        }
      }
    } catch (e) {}
    if (dex && gecko) return { price: dex.price, liquidityUsd: dex.liquidityUsd, poolPrice: gecko.price };
    if (dex) return dex;
    if (gecko) return gecko;
    return { price: null, liquidityUsd: null, poolPrice: null };
  }
  async function fetchTokenPriceUsd(chainId, tokenAddr) {
    var m = await fetchTokenMarket(chainId, tokenAddr);
    return m.price;
  }

  // Per-chain cache of already-processed EVM blocks so tracking rounds only download new tips.
  // Window semantics stay identical: still aggregate the last c.scan blocks.
  var evmBlockCache = {};
  function mergeParticipants(dst, src) {
    if (!src) return;
    Object.keys(src).forEach(function (a) { dst[a] = 1; });
  }
  function mergeCollEntry(dstMap, addr, src) {
    var st = dstMap[addr] || { address: addr, gas: 0, n: 0, minted: 0, participants: {}, callers: {} };
    st.gas += src.gas || 0;
    st.n += src.n || 0;
    st.minted += src.minted || 0;
    mergeParticipants(st.participants, src.participants);
    if (src.callers) Object.keys(src.callers).forEach(function (c) { st.callers[c] = (st.callers[c] || 0) + src.callers[c]; });
    dstMap[addr] = st;
  }
  function mergeTargetEntry(dstMap, addr, src) {
    var ts = dstMap[addr] || { address: addr, gas: 0, n: 0, froms: {} };
    ts.gas += src.gas || 0;
    ts.n += src.n || 0;
    mergeParticipants(ts.froms, src.froms);
    dstMap[addr] = ts;
  }
  function mergeTokenEntry(dstMap, addr, src) {
    var tp = dstMap[addr] || { address: addr, gas: 0, n: 0, participants: {} };
    tp.gas += src.gas || 0;
    tp.n += src.n || 0;
    mergeParticipants(tp.participants, src.participants);
    dstMap[addr] = tp;
  }
  function processEvmBlockSlice(block, rec) {
    var coll = {}, targets = {}, tokenParts = {}, totalGas = 0;
    if (!rec) return null;
    var byHash = {};
    if (block && block.transactions) {
      block.transactions.forEach(function (t) { byHash[t.hash] = t; });
    }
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
    return { coll: coll, targets: targets, tokenParts: tokenParts, totalGas: totalGas };
  }
  async function fetchEvmBlockSlice(c, blockNum) {
    var num = '0x' + blockNum.toString(16);
    var rec;
    try {
      // Receipts already carry from/to/logs/gasUsed on public nodes; skip full tx bodies to cut traffic ~50%.
      rec = await rpc(c.rpcs, 'eth_getBlockReceipts', [num]);
    } catch (e) { return null; }
    if (!rec) return null;
    var slice = processEvmBlockSlice(null, rec);
    if (!slice) return null;
    // Rare fallback: if this node omits receipt.from, pull full block once for this height.
    var needsFrom = false;
    for (var i = 0; i < rec.length; i++) {
      if (rec[i] && rec[i].status !== '0x0' && !rec[i].from) { needsFrom = true; break; }
    }
    if (needsFrom) {
      try {
        var block = await rpc(c.rpcs, 'eth_getBlockByNumber', [num, true]);
        slice = processEvmBlockSlice(block, rec) || slice;
      } catch (e2) {}
    }
    return slice;
  }
  async function mapPool(items, concurrency, worker) {
    var out = new Array(items.length);
    var cursor = 0;
    async function run() {
      while (cursor < items.length) {
        var i = cursor++;
        out[i] = await worker(items[i], i);
      }
    }
    var n = Math.max(1, Math.min(concurrency || 4, items.length || 1));
    var jobs = [];
    for (var j = 0; j < n; j++) jobs.push(run());
    await Promise.all(jobs);
    return out;
  }
  async function scanEvmActivity(k) {
    var c = CHAINS[k];
    var latest = hx(await rpc(c.rpcs, 'eth_blockNumber', []));
    var now = Date.now();
    var windowStart = latest - c.scan + 1;
    if (windowStart < 0) windowStart = 0;
    var cache = evmBlockCache[k] || (evmBlockCache[k] = { byNum: {} });
    Object.keys(cache.byNum).forEach(function (bn) {
      if ((+bn) < windowStart || (+bn) > latest) delete cache.byNum[bn];
    });
    var missing = [];
    for (var n = windowStart; n <= latest; n++) {
      if (!cache.byNum[n]) missing.push(n);
    }
    // First tracking round still fills the whole window; later rounds only pull new tip blocks.
    if (missing.length) {
      var fetched = await mapPool(missing, 4, function (bn) { return fetchEvmBlockSlice(c, bn); });
      for (var mi = 0; mi < missing.length; mi++) {
        if (fetched[mi]) cache.byNum[missing[mi]] = fetched[mi];
      }
    }
    var coll = {}, targets = {}, tokenParts = {}, scanned = 0, totalGas = 0;
    for (var bn2 = windowStart; bn2 <= latest; bn2++) {
      var slice = cache.byNum[bn2];
      if (!slice) continue;
      scanned++;
      totalGas += slice.totalGas || 0;
      Object.keys(slice.coll || {}).forEach(function (a) { mergeCollEntry(coll, a, slice.coll[a]); });
      Object.keys(slice.targets || {}).forEach(function (a) { mergeTargetEntry(targets, a, slice.targets[a]); });
      Object.keys(slice.tokenParts || {}).forEach(function (a) { mergeTokenEntry(tokenParts, a, slice.tokenParts[a]); });
    }
    cache.latest = latest;
    cache.fetchedNew = missing.length;
    return { scanned: scanned, totalGas: totalGas, coll: coll, targets: targets, tokenParts: tokenParts, latest: latest, at: now, fetchedNew: missing.length };
  }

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
        twitter: seed.twitter || null,
        supply: seed.supply || null,
        explorer: seed.explorer || null,
        priceToken: seed.priceToken || seed.address || key,
        priceStart: null,
        priceNow: null,
        priceUnknown: true,
        priceBootstrapped: false,
        seenAddrs: {},
        baselineAddrs: null,
        discovered: false,
        checksAfterDiscover: 0,
        checksAfterFirst: 0,
        firstAlert: null,
        secondAlert: null,
        dropped: false,
        seenAt: Date.now(),
        summary: seed.summary || ''
      };
    } else {
      var p = tr.projects[key];
      if (seed.name && !p.name) p.name = seed.name;
      if (seed.mintSite && !p.mintSite) p.mintSite = seed.mintSite;
      if (seed.twitter && !p.twitter) p.twitter = seed.twitter;
      if (seed.kind) p.kind = seed.kind;
      if (seed.supply && !p.supply) p.supply = seed.supply;
      if (!p.seenAddrs) p.seenAddrs = {};
      p.seenAt = Date.now();
    }
    var out = tr.projects[key];
    if (out && !(out.mintSite && String(out.mintSite).indexOf('http') === 0)) {
      var vs = verifiedMintSite(null, out.address);
      if (vs) out.mintSite = vs;
    }
    return out;
  }

  function mergeSeen(proj, fromMap) {
    Object.keys(fromMap || {}).forEach(function (addr) {
      if (addr) proj.seenAddrs[addr] = 1;
    });
  }
  function countNewSince(seen, baseline) {
    var n = 0;
    Object.keys(seen || {}).forEach(function (a) { if (!baseline || !baseline[a]) n++; });
    return n;
  }

  // NFT / OTHER / BTC: discovery check silent; next 5 checks +30 new addrs → 1st; then next 5 +100 new → 2nd
  function evalParticipantAlerts(proj, chain) {
    var out = [];
    if (proj.dropped) return out;
    if (!proj.discovered) {
      proj.discovered = true;
      proj.baselineAddrs = Object.assign({}, proj.seenAddrs);
      proj.checksAfterDiscover = 0;
      if (proj.kind === "NFT" || proj.kind === "OTHER") {
        var firstTotal = Object.keys(proj.seenAddrs || {}).length;
        var firstNeed = (proj.kind === "NFT") ? FIRST_ADDR_DELTA_NFT : FIRST_ADDR_DELTA;
        if (firstTotal >= firstNeed) {
          proj.firstAlert = {
            t: Date.now(),
            uniqueCount: firstTotal,
            newSinceBaseline: firstTotal,
            addrs: Object.assign({}, proj.seenAddrs)
          };
          proj.checksAfterFirst = 0;
          out.push({
            n: 1,
            reason: "第一次看到时已有唯一地址 " + firstTotal + " 个（阈值 ≥" + firstNeed + "），当前累计 " + firstTotal + " 个唯一地址"
          });
        }
      }
      return out;
    }
    if (!proj.firstAlert) {
      proj.checksAfterDiscover++;
      var newSince = countNewSince(proj.seenAddrs, proj.baselineAddrs);
      var total = Object.keys(proj.seenAddrs).length;
      var needAddr = (proj.kind === "NFT") ? FIRST_ADDR_DELTA_NFT : FIRST_ADDR_DELTA; if (newSince >= needAddr) {
        proj.firstAlert = {
          t: Date.now(),
          uniqueCount: total,
          newSinceBaseline: newSince,
          addrs: Object.assign({}, proj.seenAddrs)
        };
        proj.checksAfterFirst = 0;
        out.push({
          n: 1,
          reason: '首次归因后 ' + proj.checksAfterDiscover + ' 次检测内新增唯一地址 ' + newSince + ' 个（阈值 ≥' + needAddr + '），当前累计 ' + total + ' 个唯一地址'
        });
      } else if (proj.checksAfterDiscover >= CHECK_WINDOW) {
        proj.dropped = true;
      }
    } else if (!proj.secondAlert && !proj.secondWindowClosed) {
      proj.checksAfterFirst++;
      var new2 = countNewSince(proj.seenAddrs, proj.firstAlert.addrs || {});
      var secondNeed = SECOND_ADDR_DELTA;
      if (proj.kind === 'NFT') secondNeed = (String(chain || '').toUpperCase() === 'INK' || Number(chain) === 57073) ? SECOND_ADDR_DELTA_NFT_INK : SECOND_ADDR_DELTA_NFT;
      if (proj.checksAfterFirst > CHECK_WINDOW) {
        proj.secondWindowClosed = true;
      } else if (new2 >= secondNeed) {
        proj.secondAlert = { t: Date.now(), uniqueCount: Object.keys(proj.seenAddrs).length, newSinceFirst: new2 };
        out.push({
          n: 2,
          reason: '第一次报警后 ' + proj.checksAfterFirst + ' 次检测内又新增唯一地址 ' + new2 + ' 个（阈值 ≥' + secondNeed + '），重点关注'
        });
      }
      // second window can expire without second alert; keep first alert visible
    }
    return out;
  }

  function evalTokenAlerts(proj, market) {
    var out = [];
    var price = null, liquidityUsd = null;
    if (market != null && typeof market === 'object') {
      price = market.price != null ? Number(market.price) : null;
      liquidityUsd = market.liquidityUsd != null && isFinite(Number(market.liquidityUsd)) ? Number(market.liquidityUsd) : null;
    } else if (typeof market === 'number') {
      price = market;
    }
    if (price == null || !(price > 0)) {
      proj.priceUnknown = true;
      proj.priceNow = null;
      proj.liquidityUsd = liquidityUsd;
      if (!proj.priceBootstrapped) proj.priceBootstrapped = true;
      return out;
    }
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
      if (price >= MIN_SANE_PRICE_USD) {
        proj.priceStart = price;
        proj.priceBootstrapped = true;
      }
      return out;
    }
    if (proj.priceStart < MIN_SANE_PRICE_USD) {
      proj.priceStart = price;
      return out;
    }
    function movePct(from, to) {
      if (!(from > 0) || !(to > 0)) return null;
      return (to / from - 1) * 100;
    }
    var pctFromStart = movePct(proj.priceStart, price);
    if (liquidityUsd == null || !(liquidityUsd >= MIN_LIQUIDITY_USD)) return out;
    if (!proj.firstAlert) {
      if (pctFromStart != null && pctFromStart > MAX_SANE_MOVE_PCT) {
        proj.priceStart = price;
        return out;
      }
      if (market && market.poolPrice != null && Number.isFinite(Number(market.poolPrice)) && Number(market.poolPrice) > 0) {
        var ppx = Number(market.poolPrice);
        var rx = price > ppx ? price / ppx : ppx / price;
        if (rx > MAX_PRICE_MISMATCH_RATIO) { proj.priceBogus = true; proj.priceMismatchRatio = rx; return out; }
      }
      if (price >= proj.priceStart * 1.20) {
        proj.firstAlert = { t: Date.now(), price: price, priceStart: proj.priceStart, liquidityUsd: liquidityUsd };
        var pct1 = pctFromStart.toFixed(1);
        out.push({ n: 1, reason: '相对异动开始价上涨 ' + pct1 + '%（起点 $' + fmtNum(proj.priceStart) + ' → 现价 $' + fmtNum(price) + '，阈值 ≥20%；流动性 $' + Math.round(liquidityUsd) + '）' });
      }
    } else if (!proj.secondAlert && proj.firstAlert.price) {
      var pctFromFirst = movePct(proj.firstAlert.price, price);
      if (pctFromFirst != null && pctFromFirst > MAX_SANE_MOVE_PCT) return out;
      if (!(liquidityUsd >= MIN_LIQUIDITY_USD)) return out;
      if (price >= proj.firstAlert.price * 1.30) {
        proj.secondAlert = { t: Date.now(), price: price, liquidityUsd: liquidityUsd };
        var pct2 = pctFromFirst.toFixed(1);
        out.push({ n: 2, reason: '相对第一次报警价再涨 ' + pct2 + '%（一报 $' + fmtNum(proj.firstAlert.price) + ' → 现价 $' + fmtNum(price) + '，阈值 ≥30%；流动性 $' + Math.round(liquidityUsd) + '）' });
      }
    }
    return out;
  }

  function pruneDropped(tr) {
    // 未达标的项目保留显示，但不报警。跟踪结束后项目迁入 recentShelf，避免整列突然清空。
  }

  var ALCHEMY_NFT_HOST = { ETH: 'eth-mainnet', BASE: 'base-mainnet', BSC: 'bnb-mainnet' };
  var metaLookupBusy = {};
  var metaLookupDone = {};
  function usableText(v) {
    if (v == null) return null;
    var t = String(v).trim();
    if (!t || t === 'null' || t === 'undefined') return null;
    return t;
  }
  function applyAlchemyMeta(target, meta) {
    if (!target || !meta) return false;
    var changed = false;
    var name = usableText(meta.name) || usableText(meta.openSeaMetadata && meta.openSeaMetadata.collectionName);
    if (name && !target.name) { target.name = name; changed = true; }
    if (name && (!target.project || target.project === '未找到')) { target.project = name; changed = true; }
    var os = meta.openSeaMetadata || {};
    var ext = usableText(os.externalUrl);
    if (ext && ext.indexOf('http') === 0 && !(target.mintSite && String(target.mintSite).indexOf('http') === 0)) {
      target.mintSite = ext;
      changed = true;
    }
    var tw = usableText(os.twitterUsername);
    if (tw && !(target.twitter && String(target.twitter).indexOf('http') === 0)) {
      target.twitter = tw.indexOf('http') === 0 ? tw : ('https://x.com/' + tw.replace(/^@/, ''));
      changed = true;
    }
    var slug = usableText(os.collectionSlug);
    if (slug && !(target.openSeaUrl && String(target.openSeaUrl).indexOf('http') === 0)) {
      target.openSeaUrl = 'https://opensea.io/collection/' + encodeURIComponent(slug);
      changed = true;
    }
    return changed;
  }
  function lookupContractMeta(chain, addr) {
    var host = ALCHEMY_NFT_HOST[chain];
    if (!host || !addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return;
    var key = chain + ':' + addr.toLowerCase();
    if (metaLookupDone[key] || metaLookupBusy[key]) return;
    metaLookupBusy[key] = 1;
    fetch('https://' + host + '.g.alchemy.com/nft/v3/demo/getContractMetadata?contractAddress=' + addr, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (meta) {
        metaLookupDone[key] = 1;
        if (!meta) return;
        var changed = false;
        var tr = trackers[chain];
        if (tr && tr.projects) {
          Object.keys(tr.projects).forEach(function (pk) {
            var p = tr.projects[pk];
            if (p && String(p.address || pk).toLowerCase() === addr.toLowerCase()) changed = applyAlchemyMeta(p, meta) || changed;
          });
        }
        (recentShelf[chain] || []).forEach(function (p) {
          if (p && String(p.address || p.key || '').toLowerCase() === addr.toLowerCase()) changed = applyAlchemyMeta(p, meta) || changed;
        });
        liveAlerts.forEach(function (a) {
          if (a && a.chain === chain && String(a.contract || '').toLowerCase() === addr.toLowerCase()) changed = applyAlchemyMeta(a, meta) || changed;
        });
        alertHistory.forEach(function (a) {
          if (a && a.chain === chain && String(a.contract || '').toLowerCase() === addr.toLowerCase()) changed = applyAlchemyMeta(a, meta) || changed;
        });
        if (changed) { saveState(); try { render(); } catch (e) {} }
      })
      .catch(function () {})
      .then(function () { delete metaLookupBusy[key]; });
  }
  function lookupVisibleContracts() {
    ORDER.forEach(function (k) {
      if (!ALCHEMY_NFT_HOST[k]) return;
      var tr = trackers[k];
      if (tr && tr.projects) {
        Object.keys(tr.projects).forEach(function (pk) {
          var p = tr.projects[pk];
          lookupContractMeta(k, p && (p.address || pk));
        });
      }
      (recentShelf[k] || []).forEach(function (p) { lookupContractMeta(k, p && (p.address || p.key)); });
    });
    liveAlerts.concat(alertHistory).forEach(function (a) {
      if (a && ALCHEMY_NFT_HOST[a.chain]) lookupContractMeta(a.chain, a.contract);
    });
  }


  var DEX_CHAIN = { ETH: 'ethereum', BSC: 'bsc', BASE: 'base', XLAYER: 'xlayer', SOL: 'solana', INK: 'ink' };
  function dexScreenerUrl(chain, addr) {
    var slug = DEX_CHAIN[chain];
    if (!slug || !addr) return '';
    if (chain === 'SOL') {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) return '';
      return 'https://dexscreener.com/solana/' + encodeURIComponent(addr);
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return '';
    return 'https://dexscreener.com/' + slug + '/' + addr;
  }
  function marketLinkHtml(kind, chain, addr, openSeaUrl) {
    if (kind === 'TOKEN') {
      var dex = dexScreenerUrl(chain, addr);
      if (!dex) return '';
      return ' · <span class="site"><a href="' + esc(dex) + '" target="_blank" rel="noopener">DEXSCREENER</a></span>';
    }
    if (kind === 'NFT' && openSeaUrl && String(openSeaUrl).indexOf('http') === 0) {
      return ' · <span class="site"><a href="' + esc(openSeaUrl) + '" target="_blank" rel="noopener">OPENSEA</a></span>';
    }
    return '';
  }

  function shelfKeyOf(p) {
    return String((p && (p.address || p.key)) || '').toLowerCase();
  }
  function pruneShelf(k) {
    var cutoff = Date.now() - TRACK_GRACE_MS;
    var arr = Array.isArray(recentShelf[k]) ? recentShelf[k] : [];
    arr = arr.filter(function (p) {
      if (!p) return false;
      if (p.honeypot) return false;
      return true;
    });
    arr.sort(function (a, b) { return (b.seenAt || b.shelfAt || 0) - (a.seenAt || a.shelfAt || 0); });
    recentShelf[k] = arr.slice(0, COL_MAX);
  }
  function upsertShelf(k, proj) {
    if (!proj || !k) return;
    if (proj.honeypot || (proj.kind === 'TOKEN' && cachedHoneypot((CHAINS[k] && CHAINS[k].chainId), proj.address))) return;
    applyVerifiedSite(proj, k);
    if (!Array.isArray(recentShelf[k])) recentShelf[k] = [];
    var key = shelfKeyOf(proj);
    if (!key) return;
    var copy = {
      key: proj.key || proj.address,
      address: proj.address,
      kind: proj.kind || 'OTHER',
      name: proj.name || null,
      symbol: proj.symbol || null,
      standard: proj.standard || null,
      mintSite: proj.mintSite || null,
      twitter: proj.twitter || null,
      openSeaUrl: proj.openSeaUrl || null,
      supply: proj.supply || null,
      explorer: proj.explorer || null,
      priceToken: proj.priceToken || proj.address,
      priceStart: proj.priceStart,
      priceNow: proj.priceNow,
      priceUnknown: proj.priceUnknown,
      seenAddrs: proj.seenAddrs ? Object.assign({}, proj.seenAddrs) : {},
      baselineAddrs: proj.baselineAddrs ? Object.assign({}, proj.baselineAddrs) : null,
      discovered: !!proj.discovered,
      dropped: !!proj.dropped,
      firstAlert: proj.firstAlert || null,
      honeypot: !!proj.honeypot,
      seenAt: proj.seenAt || Date.now(),
      shelfAt: Date.now()
    };
    var arr = recentShelf[k].filter(function (p) { return shelfKeyOf(p) !== key; });
    arr.unshift(copy);
    recentShelf[k] = arr;
    pruneShelf(k);
  }
  function rememberShelfFromTracker(k) {
    var tr = trackers[k];
    if (!tr || !tr.projects) return;
    Object.keys(tr.projects).forEach(function (key) {
      var p = tr.projects[key];
      if (!p) return;
      // 已报警的也留在货架。报警记录丢失时，列里还能从这里把卡片补回来。
      upsertShelf(k, p);
    });
  }
  function syncShelfWhileTracking(k) {
    var tr = trackers[k];
    if (!tr || !tr.projects) return;
    Object.keys(tr.projects).forEach(function (key) {
      var p = tr.projects[key];
      if (!p) return;
      upsertShelf(k, p);
    });
  }


  var HISTORY_MAX = 15;
  function historyKey(a) {
    return String(a.chain || '') + '|' + String(a.contract || a.project || '').toLowerCase() + '|a' + String(a.alertN || '');
  }
  function isHistoryAlert(a) {
    if (!a || !a.graded || !(a.alertN >= 1) || a.title === 'gas异常') return false;
    if (a.kind === 'TOKEN' && a.contract && cachedHoneypot((CHAINS[a.chain] && CHAINS[a.chain].chainId), a.contract)) return false;
    if (!otherAlertAllowed(a)) return false;
    return true;
  }
  function rememberAlertHistory(a) {
    if (!isHistoryAlert(a)) return;
    var key = historyKey(a);
    alertHistory = alertHistory.filter(function (x) { return historyKey(x) !== key; });
    alertHistory.unshift(a);
    alertHistory.sort(function (x, y) { return alertTime(y) - alertTime(x); });
    alertHistory = alertHistory.slice(0, HISTORY_MAX);
  }
  function syncAlertHistory() {
    liveAlerts.concat(serverAlerts).forEach(rememberAlertHistory);
    alertHistory = alertHistory.filter(isHistoryAlert);
    alertHistory.sort(function (x, y) { return alertTime(y) - alertTime(x); });
    alertHistory = alertHistory.slice(0, HISTORY_MAX);
  }
  function renderAlertHistory() {
    var box = $('historyList');
    if (!box) return;
    syncAlertHistory();
    try { localStorage.setItem('gaswatch.alertHistory', JSON.stringify(alertHistory.slice(0, HISTORY_MAX))); } catch (e) {}
    if (!alertHistory.length) {
      box.innerHTML = '<div class="empty">暂无历史警告</div>';
      return;
    }
    box.innerHTML = alertHistory.map(alertHtml).join('');
  }

  // ---- OTHER alert info gate (2026-12-31) ----
  // 「其他」报警前先查合约自己的网站 / 推特 / 项目名：标准 name/symbol、自定义 WEBSITE()/TWITTER()、
  // 运行字节码里的字符串、部署交易 input 里的字符串、Sourcify 合约名。都查不到就不显示、不播报。
  // 工厂 / 路由等基础设施名字不算有用信息。不看最近调用的 calldata（发射工厂的 calldata 里是它发射的币的资料）。
  var otherInfoCache = {};
  var otherInfoPending = {};
  var OTHER_TRACE_RPCS = { XLAYER: ['https://xlayer.drpc.org'] };
  var OTHER_INFRA_NAME = /(factory|router|entrypoint|permit2|multicall|proxy|poolmanager|pool\s*manager|aggregator|executor|dispatcher|forwarder|registry|deployer|beacon|implementation|基础设施|路由)/i;
  var OTHER_BAD_SITE = /(^|\.)(x\.com|twitter\.com|t\.me|discord\.gg|discord\.com|dexscreener\.com|geckoterminal\.com|okx\.com|oklink\.com|etherscan\.io|basescan\.org|bscscan\.com|sourcify\.dev|ipfs\.io|arweave\.net|w3\.org|github\.com|opensea\.io)$/i;
  function otherKey(chain, addr) { return String(chain || '') + ':' + String(addr || '').toLowerCase(); }
  function otherHexText(hex) {
    if (!hex || typeof hex !== 'string') return '';
    var h = hex.replace(/^0x/, '');
    var s = '';
    for (var i = 0; i + 1 < h.length; i += 2) s += String.fromCharCode(parseInt(h.substr(i, 2), 16));
    return s;
  }
  function otherCleanUrl(u) { return String(u || '').replace(/[^A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+[\s\S]*$/, '').replace(/[.,;:]+$/, ''); }
  function otherSiteFromText(s) {
    if (!s) return null;
    var re = /https?:\/\/[^\s"'<>\\]+/gi, m;
    while ((m = re.exec(s))) {
      var u = otherCleanUrl(m[0]);
      try {
        var h = new URL(u).hostname;
        if (OTHER_BAD_SITE.test(h)) continue;
        if (!/\.[a-z]{2,}$/i.test(h)) continue;
        if (/\/api\/meta\//i.test(u)) continue;
        return u;
      } catch (e) {}
    }
    return null;
  }
  function otherTwitterFromText(s) {
    if (!s) return null;
    var str = String(s).trim();
    var m = /(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/i.exec(str);
    if (m && !/^(home|share|intent|i|search)$/i.test(m[1])) return 'https://x.com/' + m[1];
    var h = /^@([A-Za-z0-9_]{1,15})$/.exec(str);
    if (h) return 'https://x.com/' + h[1];
    return null;
  }
  function otherUsefulName(n) {
    if (!n) return null;
    var c = String(n).trim();
    if (!c || c.length > 60) return null;
    if (/^(erc1967proxy|proxy|transparentupgradeableproxy|beaconproxy|initializable|contract|unknown)$/i.test(c)) return null;
    if (/^0x[0-9a-fA-F]{6,}$/.test(c) || /^未知/.test(c)) return null;
    if (/基础设施/.test(c) || OTHER_INFRA_NAME.test(c)) return null;
    if (!/[A-Za-z0-9\u4e00-\u9fff]/.test(c)) return null;
    return c;
  }
  function otherProtocolName(s) {
    if (!s) return null;
    var m = /"(?:p|tick)"\s*:\s*"([A-Za-z0-9][A-Za-z0-9._-]{1,40})"/.exec(s);
    return m ? m[1] : null;
  }
  function otherScanText(res, text, tag) {
    if (!text) return;
    if (!res.twitter) { var t = otherTwitterFromText(text); if (t) { res.twitter = t; res.why.push(tag); } }
    if (!res.site) { var s = otherSiteFromText(text); if (s) { res.site = s; res.why.push(tag); } }
    if (!res.name) { var n = otherUsefulName(otherProtocolName(text)); if (n) { res.name = n; res.why.push(tag + '-protocol'); } }
  }
  async function otherRpc(urls, method, params) {
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await fetchTimeout(urls[i], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params }) }, 8000);
        if (!r.ok) continue;
        var j = await r.json();
        if (j && j.result !== undefined) return { ok: true, result: j.result };
      } catch (e) {}
    }
    return { ok: false, result: null };
  }
  async function otherCallString(rpcs, addr, sel) {
    var r = await otherRpc(rpcs, 'eth_call', [{ to: addr, data: '0x' + sel }, 'latest']);
    if (!r.ok || !r.result || r.result === '0x') return null;
    return decodeString(r.result);
  }
  function otherFindCreate(node, addr, out) {
    if (!node || out.hit) return;
    var t = String(node.type || '').toUpperCase();
    if ((t === 'CREATE' || t === 'CREATE2') && String(node.to || '').toLowerCase() === addr) { out.hit = node.input || null; return; }
    (node.calls || []).forEach(function (c) { otherFindCreate(c, addr, out); });
  }
  async function otherCreationInputs(chain, c, addr) {
    var out = { checked: false, inputs: [] };
    try {
      var resp = await fetchTimeout('https://sourcify.dev/server/v2/contract/' + c.chainId + '/' + addr + '?fields=deployment', {}, 8000);
      if (resp.ok) {
        var sj = await resp.json();
        var h = sj && sj.deployment && sj.deployment.transactionHash;
        if (h) {
          var tx = await otherRpc(c.rpcs, 'eth_getTransactionByHash', [h]);
          if (tx.ok && tx.result && typeof tx.result.input === 'string') return { checked: true, inputs: [tx.result.input] };
        }
      }
    } catch (e) {}
    var headR = await otherRpc(c.rpcs, 'eth_blockNumber', []);
    if (!headR.ok) return out;
    var lo = 0, hi = parseInt(headR.result, 16);
    while (lo < hi) {
      var mid = Math.floor((lo + hi) / 2);
      var cc = await otherRpc(c.rpcs, 'eth_getCode', [addr, '0x' + mid.toString(16)]);
      if (!cc.ok) return out;
      if (cc.result && cc.result !== '0x') hi = mid; else lo = mid + 1;
    }
    var blkHex = '0x' + lo.toString(16);
    var block = await otherRpc(c.rpcs, 'eth_getBlockByNumber', [blkHex, true]);
    if (!block.ok || !block.result) return out;
    var txs = block.result.transactions || [];
    for (var i = 0; i < txs.length; i++) {
      if (txs[i].to) continue;
      var rc = await otherRpc(c.rpcs, 'eth_getTransactionReceipt', [txs[i].hash]);
      if (rc.ok && rc.result && String(rc.result.contractAddress || '').toLowerCase() === addr) return { checked: true, inputs: [txs[i].input] };
    }
    var traceUrls = OTHER_TRACE_RPCS[chain] || [];
    for (var ti = 0; ti < traceUrls.length; ti++) {
      var tr = await otherRpc([traceUrls[ti]], 'debug_traceBlockByNumber', [blkHex, { tracer: 'callTracer' }]);
      if (!tr.ok || !Array.isArray(tr.result)) continue;
      var found = { hit: null };
      tr.result.forEach(function (e) { otherFindCreate(e && (e.result || e), addr, found); });
      if (found.hit) return { checked: true, inputs: [found.hit] };
    }
    return { checked: true, inputs: txs.map(function (tx) { return tx.input || ''; }) };
  }
  async function lookupOtherInfo(chain, addr, seed) {
    var res = { useful: false, checked: true, site: null, twitter: null, name: null, why: [] };
    var c = CHAINS[chain];
    addr = String(addr || '').toLowerCase();
    if (seed) {
      if (seed.mintSite && String(seed.mintSite).indexOf('http') === 0) { res.site = seed.mintSite; res.why.push('known'); }
      if (seed.twitter && String(seed.twitter).indexOf('http') === 0) { res.twitter = seed.twitter; res.why.push('known'); }
      var sp = String(seed.name || seed.project || '').replace(/（[^）]*）$/, '');
      var sn = otherUsefulName(sp);
      if (sn) { res.name = sn; res.why.push('known-name'); }
    }
    if (!c || !c.chainId || !/^0x[0-9a-f]{40}$/.test(addr)) {
      res.useful = !!(res.site || res.twitter || res.name);
      return res;
    }
    var rpcs = c.rpcs;
    var calls = [['06fdde03', 'name'], ['95d89b41', 'name'], ['283dc96f', 'site'], ['a3d80bae', 'twitter'], ['c2950690', 'twitter']];
    for (var i = 0; i < calls.length; i++) {
      var v = await otherCallString(rpcs, addr, calls[i][0]);
      if (!v) continue;
      if (calls[i][1] === 'name') { var n1 = otherUsefulName(v); if (n1 && !res.name) { res.name = n1; res.why.push('name()'); } }
      else if (calls[i][1] === 'site') { var s1 = otherSiteFromText(v); if (s1 && !res.site) { res.site = s1; res.why.push('website-getter'); } }
      else { var t1 = otherTwitterFromText(v); if (t1 && !res.twitter) { res.twitter = t1; res.why.push('twitter-getter'); } }
    }
    var code = await otherRpc(rpcs, 'eth_getCode', [addr, 'latest']);
    if (!code.ok) res.checked = false;
    if (code.ok && code.result && code.result !== '0x') {
      otherScanText(res, otherHexText(code.result), 'bytecode');
      try {
        var slot = await otherRpc(rpcs, 'eth_getStorageAt', [addr, '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc', 'latest']);
        if (slot.ok && slot.result && !/^0x0+$/.test(slot.result)) {
          var impl = '0x' + slot.result.slice(-40).toLowerCase();
          var ic = await otherRpc(rpcs, 'eth_getCode', [impl, 'latest']);
          if (ic.ok && ic.result) otherScanText(res, otherHexText(ic.result), 'impl-bytecode');
        }
      } catch (e) {}
    }
    if (!res.name) {
      try {
        var sr = await fetchTimeout('https://sourcify.dev/server/v2/contract/' + c.chainId + '/' + addr + '?fields=compilation', {}, 8000);
        if (sr.ok) {
          var cj = await sr.json();
          var cn = otherUsefulName(cj && cj.compilation && cj.compilation.name);
          if (cn) { res.name = cn; res.why.push('sourcify'); }
        }
      } catch (e) {}
    }
    if (!(res.site || res.twitter || res.name)) {
      var cr = await otherCreationInputs(chain, c, addr);
      if (!cr.checked) res.checked = false;
      cr.inputs.forEach(function (hx) { otherScanText(res, otherHexText(hx), 'creation-input'); });
    }
    res.useful = !!(res.site || res.twitter || res.name);
    return res;
  }
  function otherApplyInfo(target, info) {
    if (!target || !info) return;
    if (info.name && (!target.name || /^未知/.test(String(target.name))) && (!target.project || /^未知/.test(String(target.project)))) {
      if ('project' in target) target.project = info.name;
      if ('name' in target || !('project' in target)) target.name = info.name;
    }
    if (info.site && !(target.mintSite && String(target.mintSite).indexOf('http') === 0)) target.mintSite = info.site;
    if (info.twitter && !(target.twitter && String(target.twitter).indexOf('http') === 0)) target.twitter = info.twitter;
  }
  function otherInfoStart(chain, addr, seed) {
    var key = otherKey(chain, addr);
    var hit = otherInfoCache[key];
    if (hit && (hit.useful || hit.checked) && Date.now() - hit.at < 30 * 60 * 1000) return hit;
    if (hit && !hit.checked && Date.now() - hit.at < 60 * 1000) return hit;
    if (otherInfoPending[key]) return hit || null;
    otherInfoPending[key] = 1;
    lookupOtherInfo(chain, addr, seed).then(function (res) {
      res.at = Date.now();
      otherInfoCache[key] = res;
    }).catch(function () {
      otherInfoCache[key] = { useful: false, checked: false, at: Date.now(), why: [] };
    }).then(function () {
      delete otherInfoPending[key];
      var q = otherInfoQueue[key] || [];
      delete otherInfoQueue[key];
      var info = otherInfoCache[key];
      if (info && !info.useful && !info.checked && q.length) {
        otherInfoQueue[key] = q;
        setTimeout(function () { otherInfoStart(q[0].chain, q[0].proj.address || q[0].proj.key, q[0].proj); }, 65000);
        return;
      }
      q.forEach(function (item) {
        if (info && info.useful) {
          otherApplyInfo(item.proj, info);
          pushAlert(item.chain, item.proj, item.n, item.reason);
        }
      });
      try { saveState(); render(); } catch (e) {}
    });
    return hit || null;
  }
  var otherInfoQueue = {};
  function otherAlertAllowed(a) {
    if (!a || a.kind !== 'OTHER') return true;
    var addr = a.contract;
    if (!addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      // SOL / BTC 的「其他」：只看卡片上已有的网站、推特或项目名
      var nm = otherUsefulName(String(a.project || '').replace(/（[^）]*）$/, ''));
      return !!((a.mintSite && String(a.mintSite).indexOf('http') === 0) || (a.twitter && String(a.twitter).indexOf('http') === 0) || nm);
    }
    var info = otherInfoStart(a.chain, addr, a);
    if (!info || !info.useful) return false;
    otherApplyInfo(a, info);
    return true;
  }

  function pushAlert(chain, proj, n, reason) {
    if (proj && proj.kind === 'TOKEN' && (proj.honeypot || cachedHoneypot((CHAINS[chain] && CHAINS[chain].chainId), proj.address))) {
      proj.honeypot = true;
      return null;
    }
    if (proj && proj.kind === 'OTHER') {
      var oa = String(proj.address || proj.key || '');
      if (/^0x[0-9a-fA-F]{40}$/.test(oa)) {
        var oinfo = otherInfoCache[otherKey(chain, oa)];
        if (!(oinfo && oinfo.useful)) {
          var qk = otherKey(chain, oa);
          if (!otherInfoQueue[qk]) otherInfoQueue[qk] = [];
          if (!otherInfoQueue[qk].some(function (it) { return it.n === n; })) otherInfoQueue[qk].push({ chain: chain, proj: proj, n: n, reason: reason });
          otherInfoStart(chain, oa, proj);
          return null;
        }
        otherApplyInfo(proj, oinfo);
      } else if (!otherAlertAllowed({ kind: 'OTHER', chain: chain, contract: oa, project: proj.name, mintSite: proj.mintSite, twitter: proj.twitter })) {
        return null;
      }
    }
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
      t: Date.now(),
      spikeReason: (trackers[chain] && trackers[chain].spikeReason) || '',
      triggerReason: reason,
      project: proj.name || (isCopyableCa(proj.address) ? shortA(proj.address) : (proj.address || '未知')),
      supply: proj.supply || (proj.kind === 'TOKEN' ? (proj.priceUnknown ? '价格未知' : ('现价 $' + fmtNum(proj.priceNow))) : '总量未知'),
      mintSite: (applyVerifiedSite(proj, chain), proj.mintSite) || '未找到',
      twitter: proj.twitter || null,
      oneLiner: reason + '。项目：' + (proj.name || shortA(proj.address)) + '（' + (KIND_LABEL[proj.kind] || proj.kind) + '）。',
      explorer: proj.explorer,
      contract: proj.address,
      id: chain + '-' + (proj.key || proj.address) + '-a' + n + '-' + Date.now()
    };
    var dup = liveAlerts.some(function (a) { return a.chain === chain && a.contract === proj.address && a.alertN === n && a.graded; });
    if (dup) return null;
    liveAlerts.unshift(alert);
    liveAlerts = liveAlerts.slice(0, 40);
    rememberAlertHistory(alert);
    var announcedAt = Date.now();
    announce(chain, n);
    // 声音已响时立刻渲染，避免等整轮跟踪/identify 扫完才出卡片（曾出现约十秒延迟）
    try {
      render();
      lastRenderAfterAnnounceMs = Date.now() - announcedAt;
      lastAnnounceAt = announcedAt;
    } catch (e) {}
    return alert;
  }

  async function updateEvmTracker(k) {
    var tr = trackers[k];
    if (!tr) return;
    var c = CHAINS[k];
    var infra = INFRA[c.chainId] || {};
    var scan = await scanEvmActivity(k);
    var candidates = [];
    Object.keys(scan.coll).forEach(function (a) {
      if (infra[a]) return;
      var st = scan.coll[a];
      candidates.push({ address: a, gas: st.gas, hintKind: 'NFT', participants: st.participants, minted: st.minted });
    });
    Object.keys(scan.tokenParts).forEach(function (a) {
      if (infra[a]) return;
      var st = scan.tokenParts[a];
      if (st.n < 3) return;
      candidates.push({ address: a, gas: st.gas, hintKind: 'TOKEN', participants: st.participants });
    });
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
    // Also track top 4 ERC-20 tokens by Transfer count from the full token list
    // (not only gas-top), matching server monitor.mjs. Duplicates skipped.
    {
      var byCount = [];
      Object.keys(scan.tokenParts).forEach(function (a) {
        if (infra[a]) return;
        var st = scan.tokenParts[a];
        if (!st || st.n < 3) return;
        byCount.push({ address: a, gas: st.gas, n: st.n, hintKind: 'TOKEN', participants: st.participants, byTransferCount: true });
      });
      byCount.sort(function (a, b) { return b.n - a.n || b.gas - a.gas; });
      var addedCount = 0;
      var seenCount = {};
      for (var ci = 0; ci < byCount.length && addedCount < 4; ci++) {
        var tc = byCount[ci];
        if (seenCount[tc.address]) continue;
        seenCount[tc.address] = 1;
        addedCount++;
        if (seen[tc.address]) continue;
        seen[tc.address] = 1;
        top.push(tc);
      }
    }
    var pricedThisRound = {};
    for (var j = 0; j < top.length; j++) {
      var cand = top[j];
      var id = await identify(c.rpcs, cand.address);
      if (infra[cand.address]) continue;
      if (/positions?|liquidity|deposit|slipstream/i.test((id.name || '') + ' ' + (id.symbol || ''))) continue;
      var kind = id.kind || cand.hintKind || 'OTHER';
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
        twitter: id.twitter || null,
        supply: supplyText(id),
        explorer: c.explorer + cand.address,
        priceToken: id.priceToken || cand.address
      });
      mergeSeen(proj, cand.participants);
      if (kind === 'TOKEN') {
        pricedThisRound[cand.address] = 1;
        if (cachedBlocked(c.chainId, proj.address)) {
          proj.honeypot = true;
          if (cachedUnrenounced(c.chainId, proj.address)) proj.unrenounced = true;
          dropHoneypotAlerts(k, proj.address);
        } else {
          var market = await fetchTokenMarket(c.chainId, proj.priceToken);
          var tokenHits = evalTokenAlerts(proj, market);
          if (tokenHits.length) {
            // 即将报警时必须先确认不是貔貅 / 未弃权 / 高税
            var blk = await isBlockedToken(c.chainId, proj.address, c.rpcs);
            if (blk.blocked) {
              proj.honeypot = true;
              if (blk.reason === 'unrenounced') proj.unrenounced = true;
              dropHoneypotAlerts(k, proj.address);
            } else {
              proj.honeypot = false;
              proj.unrenounced = false;
              for (var ti = 0; ti < tokenHits.length; ti++) pushAlert(k, proj, tokenHits[ti].n, tokenHits[ti].reason);
            }
          } else {
            // 未达标展示：后台确认貔貅/未弃权/高税后再隐藏
            isBlockedToken(c.chainId, proj.address, c.rpcs).then(function (blk2) {
              if (!blk2.blocked) return;
              proj.honeypot = true;
              if (blk2.reason === 'unrenounced') proj.unrenounced = true;
              dropHoneypotAlerts(k, proj.address);
              saveState();
              try { render(); } catch (e) {}
            }).catch(function () {});
          }
        }
      } else {
        if (id.maxSupply != null) proj.maxSupply = id.maxSupply;
        if (id.totalSupply != null) proj.totalSupply = id.totalSupply;
        if (kind === 'NFT' && (function(){ var mx=id.maxSupply, md=id.totalSupply; if((mx==null||md==null)&&proj&&proj.supply){ var ps=parseSupplyText(proj.supply); if(mx==null) mx=ps.max; if(md==null) md=ps.minted; } if(proj&&proj.supply&&/进度\s*100\s*%/.test(proj.supply)) return 'full'; return nftMintability(mx, md); })() !== 'mintable') {
          proj.nftMintStatus = (function(){ var mx=id.maxSupply, md=id.totalSupply; if((mx==null||md==null)&&proj&&proj.supply){ var ps=parseSupplyText(proj.supply); if(mx==null) mx=ps.max; if(md==null) md=ps.minted; } if(proj&&proj.supply&&/进度\s*100\s*%/.test(proj.supply)) return 'full'; return nftMintability(mx, md); })();
        } else {
          var hits = evalParticipantAlerts(proj, k);
          for (var hi = 0; hi < hits.length; hi++) pushAlert(k, proj, hits[hi].n, hits[hi].reason);
        }
      }
    }
    // also advance check windows for already-tracked projects not in top this round
    Object.keys(tr.projects).forEach(function (key) {
      var p = tr.projects[key];
      if (p.dropped || p.kind === 'TOKEN') return;
      if (seen[key]) return; // already evaluated above
      if (!p.discovered) return;
      if (p.kind === 'NFT' && (function(){ var mx=p.maxSupply, md=p.totalSupply; if((mx==null||md==null)&&p.supply){ var ps=parseSupplyText(p.supply); if(mx==null) mx=ps.max; if(md==null) md=ps.minted; } if(p.supply&&/进度\s*100\s*%/.test(p.supply)) return 'full'; return nftMintability(mx, md); })() !== 'mintable') return;
      var hits2 = evalParticipantAlerts(p, k);
      for (var h2 = 0; h2 < hits2.length; h2++) pushAlert(k, p, hits2[h2].n, hits2[h2].reason);
    });
    // Tracked TOKEN: price every round even if not in this round's candidates (match server)
    var trackedTokKeys = Object.keys(tr.projects);
    for (var tk = 0; tk < trackedTokKeys.length; tk++) {
      var tp0 = tr.projects[trackedTokKeys[tk]];
      if (!tp0 || tp0.dropped || tp0.kind !== 'TOKEN' || tp0.honeypot) continue;
      var taddr = String(tp0.address || trackedTokKeys[tk]).toLowerCase();
      if (pricedThisRound[taddr] || pricedThisRound[tp0.address] || pricedThisRound[trackedTokKeys[tk]]) continue;
      if (cachedBlocked(c.chainId, tp0.address || taddr)) {
        tp0.honeypot = true;
        if (cachedUnrenounced(c.chainId, tp0.address || taddr)) tp0.unrenounced = true;
        dropHoneypotAlerts(k, tp0.address || taddr);
        continue;
      }
      var market2 = await fetchTokenMarket(c.chainId, tp0.priceToken || tp0.address || taddr);
      var tokenHits2 = evalTokenAlerts(tp0, market2);
      if (tokenHits2.length) {
        var blk3 = await isBlockedToken(c.chainId, tp0.address || taddr, c.rpcs);
        if (blk3.blocked) {
          tp0.honeypot = true;
          if (blk3.reason === 'unrenounced') tp0.unrenounced = true;
          dropHoneypotAlerts(k, tp0.address || taddr);
        } else {
          tp0.honeypot = false;
          tp0.unrenounced = false;
          for (var ti2 = 0; ti2 < tokenHits2.length; ti2++) pushAlert(k, tp0, tokenHits2[ti2].n, tokenHits2[ti2].reason);
        }
      }
    }
    // 后台轻量筛查：每轮最多查 2 个尚未缓存的代币，不阻塞本轮渲染
    (function () {
      var pending = [];
      Object.keys(tr.projects).forEach(function (key) {
        var tp = tr.projects[key];
        if (!tp || tp.kind !== 'TOKEN' || !tp.address || tp.honeypot) return;
        var ent = honeypotCache[hpKey(c.chainId, tp.address)];
        if (honeypotCacheFresh(ent)) {
          if (ent.honeypot) { tp.honeypot = true; dropHoneypotAlerts(k, tp.address); }
          return;
        }
        pending.push(tp);
      });
      pending.slice(0, 2).forEach(function (tp) {
        isBlockedToken(c.chainId, tp.address, c.rpcs).then(function (blk) {
          if (!blk.blocked) return;
          tp.honeypot = true;
          if (blk.reason === 'unrenounced') tp.unrenounced = true;
          dropHoneypotAlerts(k, tp.address);
          saveState();
          try { render(); } catch (e) {}
        }).catch(function () {});
      });
    })();
    pruneDropped(tr);
    tr.lastScanAt = scan.at;
    tr.scannedBlocks = scan.scanned;
    tr.status = '监测中：窗口 ' + scan.scanned + ' 块（本轮新拉 ' + (scan.fetchedNew != null ? scan.fetchedNew : scan.scanned) + '），跟踪 ' + Object.keys(tr.projects).length + ' 个相关合约（gas前4+转账前4；已跟踪代币每轮查价；未达标只显示、不报警）';
  }

  async function updateSolTracker(k, reading) {
    var tr = trackers[k];
    if (!tr) return;
    var now = Date.now();
    var ps = selectSolCandidates(reading.programs || [], reading.coreCollections || []);
    var seen = {};
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      seen[p.program] = 1;
      var known = p.known || SOL_KNOWN[p.program];
      var kind = 'OTHER';
      if (known && /pump|raydium|orca|jupiter|meteora/i.test(known)) kind = 'TOKEN';
      var isCoreColl = !!p.coreCollection;
      var proj = ensureProject(tr, p.program, {
        address: p.program,
        kind: kind,
        name: isCoreColl ? 'Metaplex Core 合集' : (known ? known + '（程序）' : null),
        mintSite: null,
        twitter: null,
        explorer: 'https://solscan.io/account/' + p.program,
        summary: isCoreColl
          ? 'Metaplex Core 按合集拆分跟踪；合集地址可在 Solscan 打开'
          : 'Solana 程序级归因；程序 ≠ 具体 mint 项目，分类可能不准'
      });
      mergeSeen(proj, p.signers || {});
      if (kind === 'TOKEN') {
        proj.priceUnknown = true;
        proj.priceBootstrapped = true;
      } else {
        var hits = evalParticipantAlerts(proj, k);
        for (var hi = 0; hi < hits.length; hi++) pushAlert(k, proj, hits[hi].n, hits[hi].reason);
      }
    }
    Object.keys(tr.projects).forEach(function (key) {
      var p = tr.projects[key];
      if (p.dropped || p.kind === 'TOKEN' || seen[key] || !p.discovered) return;
      var hits2 = evalParticipantAlerts(p, k);
      for (var h2 = 0; h2 < hits2.length; h2++) pushAlert(k, p, hits2[h2].n, hits2[h2].reason);
    });
    pruneDropped(tr);
    tr.lastScanAt = now;
    tr.status = '监测中：Solana 候选 ' + Object.keys(tr.projects).length + ' 个（优先费前3+低费高活跃+Core合集；未达标只显示、不报警）';
  }

  function parseInscriptionBody(witnessHex) {
    try {
      var hex = witnessHex;
      var marker = '0063036f7264';
      var idx = hex.indexOf(marker);
      if (idx < 0) return null;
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


  async function loadBtcBlockTxs(blockHash) {
    var meta = await (await fetch('https://mempool.space/api/block/' + blockHash, { cache: 'no-store' })).json();
    var count = Number(meta && meta.tx_count) || 0;
    var starts = [];
    for (var s = 0; s < count; s += 25) starts.push(s);
    var pages = new Array(starts.length);
    var idx = 0;
    async function worker() {
      while (idx < starts.length) {
        var my = idx++;
        try {
          pages[my] = await (await fetch('https://mempool.space/api/block/' + blockHash + '/txs/' + starts[my], { cache: 'no-store' })).json();
        } catch (e) { pages[my] = []; }
      }
    }
    var workers = [];
    for (var w = 0; w < 8; w++) workers.push(worker());
    await Promise.all(workers);
    var txs = [];
    pages.forEach(function (arr) { if (arr && arr.length) txs = txs.concat(arr); });
    return { txs: txs, prev: meta && meta.previousblockhash, count: count };
  }

  async function updateBtcTracker() {
    var tr = trackers.BTC;
    if (!tr) return;
    var now = Date.now();
    try {
      var tip = await (await fetch('https://mempool.space/api/blocks/tip/height', { cache: 'no-store' })).json();
      var height = typeof tip === 'number' ? tip : Number(tip);
      var clusters = {};
      var blockHash = (await (await fetch('https://mempool.space/api/block-height/' + height, { cache: 'no-store' })).text()).trim();
      var loaded = await loadBtcBlockTxs(blockHash);
      var txs = loaded.txs;
      if (loaded.prev) {
        try {
          var prevLoaded = await loadBtcBlockTxs(loaded.prev);
          txs = txs.concat(prevLoaded.txs);
        } catch (ePrev) {}
      }
      txs.forEach(function (tx) {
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
      var seen = {};
      Object.keys(clusters).forEach(function (key) {
        var cl = clusters[key];
        seen[key] = 1;
        var mintSite = null;
        if (key.indexOf('ins:BRC-20:') === 0) {
          var tick = key.slice('ins:BRC-20:'.length);
          if (tick) mintSite = 'https://unisat.io/brc20/' + encodeURIComponent(tick);
        }
        var proj = ensureProject(tr, key, {
          address: key,
          kind: 'BTC',
          name: cl.label,
          mintSite: mintSite,
          twitter: null,
          explorer: 'https://mempool.space/block/' + height,
          summary: 'BTC 按相似铭文/符文交易聚类；单个地址反复操作只计一次。BRC-20 网站链到 UniSat 公开 ticker 页（由链上 tick 生成，非编造）。'
        });
        mergeSeen(proj, cl.participants);
        var hits = evalParticipantAlerts(proj, 'BTC');
        for (var hi = 0; hi < hits.length; hi++) pushAlert('BTC', proj, hits[hi].n, hits[hi].reason);
      });
      Object.keys(tr.projects).forEach(function (key) {
        var p = tr.projects[key];
        if (p.dropped || seen[key] || !p.discovered) return;
        var hits2 = evalParticipantAlerts(p, 'BTC');
        for (var h2 = 0; h2 < hits2.length; h2++) pushAlert('BTC', p, hits2[h2].n, hits2[h2].reason);
      });
      pruneDropped(tr);
      tr.lastScanAt = now;
      tr.status = '监测中：已扫 BTC 块 ' + height + '，簇 ' + Object.keys(clusters).length + '（未达标只显示、不报警）';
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
      rememberShelfFromTracker(k);
      delete trackers[k];
      if (evmBlockCache[k]) delete evmBlockCache[k];
    }
  }

  // ---------- sound ----------
  var audioCtx = null;
  function ensureAudio() {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function volPeak(base) {
    return Math.max(0.0001, Math.min(1, (base || 0.55) * soundVolume));
  }
  function saveSoundPrefs() {
    try { localStorage.setItem('gaswatch.soundVolume', String(soundVolume)); } catch (e) {}
    try { localStorage.setItem('gaswatch.vibeOn', vibeOn ? '1' : '0'); } catch (e) {}
  }
  function syncSoundUi() {
    var vl = $('volLabel');
    if (vl) vl.textContent = Math.round(soundVolume * 100) + '%';
    var vb = $('vibeBtn');
    if (vb) {
      vb.textContent = vibeOn ? '震动音效：开' : '震动音效：关';
      vb.classList.toggle('on', vibeOn);
    }
    if ($('soundBtn')) {
      $('soundBtn').textContent = soundOn ? '提示音已开启' : '开启提示音';
      $('soundBtn').classList.toggle('on', soundOn);
    }
  }
  // MintGo「项目已开铸」默认「空间绽放」：噪声从 480Hz 扫到 1600Hz，叠一段 154→185Hz，后面几点高频亮音。
  function rumbleTone() {
    if (!vibeOn) return;
    try {
      var ctx = ensureAudio();
      var t0 = ctx.currentTime;
      var boost = 1.65 * Math.pow(10, 0.15);
      var master = ctx.createGain();
      var peak = ctx.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = 2400;
      peak.Q.value = 0.8;
      peak.gain.value = 4.5;
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 14;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.22;
      master.gain.setValueAtTime(Math.min(1, soundVolume), t0);
      master.connect(peak); peak.connect(comp); comp.connect(ctx.destination);

      function env(g, at, attack, level, hold, release) {
        g.gain.cancelScheduledValues(at);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.linearRampToValueAtTime(Math.max(0.0002, level), at + Math.max(0.001, attack));
        g.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(0.001, attack) + Math.max(0.02, hold) + Math.max(0.02, release));
      }
      // filtered noise sweep
      (function () {
        var dur = 0.75;
        var len = Math.max(1, Math.floor(ctx.sampleRate * (dur + 0.55)));
        var buf = ctx.createBuffer(1, len, ctx.sampleRate);
        var data = buf.getChannelData(0);
        var f = 0;
        for (var i = 0; i < len; i++) {
          var w = Math.random() * 2 - 1;
          f = 0.94 * f + 0.06 * w;
          data[i] = 0.38 * w + 0.62 * f;
        }
        var src = ctx.createBufferSource();
        src.buffer = buf;
        var bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(480, t0);
        bp.frequency.exponentialRampToValueAtTime(1600, t0 + dur);
        bp.Q.value = 0.9;
        var g = ctx.createGain();
        env(g, t0, 0.11, 0.068 * boost, 0.2, 0.55);
        src.connect(bp); bp.connect(g); g.connect(master);
        src.start(t0); src.stop(t0 + dur + 0.55);
      })();
      // low bloom
      (function () {
        var at = t0 + 0.08;
        var o = ctx.createOscillator();
        var g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(154, at);
        o.frequency.exponentialRampToValueAtTime(185, at + 0.62);
        env(g, at, 0.08, 0.072 * boost, 0.12, 0.52);
        o.connect(g); g.connect(master);
        o.start(at); o.stop(at + 0.8);
      })();
      for (var n = 0; n < 5; n++) {
        var at = t0 + 0.28 + Math.random() * 0.32;
        var hz = 2600 + Math.random() * (6200 - 2600);
        var o = ctx.createOscillator();
        var g = ctx.createGain();
        o.type = Math.random() > 0.45 ? 'sine' : 'triangle';
        o.frequency.setValueAtTime(hz, at);
        env(g, at, 0.002, 0.019 * boost * (0.65 + 0.8 * Math.random()), 0.04, 0.16);
        o.connect(g); g.connect(master);
        o.start(at); o.stop(at + 0.4);
      }
    } catch (e) {}
  }
  function beepFirst() {
    try {
      var ctx = ensureAudio();
      var t0 = ctx.currentTime;
      [0, 0.2, 0.4].forEach(function (dt, i) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'square';
        o.frequency.value = 980 + i * 40;
        g.gain.setValueAtTime(0.0001, t0 + dt);
        g.gain.exponentialRampToValueAtTime(volPeak(0.55), t0 + dt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.16);
        o.connect(g); g.connect(ctx.destination);
        o.start(t0 + dt); o.stop(t0 + dt + 0.18);
      });
    } catch (e) {}
  }
  function alarmTone() {
    try {
      var ctx = ensureAudio();
      var t0 = ctx.currentTime;
      for (var i = 0; i < 6; i++) {
        var dt = i * 0.18;
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(i % 2 ? 1400 : 880, t0 + dt);
        g.gain.setValueAtTime(0.0001, t0 + dt);
        g.gain.exponentialRampToValueAtTime(volPeak(0.72), t0 + dt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.15);
        o.connect(g); g.connect(ctx.destination);
        o.start(t0 + dt); o.stop(t0 + dt + 0.17);
      }
    } catch (e) {}
  }
  function speak(text) {
    try {
      if (!('speechSynthesis' in window)) return;
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN'; u.rate = 1; u.volume = Math.max(0, Math.min(1, soundVolume));
      var vs = speechSynthesis.getVoices() || [];
      var zh = vs.filter(function (v) { return /^zh/i.test(v.lang); })[0];
      if (zh) u.voice = zh;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  var SPOKEN_CHAIN = { BTC: 'BTC异动', ETH: 'E, T, H异动', BSC: 'BNB异动', XLAYER: 'OKB异动', BASE: 'BASE异动', SOL: 'SOL异动' };
  var VOICE_FILE = { BTC: 'BTC', ETH: 'ETH', BSC: 'BNB', XLAYER: 'OKB', BASE: 'BASE', SOL: 'SOL' };
  function speakChain(k) {
    // 还原成原来的整句「BTC异动」等。浏览器语音音量最高只能到 1，所以改播已经放大约 3 倍的整句录音。
    var phrase = SPOKEN_CHAIN[k] || ((k || '') + '异动');
    var file = VOICE_FILE[k];
    if (!file) { speak(phrase); return; }
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) {}
    var ctx = ensureAudio();
    fetch('./voice/' + file + '.mp3', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('voice'); return r.arrayBuffer(); })
      .then(function (buf) { return ctx.decodeAudioData(buf); })
      .then(function (audio) {
        var src = ctx.createBufferSource();
        var g = ctx.createGain();
        src.buffer = audio;
        g.gain.value = 0.5 * Math.max(0.1, Math.min(1, soundVolume));
        src.connect(g);
        g.connect(ctx.destination);
        src.start();
      })
      .catch(function () { speak(phrase); });
  }
  function announce(k, alertN) {
    if (!soundOn) return;
    var n = alertN || 1;
    if (n >= 2) {
      alarmTone();
      setTimeout(function () { speakChain(k); }, 1300);
    } else {
      beepFirst();
      setTimeout(function () { speakChain(k); }, 550);
    }
  }
  function testAnnounce() {
    // 测试第一次警告提示音，播「ETH异动」；不写入告警列表 / 历史
    ensureAudio();
    soundOn = true;
    syncSoundUi();
    beepFirst();
    setTimeout(function () { speakChain('ETH'); }, 550);
  }
  function testAnnounce2() {
    // 测试第二次警告提示音；不写入告警列表 / 历史
    ensureAudio();
    soundOn = true;
    syncSoundUi();
    alarmTone();
    setTimeout(function () { speakChain('BTC'); }, 1300);
  }
  function bumpVolume(delta) {
    soundVolume = Math.max(0.1, Math.min(1, Math.round((soundVolume + delta) * 10) / 10));
    saveSoundPrefs();
    syncSoundUi();
  }
  function toggleVibe() {
    vibeOn = !vibeOn;
    saveSoundPrefs();
    syncSoundUi();
  }
  window.gaswatchAnnounce = function (k, n) { announce(k, n || 1); };
  window.gaswatchTestSound = testAnnounce;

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
      var lastErr = null;
      for (var attempt = 0; attempt < 2; attempt++) {
        try {
          var r;
          if (k === 'BTC') r = await readBTC();
          else if (k === 'SOL') r = await readSOL({ full: !!trackers['SOL'] });
          else r = await readEVM(k);
          return [k, r, null];
        } catch (e) { lastErr = String(e && e.message || e); }
      }
      return [k, null, lastErr];
    }));
    checks++;
    lastCheck = new Date();
    checkErrors = {};
    var needTrack = [];
    for (var i = 0; i < results.length; i++) {
      var k = results[i][0], r = results[i][1], err = results[i][2];
      if (err) {
        failStreak[k] = (failStreak[k] || 0) + 1;
        if (failStreak[k] >= 3 || !live[k]) checkErrors[k] = err;
        continue;
      }
      failStreak[k] = 0;
      var prev = samples[k];
      var spike = judge(k, r, prev);
      r.spike = spike;
      live[k] = r;
      if (spike && spike.anomaly) {
        startTracker(k, spike);
        needTrack.push(k);
      } else {
        maybeEndTracker(k, false);
        if (trackers[k]) needTrack.push(k);
      }
      samples[k].push({ t: Date.now(), gas: r.gas, util: r.util != null ? r.util : null });
      samples[k] = samples[k].slice(-LIVE_MAX);
    }
    render();
    for (var j = 0; j < needTrack.length; j++) {
      var kk = needTrack[j];
      try {
        if (kk === 'BTC') await updateBtcTracker();
        else if (kk === 'SOL') {
          var reading = live[kk];
          if (!reading || !reading.programs) {
            reading = await readSOL({ full: true });
            reading.spike = live[kk] && live[kk].spike;
            live[kk] = reading;
          }
          await updateSolTracker(kk, live[kk]);
        } else await updateEvmTracker(kk);
      } catch (e) {
        if (trackers[kk]) {
          trackers[kk].status = '跟踪失败：' + (e && e.message || e);
          try { rememberShelfFromTracker(kk); } catch (e2) {}
        }
      }
    }
    ORDER.forEach(function (sk) { if (trackers[sk]) { try { syncShelfWhileTracking(sk); } catch (e3) {} } });
    saveState();
    render();
  }

  function pill(spike, tracking) {
    // 链状态看当前这一次检测。后台跟踪未结束时，只要当前 gas 已回落，就显示平稳。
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
    var cls = (r.spike && r.spike.anomaly) ? ' bad' : '';
    var tip = [c.label];
    if (r.baseFee != null && !(k === 'BSC' && r.baseFee === 0)) tip.push('baseFee ' + fmt(r.baseFee, 3) + ' gwei');
    if (r.util != null) tip.push('利用率 ' + (r.util * 100).toFixed(1) + '%');
    if (r.spike && r.spike.baseline != null) tip.push('基线中位 ' + fmt(r.spike.baseline, d));
    if (tracking && trackers[k].status) tip.push(trackers[k].status);
    if (checkErrors[k]) tip.push('本次读取失败：' + checkErrors[k]);
    return '<span class="gtag' + cls + '"' + style + ' title="' + esc(tip.join(' · ')) + '"><span class="dot"></span>' + SHORT[k] + ' ' + fmt(r.gas, d) + ' <span class="st">' + esc(unit) + (statusText(r.spike, tracking) ? ' · ' + statusText(r.spike, tracking) : '') + '</span></span>';
  }



    var pointer = { x: 0, y: 0, known: false };
  document.addEventListener('mousemove', function (e) {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.known = true;
  }, true);
  document.documentElement.addEventListener('mouseleave', function () {
    pointer.known = false;
  });
  window.addEventListener('blur', function () {
    pointer.known = false;
  });

  function hmShanghai(ts) {
    if (ts == null || ts === '') return '';
    var d = typeof ts === 'number' ? new Date(ts) : new Date(ts);
    if (isNaN(d.getTime()) && typeof ts === 'string') {
      var m = ts.match(/(\d{1,2}):(\d{2})/);
      if (m) return (m[1].length < 2 ? '0' : '') + m[1] + ':' + m[2];
      return '';
    }
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  }
  function timeBadge(ts) {
    var t = hmShanghai(ts);
    return t ? '<span class="cardtime">' + esc(t) + '</span>' : '';
  }
  function alertTime(a) {
    if (a && typeof a.t === 'number') return a.t;
    if (a && a.timeShanghai) {
      var d = new Date(String(a.timeShanghai).replace(/\//g, '-'));
      if (!isNaN(d.getTime())) return d.getTime();
    }
    return 0;
  }
  function trTime(k) {
    return (trackers[k] && trackers[k].startedAt) || 0;
  }
  function restoreColumnAlerts() {
    var have = {};
    liveAlerts.forEach(function (a) {
      if (!a) return;
      have[historyKey(a)] = 1;
    });
    function take(a) {
      if (!isHistoryAlert(a) || !alertTime(a)) return;
      var key = historyKey(a);
      if (have[key]) return;
      liveAlerts.push(a);
      have[key] = 1;
    }
    alertHistory.forEach(take);
    ORDER.forEach(function (k) {
      (recentShelf[k] || []).forEach(function (p) {
        if (!p || !p.firstAlert || p.honeypot) return;
        var n = p.secondAlert ? 2 : 1;
        var fake = {
          live: true,
          graded: true,
          chain: k,
          chainLabel: CHAINS[k] ? CHAINS[k].label : k,
          title: (KIND_LABEL[p.kind] || p.kind || '项目') + ' · 第' + n + '次报警',
          kind: p.kind,
          alertN: n,
          timeShanghai: '',
          t: (p.firstAlert && p.firstAlert.t) || p.seenAt || p.shelfAt || 0,
          triggerReason: '此前已报警',
          project: p.name || (isCopyableCa(p.address) ? shortA(p.address) : (p.address || '未知')),
          supply: p.supply || null,
          mintSite: p.mintSite || '未找到',
          twitter: p.twitter || null,
          openSeaUrl: p.openSeaUrl || null,
          explorer: p.explorer,
          contract: p.address,
          honeypot: !!p.honeypot
        };
        if (!fake.t) fake.t = Date.now();
        fake.timeShanghai = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(fake.t));
        take(fake);
      });
    });
    liveAlerts.sort(function (a, b) { return alertTime(b) - alertTime(a); });
  }
  function dropExpiredAlerts() {
    var cutoff = Date.now() - TRACK_GRACE_MS;
    var before = liveAlerts.length;
    // 解析不出时间的旧条目一律丢掉，避免电脑端刷新后仍置顶
    // 不再按 20 分钟清掉列里的报警；每列仍最多保留 COL_MAX 条，避免缓存一直涨。
    liveAlerts = liveAlerts.filter(function (a) {
      return !!alertTime(a);
    });
    var beforeSrv = serverAlerts.length;
    serverAlerts = serverAlerts.filter(function (a) {
      return !!alertTime(a);
    });
    return liveAlerts.length !== before || serverAlerts.length !== beforeSrv;
  }
  function trimChainCache() {
    ORDER.forEach(function (k) {
      var tr = trackers[k];
      if (!tr || !tr.projects) return;
      var keys = Object.keys(tr.projects);
      if (keys.length <= COL_MAX) return;
      keys.sort(function (a, b) {
        return (tr.projects[b].seenAt || 0) - (tr.projects[a].seenAt || 0);
      });
      keys.slice(COL_MAX).forEach(function (key) { delete tr.projects[key]; });
    });
    var kept = {};
    var next = [];
    liveAlerts.forEach(function (a) {
      if (!a || !a.chain) return;
      kept[a.chain] = (kept[a.chain] || 0) + 1;
      if (kept[a.chain] <= COL_MAX) next.push(a);
    });
    liveAlerts = next;
  }
  function hoveredChain() {
    if (!pointer.known) return null;
    var el = document.elementFromPoint(pointer.x, pointer.y);
    if (!el || !el.closest) return null;
    var col = el.closest('.col');
    return col ? col.getAttribute('data-chain') : null;
  }
  function cardKeys(col) {
    return Array.prototype.map.call(col.querySelectorAll('article.alert'), function (a) {
      return a.getAttribute('data-key') || a.textContent;
    });
  }

  function watchItems(k) {
    var alerted = {};
    liveAlerts.concat(serverAlerts).forEach(function (a) {
      if (a && a.chain === k && a.alertN >= 1) {
        alerted[String(a.contract || '').toLowerCase()] = 1;
      }
    });
    var out = [];
    var seen = {};
    function pushWatch(p, fromShelf) {
      if (!p || p.firstAlert) return;
      applyVerifiedSite(p, k);
      if (p.honeypot || (p.kind === 'TOKEN' && cachedHoneypot((CHAINS[k] && CHAINS[k].chainId), p.address))) {
        p.honeypot = true;
        return;
      }
      var ak = String(p.address || p.key || '').toLowerCase();
      if (!ak || seen[ak] || alerted[ak]) return;
      seen[ak] = 1;
      out.push({ chain: k, proj: p, fromShelf: !!fromShelf });
    }
    var tr = trackers[k];
    if (tr && tr.projects) {
      Object.keys(tr.projects).forEach(function (key) { pushWatch(tr.projects[key], false); });
      syncShelfWhileTracking(k);
    }
    pruneShelf(k);
    (recentShelf[k] || []).forEach(function (p) { pushWatch(p, true); });
    out.sort(function (a, b) { return (b.proj.seenAt || 0) - (a.proj.seenAt || 0); });
    return out;
  }

  // NFT supply refresh from chain, so stored/legacy cards and history also show total + minted progress.
  var nftSupplyCache = {};
  var nftSupplyBusy = {};
  var NFT_SUPPLY_TTL = 60 * 1000;
  function nftSupplyKey(chain, addr) { return chain + ':' + String(addr).toLowerCase(); }
  function refreshNftSupply(chain, addr) {
    var c = CHAINS[chain];
    if (!c || !c.rpcs || !addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) return;
    var key = nftSupplyKey(chain, addr);
    var hit = nftSupplyCache[key];
    if (nftSupplyBusy[key] || (hit && Date.now() - hit.at < NFT_SUPPLY_TTL)) return;
    nftSupplyBusy[key] = 1;
    Promise.all([call(c.rpcs, addr, '0x18160ddd'), call(c.rpcs, addr, '0xd5abeb01')]).then(function (rs) {
      // call() returns null both on RPC failure and revert; if both null, treat as unreadable only when nothing cached
      if (rs[0] == null && rs[1] == null) { if (!hit) return; }
      var ts = decodeUint(rs[0] || '');
      var ms = decodeUint(rs[1] || '');
      var minted = ts != null && ts < 10n ** 40n ? ts.toString() : null;
      var max = ms != null && ms > 0n && ms < 10n ** 30n ? ms.toString() : null;
      var text = formatNftSupply(max, minted);
      var changed = !hit || hit.text !== text;
      nftSupplyCache[key] = { at: Date.now(), text: text };
      if (changed) { try { render(); } catch (e) {} }
    }).catch(function () {}).then(function () { delete nftSupplyBusy[key]; });
  }
  function legacyNftSupply(sup) {
    if (!sup) return '总量未知 · 已铸造未知';
    var str = String(sup);
    if (/总量/.test(str) && /已铸造/.test(str)) return str;
    var m = /^已铸造\/当前供应 (\d+)/.exec(str);
    if (m) return '总量未知 · 已铸造 ' + m[1];
    m = /^总量 ([\d,]+)/.exec(str);
    if (m) return '总量 ' + m[1].replace(/,/g, '') + ' · 已铸造未知';
    if (str === '总量未知') return '总量未知 · 已铸造未知';
    return str;
  }
  function nftDisplaySupply(kind, chain, addr, sup) {
    if (kind !== 'NFT') return sup;
    if (addr && /^0x[0-9a-fA-F]{40}$/.test(addr)) {
      refreshNftSupply(chain, addr);
      var hit = nftSupplyCache[nftSupplyKey(chain, addr)];
      if (hit) return hit.text;
    }
    return legacyNftSupply(sup);
  }

  function watchHtml(item) {
    var k = item.chain, p = item.proj, c = CHAINS[k];
    var kind = KIND_LABEL[p.kind] || p.kind || '其他';
    var name = p.name || (isCopyableCa(p.address) ? shortA(p.address) : (p.address || '未知'));
    var detail = '未达标，只显示，不报警';
    if (p.kind === 'TOKEN') {
      if (p.priceUnknown || p.priceNow == null) detail += ' · 价格未知';
      else detail += ' · 现价 $' + fmtNum(p.priceNow) + (p.priceStart != null ? ' / 起点 $' + fmtNum(p.priceStart) : '');
    } else {
      var seenN = p.seenAddrs ? Object.keys(p.seenAddrs).length : 0;
      var baseN = p.baselineAddrs ? Object.keys(p.baselineAddrs).length : 0;
      var added = Math.max(0, seenN - baseN);
      detail += ' · 新增唯一地址 ' + added + ' 个';
      if (p.dropped) detail += ' · 本轮窗口已过';
    }
    var caHtml = '';
    if (p.address && isCopyableCa(p.address)) {
      caHtml = '<div class="body ca">CA <span class="ca-text">' + esc(p.address) + '</span> <button type="button" class="copybtn" data-ca="' + esc(p.address) + '">复制</button></div>';
    } else {
      caHtml = '<div class="body ca">CA 未找到</div>';
    }
    var siteHtml = '';
    if (p.mintSite && String(p.mintSite).indexOf('http') === 0) siteHtml += '<span class="site"><a href="' + esc(p.mintSite) + '" target="_blank" rel="noopener">网站</a></span>';
    else siteHtml += '<span class="site">网站 未找到</span>';
    siteHtml += marketLinkHtml(p.kind, k, p.address, p.openSeaUrl);
    if (p.twitter && String(p.twitter).indexOf('http') === 0) siteHtml += ' · <span class="site"><a href="' + esc(p.twitter) + '" target="_blank" rel="noopener">推特</a></span>';
    else if (p.kind === 'NFT' || p.kind === 'BTC' || p.kind === 'OTHER') siteHtml += ' · <span class="site">推特 未找到</span>';
    return '<article class="alert watch" data-key="' + esc(k + '|w|' + (p.address || p.key || name)) + '"><div class="head"><span class="title">监测中</span> <span class="pill">' + esc(kind) + '</span> <span class="pill warn">未达标 · 不报警</span></div>' +
      '<div class="body">' + esc(detail) + '</div>' +
      '<div class="body"><strong>' + esc(name) + '</strong>' + (function(){ var sp = nftDisplaySupply(p.kind, k, p.address, p.supply); return sp ? ' · ' + esc(sp) : ''; })() + '</div>' +
      caHtml +
      '<div class="body">' + siteHtml + '</div>' +
      '<div class="foot"><span><strong>' + esc(c.label) + '</strong></span>' + (p.explorer ? ' · <a href="' + esc(p.explorer) + '" target="_blank" rel="noopener">浏览器</a>' : '') + '</div>' + timeBadge(p.seenAt || (trackers[k] && trackers[k].startedAt)) + '</article>';
  }

  function column(k) {
    var c = CHAINS[k], r = reading(k);
    var items = liveAlerts.concat(serverAlerts).filter(function (a) {
      if (!(a.chain === k && a.graded && a.alertN >= 1 && a.title !== 'gas异常')) return false;
      if (a.kind === 'TOKEN' && a.contract && cachedHoneypot((CHAINS[k] && CHAINS[k].chainId), a.contract)) return false;
      if (!otherAlertAllowed(a)) return false;
      return true;
    });
    // de-dupe by chain+contract+alertN preferring live
    var seen = {};
    items = items.filter(function (a) {
      var key = a.chain + '|' + (a.contract || a.project) + '|a' + a.alertN;
      if (seen[key]) return false;
      seen[key] = 1;
      return true;
    });
    var sub = [];
    if (r) {
      if (r.util != null) sub.push('利用率 ' + (r.util * 100).toFixed(1) + '%');
      if (r.baseFee != null && !(k === 'BSC' && r.baseFee === 0)) sub.push('baseFee ' + fmt(r.baseFee, 3));
    }
    if (checkErrors[k]) sub.push('读取失败');
    var watches = watchItems(k);
    var cards = items.map(function (a) { return { alert: true, a: a, t: alertTime(a) }; }).concat(watches.map(function (w) {
      return { alert: false, w: w, t: w.proj.seenAt || w.proj.shelfAt || (trTime(k)) };
    }));
    cards.sort(function (a, b) {
      var dt = (b.t || 0) - (a.t || 0);
      if (dt) return dt;
      // 同秒时监测中新于旧报警，避免旧报警因并列排到上面
      if (a.alert !== b.alert) return a.alert ? 1 : -1;
      return 0;
    });
    cards = cards.slice(0, COL_MAX);
    var body = cards.map(function (c0) { return c0.alert ? alertHtml(c0.a) : watchHtml(c0.w); }).join('');
    if (!body) body = '<div class="empty">暂无告警</div>';
    return '<section class="col" data-chain="' + k + '" style="--c:' + COLOR[k] + '"><div class="colhead"><span class="coltitle"><span class="dot"></span>' + SHORT[k] + '</span>' + pill(r ? r.spike : null, !!trackers[k]) + '</div>' +
      '<div class="colsub">' + esc(c.label) + (sub.length ? ' · ' + esc(sub.join(' · ')) : '') + '</div>' +
      '<div class="col-scroll" data-scroll="' + k + '">' + body + '</div></section>';
  }

  function alertHtml(a) {
    var hot = a.alertN >= 2;
    var siteHtml = '';
    if (a.mintSite && a.mintSite.indexOf('http') === 0) siteHtml += '<span class="site"><a href="' + esc(a.mintSite) + '" target="_blank" rel="noopener">网站</a></span>';
    else siteHtml += '<span class="site">网站 未找到</span>';
    siteHtml += marketLinkHtml(a.kind, a.chain, a.contract, a.openSeaUrl);
    if (a.twitter && a.twitter.indexOf('http') === 0) siteHtml += ' · <span class="site"><a href="' + esc(a.twitter) + '" target="_blank" rel="noopener">推特</a></span>';
    else if (a.kind === 'NFT' || a.kind === 'BTC' || a.kind === 'OTHER') siteHtml += ' · <span class="site">推特 未找到</span>';
    var d = a.unit === 'gwei' ? 3 : 0;
    var kindPill = a.kind ? ' <span class="pill">' + esc(KIND_LABEL[a.kind] || a.kind) + '</span>' : '';
    var bang = hot ? ' <span class="bang" title="第二次报警">!</span>' : '';
    var nPill = a.alertN ? ' <span class="pill hot">第' + a.alertN + '次 · 重点</span>' : '';
    var caHtml = '';
    if (a.contract && isCopyableCa(a.contract)) {
      caHtml = '<div class="body ca">CA <span class="ca-text">' + esc(a.contract) + '</span> <button type="button" class="copybtn" data-ca="' + esc(a.contract) + '">复制</button></div>';
    } else {
      caHtml = '<div class="body ca">CA 未找到</div>';
    }
    return '<article class="alert mark' + (hot ? ' hot' : '') + '" data-key="' + esc(a.chain + '|a|' + (a.contract || a.project || '') + '|' + (a.alertN || '')) + '"><div class="head">' + bang + '<span class="title">' + esc(a.title || '分级报警') + '</span>' + kindPill + nPill + (a.live ? ' <span class="pill bad">页面实时</span>' : ' <span class="pill">Actions 记录</span>') + '</div>' +
      '<div class="body">' + esc(a.triggerReason || a.oneLiner || '') + '</div>' +
      '<div class="body"><strong>' + esc(a.project || '') + '</strong>' + (function(){ var sp = nftDisplaySupply(a.kind, a.chain, a.contract, a.supply); return sp ? ' · ' + esc(sp) : ''; })() + '</div>' +
      caHtml +
      '<div class="body">' + siteHtml + '</div>' +
      '<div class="foot"><span><strong>' + esc(a.chainLabel) + '</strong></span><span>' + fmt(a.gas, d) + ' ' + esc(a.unit) + '</span><span>' + esc(a.timeShanghai) + ' Asia/Shanghai</span>' + (a.spikeReason ? '<span>gas：' + esc(a.spikeReason) + '</span>' : '') + (a.explorer ? ' · <a href="' + esc(a.explorer) + '" target="_blank" rel="noopener">浏览器</a>' : '') + '</div>' + timeBadge(a.t || a.timeShanghai) + '</article>';
  }

  function render() {
    syncAlertHistory();
    restoreColumnAlerts();
    if (dropExpiredAlerts()) saveState();
    trimChainCache();
    recheckStoredTokenAlerts();
    var hover = hoveredChain();
    var prev = {};
    document.querySelectorAll('.col').forEach(function (col) {
      var k = col.getAttribute('data-chain');
      var sc = col.querySelector('.col-scroll');
      prev[k] = { top: sc ? sc.scrollTop : 0, keys: cardKeys(col) };
    });
    $('cards').innerHTML = DISPLAY.map(tag).join('');
    $('cols').innerHTML = DISPLAY.map(column).join('');
    renderAlertHistory();
    try { lookupVisibleContracts(); } catch (e) {}
    document.querySelectorAll('.col').forEach(function (col) {
      var k = col.getAttribute('data-chain');
      var sc = col.querySelector('.col-scroll');
      if (!sc || !prev[k]) return;
      var keys = cardKeys(col);
      var before = {};
      prev[k].keys.forEach(function (key) { before[key] = 1; });
      var appeared = keys.some(function (key) { return !before[key]; });
      if (hover === k) sc.scrollTop = prev[k].top;
      else if (appeared) sc.scrollTop = 0;
      else sc.scrollTop = prev[k].top;
    });
    var t = lastCheck ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(lastCheck) : '—';
    var trackingN = Object.keys(trackers).length;
    $('live').innerHTML = '页面实时检测：每 30 秒一次，已检测 <strong>' + checks + '</strong> 次，最近一次 ' + t + ' Asia/Shanghai。脚本 <strong>' + BUILD_ID + '</strong>。' +
      (trackingN ? '当前有 <strong>' + trackingN + '</strong> 条链在后台跟踪中（未达标只显示、不报警）。' : '') +
      '<strong>只在本页面打开时生效。</strong>未达标的项目会显示，但不报警、不播报。只有达到分级报警条件才播报「BTC异动」等。';
    syncSoundUi();
  }

  async function loadJson(url) {
    var last;
    for (var i = 0; i < 3; i++) {
      try {
        var r = await fetchTimeout(url, { cache: 'no-store' }, 8000);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return await r.json();
      } catch (e) { last = e; }
    }
    throw last || new Error('记录读取失败');
  }
  function setHtml(id, html) {
    var el = $(id);
    if (el) el.innerHTML = html;
  }
  async function loadServer() {
    try {
      var bust = Date.now();
      var res = await Promise.all([
        loadJson('./data/status.json?ts=' + bust),
        loadJson('./data/alerts.json?ts=' + bust)
      ]);
      serverStatus = res[0] || {};
      serverAlerts = ((res[1] && res[1].items) || []).filter(function (a) { return a && a.graded && a.alertN >= 1; });
      setHtml('meta', '');
      var okb = serverStatus.okbChainChoice || {};
      setHtml('okb', '选用 <strong>' + esc(okb.chosen || 'X Layer') + '</strong>（chainId ' + (okb.chainId || 196) + '，gas 代币 ' + (okb.nativeGasToken || 'OKB') + '）。' + esc(okb.reason || '') + (okb.docs ? ' <a href="' + okb.docs + '" target="_blank" rel="noopener">官方文档</a>' : ''));
      setHtml('lim', '<ul>' + (serverStatus.limitations || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') +
        '<li><strong>分级报警（页面实时）</strong>：gas 异动只启动跟踪。未达标的项目会显示，但不报警、不播报。代币：第一次检查只记起点价；之后相对起点涨 ≥20% → 第 1 次；相对第 1 次价再涨 ≥30% → 第 2 次（重点）。无价则标价格未知。NFT/其他/BTC：首次归因显示为未达标，不报警；随后 5 次检测内新增唯一地址 ≥20 → 第 1 次；第 1 次后再 5 次内又新增 ≥60 → 第 2 次（重点）。窗口未达标仍显示，但不报警。</li>' +
        '<li>代币价格来自 DexScreener 公开接口；对不上交易对时视为价格未知。</li>' +
        '<li>代币安全：多来源查税率/貔貅/弃权（GoPlus → honeypot.is → 链上税率视图）。未弃权、貔貅、买卖税&gt;1.6%、流动性&lt;$5000、异常报价（起点&lt;1e-12 或单次涨幅&gt;1000%）不报警；安全条件查不到时也不发正式警报。页面检测仍 30 秒。</li>' +
        '<li>Solana 通常只能归因到程序，难以可靠区分具体代币 mint 与 NFT；分不清时归「其他」。BTC 按铭文/符文相似交易聚类，Actions 侧地址统计不全，以页面实时检测为准。</li>' +
        '<li>网站/推特优先读链上元数据；OpenSea / MintGo / MCT 等带登录、Cloudflare 或无 CORS 的站，浏览器跨域读不到，页面不会假装接上。BTC 的 BRC-20 若从铭文解析出 tick，会链到 UniSat 公开 ticker 页。个别已人工核实的 CA 可写死网址，但不覆盖新项目。</li></ul>');
      render();
      if ($('err')) { $('err').textContent = ''; $('err').classList.remove('show'); }
    } catch (e) {
      if ($('err')) { $('err').textContent = ''; $('err').classList.remove('show'); }
    }
  }

  function enableSound() {
    soundOn = true;
    syncSoundUi();
    beepFirst();
    setTimeout(function () { speak('提示音已开启'); }, 550);
    render();
  }

  function onCopyClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('.copybtn') : null;
    if (!btn) return;
    var ca = btn.getAttribute('data-ca');
    if (!ca) return;
    function ok() {
      btn.textContent = '已复制';
      btn.classList.add('ok');
      setTimeout(function () { btn.textContent = '复制'; btn.classList.remove('ok'); }, 1200);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ca).then(ok).catch(function () {
        try {
          var ta = document.createElement('textarea');
          ta.value = ca; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); ok();
        } catch (e) {}
      });
    } else {
      try {
        var ta2 = document.createElement('textarea');
        ta2.value = ca; document.body.appendChild(ta2); ta2.select(); document.execCommand('copy'); document.body.removeChild(ta2); ok();
      } catch (e) {}
    }
  }

  window.gaswatchLive = {
    checkAll: checkAll,
    state: function () { return { live: live, samples: samples, trackers: trackers, errors: checkErrors, checks: checks, liveAlerts: liveAlerts, recentShelf: recentShelf, honeypotCache: honeypotCache, build: BUILD_ID, storageVer: STORAGE_VER, soundVolume: soundVolume, vibeOn: vibeOn, lastRenderAfterAnnounceMs: lastRenderAfterAnnounceMs }; },
    // test helpers
    _test: {
      columnSort: function (alertT, watchT) {
        var cards = [
          { alert: true, t: alertT, label: 'alert' },
          { alert: false, t: watchT, label: 'watch' }
        ];
        cards.sort(function (a, b) {
          var dt = (b.t || 0) - (a.t || 0);
          if (dt) return dt;
          if (a.alert !== b.alert) return a.alert ? 1 : -1;
          return 0;
        });
        return cards.map(function (c) { return c.label; });
      },
      maybeEndTracker: maybeEndTracker,
      rememberShelfFromTracker: rememberShelfFromTracker,
      watchItems: watchItems,
      dropExpiredAlerts: dropExpiredAlerts,
      TRACK_GRACE_MS: TRACK_GRACE_MS,
      setTrackers: function (v) { trackers = v; },
      setRecentShelf: function (v) { recentShelf = v; },
      setLiveAlerts: function (v) { liveAlerts = v; },
      getRecentShelf: function () { return recentShelf; },
      getTrackers: function () { return trackers; },
      getLiveAlerts: function () { return liveAlerts; },
      verifiedMintSite: verifiedMintSite,
      pushAlert: pushAlert,
      announce: announce
    },
    judge: judge,
    fetchTokenPriceUsd: fetchTokenPriceUsd,
    evalParticipantAlerts: evalParticipantAlerts,
    evalTokenAlerts: evalTokenAlerts,
    isHoneypotToken: isHoneypotToken,
    cachedHoneypot: cachedHoneypot,
    render: render
  };

  var booted = false;
  async function boot() {
    if (booted) return;
    booted = true;
    $('soundBtn').addEventListener('click', enableSound);
    if ($('testSoundBtn')) $('testSoundBtn').addEventListener('click', testAnnounce);
    if ($('testSound2Btn')) $('testSound2Btn').addEventListener('click', testAnnounce2);
    syncSoundUi();
    $('cols').addEventListener('click', onCopyClick);
    if ($('historyList')) $('historyList').addEventListener('click', onCopyClick);
    if ('speechSynthesis' in window) speechSynthesis.getVoices();
    await loadServer();
    await seedFromHistory();
    await checkAll();
    setInterval(checkAll, INTERVAL_MS);
    setInterval(loadServer, 120000);
  }

  // 动态插入的 live.js 可能在 DOMContentLoaded 之后才执行，这时再监听就不会启动，页面会停在「准备中」。
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
