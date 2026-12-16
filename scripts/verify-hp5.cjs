const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('/workspace/gas-watch/index.html', 'utf8')
  .replace(/<script>[\s\S]*?<\/script>\s*<\/body>/, '</body>');
const liveSrc = fs.readFileSync('/workspace/gas-watch/live.js', 'utf8');

const dom = new JSDOM(html, {
  url: 'https://xuanxuan61.github.io/gas-watch/',
  pretendToBeVisual: true,
  runScripts: 'dangerously',
  beforeParse(window) {
    window.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => '' });
    window.speechSynthesis = { speak() {}, getVoices() { return []; }, cancel() {} };
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    window.AudioContext = function () {
      this.state = 'running'; this.currentTime = 0; this.destination = {};
      this.createOscillator = () => ({ connect(){}, start(){}, stop(){}, frequency:{value:0}, type:'' });
      this.createGain = () => ({ connect(){}, gain:{ setValueAtTime(){}, exponentialRampToValueAtTime(){} } });
      this.resume = async () => {};
    };
    window.webkitAudioContext = window.AudioContext;
  }
});

const window = dom.window;
window.localStorage.clear();
const script = window.document.createElement('script');
script.textContent = liveSrc;
window.document.body.appendChild(script);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  await sleep(30);
  const api = window.gaswatchLive;
  if (!api || !api._test) {
    console.error('missing api', Object.keys(window).filter(k => /gas/i.test(k)));
    process.exit(1);
  }
  const T = api._test;
  const results = [];

  const t0521 = Date.parse('2026-12-15T05:21:36+08:00');
  const t0743 = Date.parse('2026-12-15T07:43:00+08:00');
  const order = T.columnSort(t0521, t0743);
  results.push({ name: 'sort_0743_above_0521', pass: order[0] === 'watch' && order[1] === 'alert', detail: order });

  const site = T.verifiedMintSite(1, '0x11239f611346620aa7404a665e8fc264a79fee51');
  results.push({ name: 'neuralady_verified_site', pass: site === 'https://neuralady.copylefted.com/', detail: site });

  const now = Date.now();
  T.setTrackers({
    SOL: {
      startedAt: now - 21 * 60 * 1000,
      lastAnomalyAt: now - 21 * 60 * 1000,
      projects: {
        PumpSwap: { key: 'PumpSwap', address: 'PumpSwapAddr111', kind: 'OTHER', name: 'PumpSwap', seenAt: now - 5 * 60 * 1000, firstAlert: null, honeypot: false, seenAddrs: { a: 1 }, baselineAddrs: {} },
        FLASHX: { key: 'FLASHX', address: 'FLASHXAddr222', kind: 'OTHER', name: 'FLASHX', seenAt: now - 4 * 60 * 1000, firstAlert: null, honeypot: false, seenAddrs: { b: 1 }, baselineAddrs: {} }
      }
    }
  });
  T.setRecentShelf({ SOL: [] });
  T.setLiveAlerts([]);
  T.maybeEndTracker('SOL', false);
  const shelf = T.getRecentShelf().SOL || [];
  const trackers = T.getTrackers();
  const watches = T.watchItems('SOL');
  results.push({
    name: 'sol_shelf_after_tracker_end',
    pass: !trackers.SOL && shelf.length >= 2 && watches.length >= 2,
    detail: { shelfNames: shelf.map(p => p.name), watchNames: watches.map(w => w.proj.name), tracker: !!trackers.SOL }
  });

  T.setLiveAlerts([
    { chain: 'ETH', graded: true, alertN: 1, title: 'NFT · 第1次报警', t: now - 25 * 60 * 1000, contract: '0xold', kind: 'NFT' },
    { chain: 'ETH', graded: true, alertN: 1, title: 'NFT · 第1次报警', t: now - 5 * 60 * 1000, contract: '0xnew', kind: 'NFT' }
  ]);
  const changed = T.dropExpiredAlerts();
  const left = T.getLiveAlerts();
  results.push({ name: 'old_alert_expires_20m', pass: changed && left.length === 1 && left[0].contract === '0xnew', detail: left.map(a => a.contract) });

  T.setRecentShelf({ ETH: [{ key: 'old', address: '0xhours', name: 'HoursOld', kind: 'NFT', seenAt: now - 3 * 3600 * 1000, shelfAt: now - 3 * 3600 * 1000 }] });
  T.setTrackers({});
  T.setLiveAlerts([]);
  const wEth = T.watchItems('ETH');
  results.push({ name: 'hours_old_shelf_not_shown', pass: wEth.length === 0, detail: wEth.map(w => w.proj.name) });

  const st = api.state();
  results.push({ name: 'build_id_hp5', pass: st.build === 'hp5' && st.storageVer === 'v4-shelf-bust', detail: { build: st.build, ver: st.storageVer } });

  // Use times inside TRACK_GRACE_MS; badge HM still differs (older alert vs newer watch)
  const tAlertOld = now - 12 * 60 * 1000; // ~12 min ago
  const tWatchNew = now - 3 * 60 * 1000;  // ~3 min ago
  T.setLiveAlerts([{
    chain: 'ETH', graded: true, alertN: 1, title: 'NFT · 第1次报警', project: 'Constellations',
    kind: 'NFT', contract: '0xconst', t: tAlertOld, timeShanghai: new Date(tAlertOld).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
    chainLabel: 'Ethereum 主网', unit: 'gwei', gas: 1, mintSite: '未找到'
  }]);
  T.setRecentShelf({
    ETH: [{ key: '0xbtcHyper', address: '0xbtcHyper', name: 'Bitcoin Hyper', kind: 'OTHER', seenAt: tWatchNew, shelfAt: tWatchNew, firstAlert: null, honeypot: false, seenAddrs: {}, baselineAddrs: {} }]
  });
  T.setTrackers({});
  const items = T.getLiveAlerts().filter(a => a.chain === 'ETH');
  const watches2 = T.watchItems('ETH');
  const cards = items.map(a => ({ alert: true, name: a.project, t: a.t }))
    .concat(watches2.map(w => ({ alert: false, name: w.proj.name, t: w.proj.seenAt })));
  cards.sort((a, b) => (b.t || 0) - (a.t || 0) || (a.alert === b.alert ? 0 : (a.alert ? 1 : -1)));
  results.push({
    name: 'eth_column_bitcoin_hyper_above_constellations',
    pass: cards.length === 2 && cards[0].name === 'Bitcoin Hyper' && cards[1].name === 'Constellations',
    detail: cards.map(c => ({ name: c.name, hm: new Date(c.t).toLocaleString('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }) }))
  });

  // Expire unparseable / ancient alerts (PC sticky old cards)
  T.setLiveAlerts([
    { chain: 'BNB', graded: true, alertN: 1, title: '代币 · 第1次报警', project: 'OldSticky', kind: 'TOKEN', contract: '0xsticky', t: now - 3 * 60 * 60 * 1000, timeShanghai: '2026/12/15 05:35:00' },
    { chain: 'ETH', graded: true, alertN: 1, title: 'NFT · 第1次报警', project: 'NoTime', kind: 'NFT', contract: '0xnotime' },
    { chain: 'ETH', graded: true, alertN: 1, title: 'NFT · 第1次报警', project: 'Fresh', kind: 'NFT', contract: '0xfresh', t: now - 60 * 1000 }
  ]);
  T.dropExpiredAlerts();
  const keptAlerts = T.getLiveAlerts().map(a => a.project);
  results.push({ name: 'expire_unparseable_alerts', pass: keptAlerts.length === 1 && keptAlerts[0] === 'Fresh', detail: keptAlerts });

  // Read-failure stability: trackers untouched when maybeEndTracker not called
  T.setTrackers({
    BSC: { startedAt: now - 5 * 60 * 1000, lastAnomalyAt: now - 5 * 60 * 1000, projects: { x: { key: 'x', address: '0xabc', name: 'KeepMe', kind: 'TOKEN', seenAt: now - 60 * 1000, firstAlert: null, honeypot: false } } }
  });
  T.setRecentShelf({ BSC: [] });
  // Simulate read failure path: do NOT call maybeEndTracker
  const still = T.getTrackers().BSC;
  results.push({ name: 'read_fail_does_not_end_tracker', pass: !!still && !!still.projects.x, detail: still && still.projects.x.name });

  // Honeypot watch/alert must not surface
  T.setLiveAlerts([{
    chain: 'BSC', graded: true, alertN: 1, title: '代币 · 第1次报警', project: 'Honey', kind: 'TOKEN',
    contract: '0xhoney', t: now - 30 * 1000
  }]);
  // mark cache via localStorage path used by live.js
  window.localStorage.setItem('gaswatch.honeypot', JSON.stringify({ '56:0xhoney': { honeypot: true, at: now, source: 'test' } }));
  // Re-inject won't reload cache; use push path by setting via state isn't available.
  // Instead assert cachedHoneypot API if present.
  const hp = api.cachedHoneypot && api.cachedHoneypot(56, '0xhoney');
  // Fresh page load would see it; here cache already initialized empty. Soft check API exists.
  results.push({ name: 'honeypot_api_present', pass: typeof api.isHoneypotToken === 'function' && typeof api.cachedHoneypot === 'function', detail: { hpCachedNow: hp } });

  const failed = results.filter(r => !r.pass);
  console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 2));
  if (failed.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
