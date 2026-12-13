function fmt(n, digits) {
  if (n == null || Number.isNaN(n)) return '—';
  return Number(n).toFixed(digits);
}
function pill(spike) {
  if (!spike) return '<span class="pill">未知</span>';
  if (spike.anomaly) return '<span class="pill bad">异动</span>';
  if (spike.reason && spike.reason.indexOf('样本不足') >= 0) return '<span class="pill warn">建基线</span>';
  return '<span class="pill ok">平稳</span>';
}
function chainCard(c) {
  if (!c) return '';
  const util = c.metrics && c.metrics.utilization != null ? ('利用率 ' + (c.metrics.utilization * 100).toFixed(1) + '%') : '';
  let base = '';
  if (c.metrics && c.metrics.baseFeeGwei != null) base = 'baseFee ' + fmt(c.metrics.baseFeeGwei, 3) + ' gwei';
  else if (c.metrics && c.metrics.halfHourFee != null) base = '30分钟 ' + c.metrics.halfHourFee + ' sat/vB';
  else if (c.metrics && c.metrics.priorityFeeMedianLamports != null) base = '优先费中位 ' + c.metrics.priorityFeeMedianLamports + ' lamports' + (c.metrics.nonVoteTps != null ? ' · 非投票 TPS ' + c.metrics.nonVoteTps : '');
  const digits = c.unit === 'gwei' ? (c.gas < 1 ? 4 : 2) : 0;
  return '<div class="card"><div class="label">' + c.chainLabel + '</div><div class="value">' + fmt(c.gas, digits) + '<span class="unit">' + c.unit + '</span></div>' + pill(c.spike) + '<div class="row">' + [base, util].filter(Boolean).join(' · ') + '</div>' + (c.spike && c.spike.baseline != null ? '<div class="row">基线中位 ' + fmt(c.spike.baseline, digits) + ' ' + c.unit + '</div>' : '') + '</div>';
}
function alertCard(a) {
  const site = a.mintSite && a.mintSite.indexOf('http') === 0
    ? '<span class="site"><a href="' + a.mintSite + '" target="_blank" rel="noopener">' + a.mintSite + '</a></span>'
    : '<span class="site">' + (a.mintSite || '未找到 mint 网站') + '</span>';
  const explorer = a.explorer ? ' · <a href="' + a.explorer + '" target="_blank" rel="noopener">浏览器</a>' : '';
  return '<article class="alert"><div class="head"><span class="title">' + (a.title || 'gas异常') + '</span> ' + site + '</div><div class="body">' + (a.oneLiner || '') + '</div><div class="body"><strong>' + (a.project || '') + '</strong> · ' + (a.supply || '总量未知') + '</div><div class="foot"><span>' + a.chainLabel + '</span><span>' + fmt(a.gas, a.unit === 'gwei' ? 2 : 0) + ' ' + a.unit + '</span><span>' + a.timeShanghai + ' Asia/Shanghai</span>' + (a.forced ? '<span>手动触发的归因，当时未必异动</span>' : '') + explorer + '</div></article>';
}
async function load() {
  const err = document.getElementById('err');
  try {
    const bust = Date.now();
    const [status, alerts] = await Promise.all([
      fetch('./data/status.json?ts=' + bust).then(function(r){ if (!r.ok) throw new Error('status ' + r.status); return r.json(); }),
      fetch('./data/alerts.json?ts=' + bust).then(function(r){ if (!r.ok) throw new Error('alerts ' + r.status); return r.json(); }),
    ]);
    document.getElementById('meta').innerHTML = '更新时间 <strong>' + status.updatedAtShanghai + '</strong> Asia/Shanghai · <a href="https://github.com/xuanxuan61/gas-watch">仓库</a> · Actions 约每 5 分钟跑一次';
    const ch = status.chains || {};
    document.getElementById('cards').innerHTML = [ch.BTC, ch.ETH, ch.XLAYER, ch.BASE, ch.SOL].map(chainCard).join('');
    const items = (alerts && alerts.items) || status.lastAlerts || [];
    document.getElementById('alerts').innerHTML = items.length ? items.map(alertCard).join('') : '<div class="note">暂无告警。基线积累中时不会误报。</div>';
    const okb = status.okbChainChoice || {};
    document.getElementById('okb').innerHTML = '选用 <strong>' + (okb.chosen || 'X Layer') + '</strong>（chainId ' + (okb.chainId || 196) + '，gas 代币 ' + (okb.nativeGasToken || 'OKB') + '）。' + (okb.reason || '') + (okb.docs ? ' <a href="' + okb.docs + '" target="_blank" rel="noopener">官方文档</a>' : '');
    const lims = status.limitations || [];
    document.getElementById('lim').innerHTML = '<ul>' + lims.map(function(x){ return '<li>' + x + '</li>'; }).join('') + '</ul>';
    if (status.errors && Object.keys(status.errors).length) {
      err.textContent = '部分链读取失败：' + JSON.stringify(status.errors);
      err.classList.add('show');
    }
  } catch (e) {
    err.textContent = '加载失败：' + e.message;
    err.classList.add('show');
  }
}
load();
setInterval(load, 60000);
