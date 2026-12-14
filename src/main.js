import './style.css';
import { markets } from './catalog.js';
import { newYorkDate } from './market-session.js';
import { compareSessions, measureCurve } from './signals.js';
import { importSnapshotKey, openSnapshot } from './snapshot-crypto.js';
import { openOptions } from './options.js';

const labels = {
  backwardation: 'Backwardation', contango: 'Contango', flat: 'Flat', insufficient: 'Insufficient data',
};
const changes = { entered: 'Entered backwardation', exited: 'Exited backwardation',
  strengthened: 'Backwardation strengthened', roll: 'Contract rollover' };
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const timestamp = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const byId = (id) => document.getElementById(id);
const rows = byId('rows');
const sector = byId('sector');
const signal = byId('signal');
const view = byId('view');
const pages = import.meta.env.MODE === 'pages';
const optionsPreview = import.meta.env.DEV && !pages;
const unlock = byId('unlock-form');
const unlockCode = byId('unlock-code');
const lock = byId('lock-dashboard');
const catalog = new Map(markets.map((market) => [market.root, market]));
const expanded = new Set();
const formatNumber = (value) => Number.isFinite(value) ? number.format(value) : '—';
const formatDate = (value) => value ? date.format(new Date(`${value}T00:00:00Z`)) : '—';
let snapshot;
let isDemo = false;
let loading = false;
let snapshotKey;

function isStale(market) {
  const now = new Date();
  const today = pages ? newYorkDate(now) : now.toISOString().slice(0, 10);
  return market.stale || (!isDemo && market.session && Date.parse(today) - Date.parse(market.session) > 4 * 86_400_000);
}

function element(tag, value = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  return node;
}

function message(text) {
  const term = byId('notice');
  term.hidden = !text;
  term.textContent = text;
}

function drawCurve(canvas, curve) {
  const values = curve.filter(({ close }) => Number.isFinite(close)).map(({ close }) => close);
  if (values.length < 2) return;
  const ctx = canvas.getContext('2d');
  const low = Math.min(...values);
  const high = Math.max(...values);
  const y = (close) => 16 + (high === low ? 44 : (high - close) / (high - low) * 88);
  const x = (index) => 15 + index * 570 / (curve.length - 1);
  ctx.strokeStyle = '#334155';
  for (const guide of [16, 60, 104]) {
    ctx.beginPath();
    ctx.moveTo(15, guide);
    ctx.lineTo(585, guide);
    ctx.stroke();
  }
  ctx.strokeStyle = '#6ee7b7';
  ctx.lineWidth = 2;
  ctx.beginPath();
  let connected = false;
  curve.forEach(({ close }, index) => {
    if (!Number.isFinite(close)) {
      connected = false;
      return;
    }
    if (connected) ctx.lineTo(x(index), y(close));
    else ctx.moveTo(x(index), y(close));
    connected = true;
  });
  ctx.stroke();
  ctx.fillStyle = '#6ee7b7';
  curve.forEach(({ close }, index) => {
    if (!Number.isFinite(close)) return;
    ctx.beginPath();
    ctx.arc(x(index), y(close), 3, 0, Math.PI * 2);
    ctx.fill();
  });
}

function detailsFor(market) {
  const row = element('tr');
  row.id = `curve-${market.root}`;
  row.hidden = !expanded.has(market.root);
  const cell = element('td', '', 'bg-slate-950/80 px-5 py-5');
  cell.colSpan = 8;
  if (market.curve.filter(({ close }) => close !== null).length > 1) {
    const canvas = element('canvas', '', 'mb-3 block h-auto w-full max-w-xl');
    canvas.width = 600;
    canvas.height = 120;
    canvas.setAttribute('aria-hidden', 'true');
    drawCurve(canvas, market.curve);
    cell.append(canvas);
  }
  const list = element('ul', '', 'flex flex-wrap gap-2');
  for (const { symbol, close, volume, openInterest } of market.curve) {
    const item = element('li', '', 'rounded-md border border-slate-800 px-3 py-2');
    item.append(element('p', symbol, 'font-semibold'), element('p', formatNumber(close), 'font-mono'),
      element('p', `Vol. ${formatNumber(volume)} · Open interest ${formatNumber(openInterest)}`, 'text-xs text-slate-400'));
    list.append(item);
  }
  if (list.childElementCount) cell.append(list);
  else cell.append(element('p', 'No contract closes to display.', 'text-slate-400'));
  if (optionsPreview) {
    const options = element('button', 'Ver opciones', 'mt-4 rounded-md border border-slate-700 px-3 py-2 text-sm text-emerald-300 hover:bg-slate-800');
    options.type = 'button';
    options.addEventListener('click', () => openOptions(`${market.name} (${market.root})`));
    cell.append(options);
  }
  row.append(cell);
  return row;
}

