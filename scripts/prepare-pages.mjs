import { mkdir, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { markets } from '../src/catalog.js';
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

export function toPagesSnapshot(snapshot, now = new Date()) {
  if (snapshot.errors?.some(({ kind }) => kind !== 'missing_session')) {
    throw new Error('FinzData requests failed. Previous Pages deployment retained.');
  }
  const freshness = now.toISOString().slice(0, 10);
  const marketByRoot = new Map(markets.map((market) => [market.root, market]));
  const published = [];
  let usable = 0;
  for (const market of snapshot.markets) {
    const descriptor = marketByRoot.get(market.root);
    if (!descriptor) continue;
    const session = marketDate(market.session);
    const curve = publicCurve(market.curve);
    const age = (Date.parse(freshness) - Date.parse(session)) / DAY;
    const stale = Boolean(market.stale || market.error || !Number.isFinite(age) || age < 0 || age > 4);
    if (!stale && curve.slice(0, 2).filter(({ close }) => Number.isFinite(close)).length === 2) usable++;
    const previousSession = marketDate(market.previous?.session);
    published.push({ root: descriptor.root, session, curve, stale,
      previous: previousSession && previousSession < session ? {
        session: previousSession, curve: publicCurve(market.previous.curve.slice(0, 2)),
      } : null });
  }
  if (!usable) throw new Error('FinzData returned no usable recent futures curves. Previous Pages deployment retained.');
  return { version: 1, source: 'FinzData', checkedAt: now.toISOString(), priceType: 'close', markets: published };
}

async function main() {
  const key = process.env.FINZDATA_API_KEY?.trim();
  if (!key) throw new Error('The FINZDATA_API_KEY Actions secret is missing.');
  const code = process.env.PAGES_DATA_KEY?.trim();
  if (!code) throw new Error('The PAGES_DATA_KEY Actions secret is missing.');
  const encryptionKey = await importSnapshotKey(code);
  await stat(new URL('../dist/index.html', import.meta.url));
  const snapshot = await collect(markets, finzClient(key, fetch, { interval: 1_250 }), null);
  const failures = new Map();
  for (const { message } of snapshot.errors) failures.set(message, (failures.get(message) ?? 0) + 1);
  for (const [message, count] of failures) console.error(`${count} markets: ${message}`);
  const selected = toPagesSnapshot(snapshot);
  const encrypted = await sealSnapshot(selected, encryptionKey);
  await mkdir(new URL('../dist/data/', import.meta.url), { recursive: true });
  await writeFile(new URL('../dist/data/latest.enc', import.meta.url), encrypted, { flag: 'wx' });
  console.log(`Encrypted FinzData snapshot: ${selected.markets.filter((market) => !market.stale).length} recent markets.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
