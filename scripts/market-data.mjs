import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { measureCurve } from '../src/signals.js';

const MONTH_CODES = 'FGHJKMNQUVXZ';
const API = 'https://api.finzdata.com/v1/futures/';
const DAY = 86_400_000;
const transportCodes = new Set(['ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN',
  'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

function dateOnly(value) {
  const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(value);
  if (!match) return null;
  const parsed = new Date(match[1]);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(match[1]) ? match[1] : null;
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function contractId(value) {
  return typeof value === 'string' ? value.replace(/^\//, '').toUpperCase() : '';
}

function deliveryMonth(symbol) {
  const match = /([FGHJKMNQUVXZ])(20\d{2}|\d{2})$/.exec(symbol);
  if (!match) return null;
  const year = match[2].length === 2 ? `20${match[2]}` : match[2];
  return `${year}-${String(MONTH_CODES.indexOf(match[1]) + 1).padStart(2, '0')}`;
}

export function expiriesFrom(rows) {
  const expiries = new Map();
  for (const row of rows) {
    const symbol = contractId(row.contract ?? row.symbol);
    const expiry = [row.expiry, row.expiration, row.expires_at, row.expiry_date, row.expiration_date,
      row.last_trade_date, row.last_trading_date, row.expirationDate].map(dateOnly).find(Boolean);
    if (symbol && expiry) expiries.set(symbol, expiry);
  }
  return expiries;
}

export function buildCurve(bars, expiries = new Map(), bounds = {}) {
  const contracts = new Map();
  let session = null;
  for (const bar of bars) {
    const symbol = contractId(bar.contract);
    const date = dateOnly(bar.date);
    const month = deliveryMonth(symbol);
    if (!date || !month || date < bounds.start || date > bounds.end) continue;
    if (!session || date > session) session = date;
    const prior = contracts.get(symbol);
    if (prior && (prior.date > date || (prior.date === date && prior.status === 'final'))) continue;
    contracts.set(symbol, { symbol, date, month, expiry: expiries.get(symbol) ?? null,
      close: numberOrNull(bar.close), volume: numberOrNull(bar.volume),
      openInterest: numberOrNull(bar.open_interest), status: bar.status ?? null });
  }

  if (!session) return { session: null, curve: [], spread: null, signal: 'insufficient' };
  const lastMonth = [...contracts.values()].reduce((last, contract) =>
    contract.month > last ? contract.month : last, '');
  for (const [symbol, expiry] of expiries) {
    const month = deliveryMonth(symbol);
    if (month && month <= lastMonth && expiry > session && !contracts.has(symbol)) {
      contracts.set(symbol, { symbol, month, expiry, date: null });
    }
  }
  const curve = [...contracts.values()]
    .filter(({ expiry, month }) => expiry ? expiry > session : month >= session.slice(0, 7))
    .sort((a, b) => a.month.localeCompare(b.month) || a.symbol.localeCompare(b.symbol))
    .map(({ date, ...contract }) => date === session ? contract : {
      ...contract, close: null, volume: null, openInterest: null, status: null,
    });
  return { session, curve, ...measureCurve(curve) };
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

class MissingSessionError extends Error {}

export function finzClient(key, fetchJson = fetch, { interval = 0, wait = sleep } = {}) {
  let lastRequest = 0;
  async function request(url) {
    const remaining = interval - (Date.now() - lastRequest);
    if (remaining > 0) await wait(remaining);
    lastRequest = Date.now();
    return fetchJson(url, { headers: { 'X-API-Key': key, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(15_000) });
  }
  return async (path, params) => {
    const url = new URL(path, API);
    url.search = new URLSearchParams(params);
    let response = await request(url);
    if (response.status === 429 && interval > 0) {
      const header = response.headers.get('Retry-After');
      const delay = header === null ? 60_000 : /^\d+$/.test(header)
        ? Number(header) * 1_000 : Date.parse(header) - Date.now();
      if (Number.isFinite(delay) && delay <= 60_000) {
        await response.body?.cancel();
        await wait(Math.max(delay, interval));
        response = await request(url);
      }
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ApiError(`FinzData returned HTTP ${response.status}`, response.status);
    }
    const body = await response.json();
    if (!Array.isArray(body.data)) throw new Error('Unexpected response from FinzData');
    return body.data;
  };
}

export async function collect(catalog, get, previous, now = new Date(), {
  end = now.toISOString().slice(0, 10), requestEnd = end, includeContractMetadata = true,
} = {}) {
  const start = new Date(Date.parse(end) - 10 * DAY).toISOString().slice(0, 10);
  const priorByRoot = new Map(previous?.markets.map((market) => [market.root, market]));
  const results = [];
  const errors = [];
  let blocked;
  for (const market of catalog) {
    const prior = priorByRoot.get(market.root);
    try {
      if (blocked) throw blocked;
      const bars = await get('daily', { root: market.root, continuous: 'false', adjust: 'none', start, end: requestEnd });
      const metadata = includeContractMetadata && bars.length ? await get('contracts', { root: market.root }) : [];
      const expiries = expiriesFrom(metadata);
      const data = buildCurve(bars, expiries, { start, end });
      if (!data.session) throw new MissingSessionError('No market session in the requested date range');
      if (prior?.session && data.session < prior.session) throw new Error('Market session is older than stored data');
      const previousEnd = new Date(Date.parse(data.session) - DAY).toISOString().slice(0, 10);
      const earlier = buildCurve(bars, expiries, { start, end: previousEnd });
      const priorSession = prior?.session < data.session ? prior : prior?.previous;
      const baseline = (priorSession?.session ?? '') > (earlier.session ?? '') ? priorSession : earlier;
      const previousCurve = baseline.session ? { session: baseline.session, curve: baseline.curve } : null;
      results.push({ ...market, ...data, previous: previousCurve, stale: (Date.parse(end) - Date.parse(data.session)) / DAY > 4 });
    } catch (error) {
      const missing = error instanceof MissingSessionError;
      const code = error.cause?.code;
      const transport = transportCodes.has(code) ? code : error.name === 'TimeoutError' ? 'timeout' : null;
      const message = error instanceof ApiError || missing ? error.message : transport
        ? `FinzData connection failed (${transport})` : 'No usable response from FinzData';
      errors.push({ root: market.root, message, kind: missing ? 'missing_session' : 'provider_error' });
      if ([401, 402, 403, 429].includes(error.status)) blocked = error;
      results.push({ ...(prior ?? buildCurve([])), ...market, stale: true, error: message });
    }
  }
  return { version: 1, source: 'FinzData', priceType: 'close', checkedAt: now.toISOString(),
    markets: results, errors };
}

export async function readSnapshot(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function mergeArchivedCurve(saved = [], incoming) {
  const contracts = new Map(saved.map((row) => [row.symbol, row]));
  for (const row of incoming) {
    const stored = contracts.get(row.symbol);
    if (!stored || (row.close !== null && (stored.close === null || stored.status !== 'final' || row.status === 'final'))) {
      contracts.set(row.symbol, row);
    }
  }
  return [...contracts.values()].sort((a, b) => a.month.localeCompare(b.month) || a.symbol.localeCompare(b.symbol));
}

export async function writeSnapshot(path, snapshot) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, path);
}