function renderRows() {
  if (!snapshot) return;
  const fragment = document.createDocumentFragment();
  const selected = snapshot.markets.filter((market) => {
    if (!view.value) return true;
    if (isStale(market)) return false;
    return view.value === 'new' ? market.change?.type === 'entered' :
      market.signal === 'backwardation' && market.spreadRatio !== null;
  });
  if (view.value) selected.sort((a, b) => (b.spreadRatio ?? -Infinity) - (a.spreadRatio ?? -Infinity));
  for (const market of selected) {
    if ((sector.value && sector.value !== market.sector) || (signal.value && signal.value !== market.signal)) continue;
    const detail = detailsFor(market);
    const button = element('button', market.name, 'rounded-sm text-left font-semibold text-slate-100 hover:text-emerald-300');
    button.type = 'button';
    button.setAttribute('aria-controls', detail.id);
    button.setAttribute('aria-expanded', String(!detail.hidden));
    button.addEventListener('click', () => {
      detail.hidden = !detail.hidden;
      if (detail.hidden) expanded.delete(market.root);
      else expanded.add(market.root);
      button.setAttribute('aria-expanded', String(!detail.hidden));
    });
    const title = element('td', '', 'min-w-40');
    title.append(button, element('p', `${market.root} · ${market.exchange}`, 'mt-1 font-mono text-xs text-slate-400'));
    const badge = element('span', labels[market.signal], 'badge');
    badge.dataset.signal = market.signal;
    const status = element('td');
    status.append(badge);
    const pair = market.curve.slice(0, 2);
    const notes = [isStale(market) ? 'Stale' : '', pair.some(({ volume }) => volume === 0) ? 'Zero volume' : '',
      pair.some(({ status }) => status === 'preliminary') ? 'Preliminary' : '',
      !isDemo && pair.some(({ expiry }) => !expiry) ? 'Expiry unconfirmed' : ''].filter(Boolean);
    if (notes.length) status.append(element('p', notes.join(' · '), 'mt-1 text-xs text-slate-400'));
    const change = element('td', market.change ? changes[market.change.type] : '—', 'text-slate-300');
    if (market.change) change.append(element('p', `vs. ${formatDate(market.change.previousSession)}`, 'mt-1 whitespace-nowrap text-xs text-slate-400'));
    const row = element('tr', '', 'hover:bg-slate-800/25');
    row.append(title, element('td', market.sector, 'text-slate-300'),
      element('td', formatDate(market.session), 'whitespace-nowrap text-slate-300'),
      element('td', pair.map(({ symbol }) => symbol).join(' / ') || '—', 'whitespace-nowrap font-mono text-slate-300'),
      element('td', formatNumber(market.spread), 'text-right font-mono tabular-nums'),
      element('td', market.spreadRatio === null ? '—' : percent.format(market.spreadRatio), 'text-right font-mono tabular-nums'), status, change);
    fragment.append(row, detail);
  }
  if (!fragment.childElementCount) {
    const row = element('tr');
    const cell = element('td', view.value && snapshot.markets.every(isStale)
      ? 'No recent sessions are available for this view. Select All markets to see the last available data.'
      : 'No markets match these filters.', 'py-8 text-slate-400');
    cell.colSpan = 8;
    row.append(cell);
    fragment.append(row);
  }
  rows.replaceChildren(fragment);
}

