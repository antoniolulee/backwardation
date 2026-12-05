import { mkdir, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { markets } from '../src/catalog.js';
import { newYorkDate } from '../src/market-session.js';
import { collect, finzClient } from './market-data.mjs';
import { importSnapshotKey, sealSnapshot } from '../src/snapshot-crypto.js';

const DAY = 86_400_000;

function marketDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

const numberOrNull = (value) => Number.isFinite(value) ? value : null;

function publicCurve(curve) {
  return curve.filter(({ symbol, month }) => /^[A-Z0-9]+$/.test(symbol) && /^\d{4}-\d{2}$/.test(month))
    .map(({ symbol, month, expiry, close, volume, openInterest, status }) => ({
      symbol, month, expiry: marketDate(expiry), close: numberOrNull(close),
      volume: numberOrNull(volume), openInterest: numberOrNull(openInterest),
      status: ['preliminary', 'final'].includes(status) ? status : null,
    }));
}

export function toPagesSnapshot(snapshot, now = new Date(), { cached = false } = {}) {
  if (cached && (snapshot.source !== 'FinzData' || snapshot.priceType !== 'close' ||
    !Number.isFinite(Date.parse(snapshot.checkedAt)) || Date.parse(snapshot.checkedAt) > now.getTime())) {
    throw new Error('The saved snapshot must contain previously fetched FinzData closes.');
  }
  if (!cached && snapshot.errors?.some(({ kind }) => kind !== 'missing_session')) {
    throw new Error('FinzData requests failed. Previous Pages deployment retained.');
  }
  const freshness = newYorkDate(now);
  const marketByRoot = new Map(markets.map((market) => [market.root, market]));
  const published = [];
  let usable = 0;
  for (const market of snapshot.markets) {
    const descriptor = marketByRoot.get(market.root);
    if (!descriptor) continue;
    const session = marketDate(market.session);
    const curve = publicCurve(market.curve);
    const age = (Date.parse(freshness) - Date.parse(session)) / DAY;
    const dated = Number.isFinite(age) && age >= 0;
    const stale = Boolean(cached || market.stale || market.error || !dated || age > 4);
    if (dated && (cached || !stale) && curve.slice(0, 2).filter(({ close }) => Number.isFinite(close)).length === 2) usable++;
    const previousSession = marketDate(market.previous?.session);
    published.push({ root: descriptor.root, session, curve, stale,
      previous: previousSession && previousSession < session ? {
        session: previousSession, curve: publicCurve(market.previous.curve.slice(0, 2)),
      } : null });
  }
  if (!usable) throw new Error(cached ? 'No usable saved FinzData curves.' :
    'FinzData returned no usable recent futures curves. Previous Pages deployment retained.');
  return { version: 1, source: 'FinzData', checkedAt: cached ? snapshot.checkedAt : now.toISOString(),
    priceType: 'close', cached, markets: published };
}

export function collectPagesSnapshot(get, now = new Date()) {
  const end = newYorkDate(now);
  // Include the target date even if the API treats its end date as exclusive.
  const requestEnd = new Date(Date.parse(end) + DAY).toISOString().slice(0, 10);
  // FinzData's contracts listing returns coverage dates, not contract expirations.
  return collect(markets, get, null, now, { end, requestEnd, includeContractMetadata: false });
}

async function fetchSnapshot() {
  const key = process.env.FINZDATA_API_KEY?.trim();
  if (!key) throw new Error('The FINZDATA_API_KEY Actions secret is missing.');
  const snapshot = await collectPagesSnapshot(finzClient(key, fetch, { interval: 1_250 }));
  const failures = new Map();
  for (const { message } of snapshot.errors) failures.set(message, (failures.get(message) ?? 0) + 1);
  for (const [message, count] of failures) console.error(`${count} markets: ${message}`);
  return snapshot;
}

function readCachedSnapshot() {
  const encoded = process.env.PAGES_CACHED_SNAPSHOT_GZIP;
  if (!encoded) throw new Error('The temporary PAGES_CACHED_SNAPSHOT_GZIP Actions secret is missing.');
  try {
    return JSON.parse(gunzipSync(Buffer.from(encoded, 'base64'), { maxOutputLength: 2_000_000 }).toString('utf8'));
  } catch {
    throw new Error('The saved snapshot could not be decoded.');
  }
}

async function main() {
  const code = process.env.PAGES_DATA_KEY?.trim();
  if (!code) throw new Error('The PAGES_DATA_KEY Actions secret is missing.');
  const encryptionKey = await importSnapshotKey(code);
  await stat(new URL('../dist/index.html', import.meta.url));
  const cached = process.argv.includes('--cached');
  const snapshot = cached ? readCachedSnapshot() : await fetchSnapshot();
  const selected = toPagesSnapshot(snapshot, new Date(), { cached });
  const encrypted = await sealSnapshot(selected, encryptionKey);
  await mkdir(new URL('../dist/data/', import.meta.url), { recursive: true });
  await writeFile(new URL('../dist/data/latest.enc', import.meta.url), encrypted, { flag: 'wx' });
  const count = selected.markets.filter((market) => cached ? market.session : !market.stale).length;
  console.log(`Encrypted FinzData snapshot: ${count} ${cached ? 'saved' : 'recent'} markets.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
