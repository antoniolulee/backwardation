import { fileURLToPath } from 'node:url';
import { mkdir, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { markets } from '../src/catalog.js';
import { collect, finzClient, mergeArchivedCurve, readSnapshot, writeSnapshot } from './market-data.mjs';

const checkRoots = new Set(['CL', 'B', 'GC', 'ZC', 'KC']);
const path = fileURLToPath(new URL('../data/latest.json', import.meta.url));
const lock = fileURLToPath(new URL('../data/update.lock', import.meta.url));
const history = fileURLToPath(new URL('../data/history/', import.meta.url));

async function archiveSessions(snapshot) {
  const grouped = new Map();
  for (const { root, session, curve, previous, error } of snapshot.markets) {
    if (error || !session) continue;
    for (const observation of [previous, { session, curve }]) {
      if (!observation) continue;
      const entries = grouped.get(observation.session) ?? [];
      entries.push([root, observation.curve]);
      grouped.set(observation.session, entries);
    }
  }
  for (const [session, entries] of grouped) {
    const file = join(history, `${session}.json`);
    const saved = await readSnapshot(file);
    const curves = { ...saved?.markets };
    for (const [root, curve] of entries) curves[root] = mergeArchivedCurve(curves[root], curve);
    await writeSnapshot(file, { session, priceType: snapshot.priceType, source: snapshot.source,
      markets: curves });
  }
}

async function update(key, resume) {
  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('An update is already running. See the README if it was interrupted.');
  }
  try {
    const previous = await readSnapshot(path);
    const pending = new Set(previous?.errors.map(({ root }) => root));
    if (resume && (!previous || !pending.size)) {
      console.log('No failed markets to resume. Run a full update to request a new session.');
      return;
    }
    const catalog = resume ? markets.filter(({ root }) => pending.has(root)) : markets;
    const result = await collect(catalog, finzClient(key, fetch, { interval: 1_250 }), previous);
    const updated = new Map(result.markets.map((market) => [market.root, market]));
    const snapshot = resume ? { ...result, markets: previous.markets.map((market) => updated.get(market.root) ?? market) } : result;
    for (const error of snapshot.errors) console.error(`${error.root} · ${error.message}`);
    await writeSnapshot(path, snapshot);
    await archiveSessions(snapshot);
    console.log(`${snapshot.markets.length - snapshot.errors.length}/${snapshot.markets.length} markets updated · ${snapshot.checkedAt}`);
    if (snapshot.errors.length) process.exitCode = 1;
  } finally {
    await rmdir(lock);
  }
}

async function main() {
  const key = process.env.FINZDATA_API_KEY?.trim();
  if (!key) throw new Error('Set FINZDATA_API_KEY in .env or in the environment. See the README.');
  if (!process.argv.includes('--verify')) return update(key, process.argv.includes('--resume'));
  const catalog = markets.filter(({ root }) => checkRoots.has(root));
  const snapshot = await collect(catalog, finzClient(key, fetch, { interval: 1_250 }), null);
  for (const error of snapshot.errors) console.error(`${error.root} · ${error.message}`);
  for (const { root, session, curve } of snapshot.markets) {
    console.log(`${root} · session ${session ?? 'unavailable'} · ${curve.filter(({ close }) => close !== null).length} closes`);
  }
  if (snapshot.markets.some(({ stale, signal }) => stale || signal === 'insufficient')) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