function render() {
  byId('total').textContent = snapshot.markets.length;
  for (const name of ['backwardation', 'contango', 'flat']) {
    byId(name).textContent = snapshot.markets.filter((market) => market.signal === name && !isStale(market)).length;
  }
  byId('source').textContent = isDemo ? 'Demo · simulated closes' :
    snapshot.cached ? 'FinzData · saved closes' : 'FinzData · daily closes';
  const latest = snapshot.markets.map(({ session }) => session).filter(Boolean).sort().at(-1);
  byId('latest-session').textContent = `Latest market session: ${formatDate(latest)}`;
  byId('updated').textContent = isDemo ? '' : `Last checked: ${timestamp.format(new Date(snapshot.checkedAt))}`;
  const stale = snapshot.markets.filter((market) => market.session && isStale(market)).length;
  const unavailable = snapshot.markets.filter((market) => !market.session).length;
  message(isDemo ? 'Simulated data for demonstration.' :
    [snapshot.cached ? 'Showing the last saved market snapshot. Live updates are temporarily unavailable.' : '',
      stale ? `${stale} markets have stale data and are excluded from rankings and signal totals.` : '',
      unavailable ? `${unavailable} markets have no session data.` : ''].filter(Boolean).join(' '));
  renderRows();
}

function validate(data) {
  if (data.version !== 1 || !Array.isArray(data.markets) || !Number.isFinite(Date.parse(data.checkedAt))) {
    throw new Error('Unsupported data format');
  }
  return { ...data, markets: data.markets.map((market) => ({
    ...market, ...catalog.get(market.root), ...measureCurve(market.curve),
    change: compareSessions(market, market.previous),
  })) };
}

function showLocked(locked) {
  unlock.hidden = !locked;
  lock.hidden = locked;
  byId('totals').hidden = locked;
  byId('markets-panel').hidden = locked;
  if (locked) {
    byId('source').textContent = 'Private market data';
    byId('latest-session').textContent = '';
    byId('updated').textContent = '';
    rows.replaceChildren();
    for (const id of ['total', 'backwardation', 'contango', 'flat']) byId(id).textContent = '—';
  }
}

async function refresh() {
  if (loading || (pages && !snapshotKey)) return;
  loading = true;
  let downloadFinished = false;
  lock.disabled = true;
  try {
    const file = await fetch(pages ? './data/latest.enc' : './data/latest.json', {
      cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
    if (!pages && file.status === 404 && (!snapshot || isDemo)) {
      if (snapshot) return;
      const demo = await fetch('./data/demo.json');
      if (!demo.ok) throw new Error('Demo unavailable');
      snapshot = validate(await demo.json());
      isDemo = true;
      render();
      return;
    }
    if (!file.ok) throw new Error('Snapshot unavailable');
    const payload = pages ? await file.arrayBuffer() : await file.json();
    downloadFinished = true;
    const next = validate(pages ? await openSnapshot(payload, snapshotKey) : payload);
    if (pages) showLocked(false);
    snapshot = next;
    isDemo = false;
    render();
  } catch {
    if (snapshot) {
      render();
      message('Refresh failed. Showing the last loaded data.');
      return;
    }
    if (pages) {
      snapshotKey = undefined;
      message(downloadFinished ? 'Could not unlock. Check your code.' : 'The encrypted market snapshot is unavailable.');
      return;
    }
    message('Could not load market data.');
    if (!snapshot) byId('source').textContent = 'Data unavailable';
    rows.querySelector('td').textContent = 'Data unavailable.';
  } finally {
    loading = false;
    lock.disabled = false;
  }
}

sector.addEventListener('change', renderRows);
if (optionsPreview) {
  byId('options-preview').hidden = false;
  byId('open-options-sample').addEventListener('click', () => openOptions('SPY · SPDR S&P 500 ETF', true));
}
signal.addEventListener('change', renderRows);
view.addEventListener('change', () => {
  if (view.value) signal.value = '';
  signal.disabled = Boolean(view.value);
  renderRows();
});
if (pages) {
  showLocked(true);
  unlock.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = unlock.querySelector('button');
    submit.disabled = true;
    const code = unlockCode.value;
    unlockCode.value = '';
    message('');
    try {
      snapshotKey = await importSnapshotKey(code);
      await refresh();
    } catch {
      message('Enter your private unlock code.');
    } finally {
      submit.disabled = false;
      if (!unlock.hidden) unlockCode.focus();
    }
  });
  lock.addEventListener('click', () => {
    snapshotKey = undefined;
    snapshot = undefined;
    expanded.clear();
    message('');
    showLocked(true);
    unlockCode.focus();
  });
} else {
  void refresh();
}
setInterval(refresh, 300_000);
