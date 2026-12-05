import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { markets } from '../src/catalog.js';
import { buildCurve, collect, expiriesFrom, finzClient, mergeArchivedCurve, readSnapshot, writeSnapshot } from '../scripts/market-data.mjs';

const session = '2026-12-03';
const now = new Date('2026-12-04T11:17:00Z');
const [brent, brentFinancial] = markets;
const bar = (contract, close, extra) => ({ date: session, contract, close, volume: 0, status: 'final', ...extra });

for (const [front, next, expected, difference] of [
  [76, 75, 'backwardation', 1], [75, 76, 'contango', -1], [76, 76, 'flat', 0],
  [-5, -8, 'backwardation', 3], [0, 0.1, 'contango', -0.1],
]) {
  test(`classifies ${front} and ${next} as ${expected} in delivery order`, () => {
    const result = buildCurve([bar('CLG27', next), bar('CLF27', front)]);
    assert.equal(result.signal, expected);
    assert.equal(result.spread, difference);
    assert.equal(result.curve[0].volume, 0);
  });
}

test('removes expired contracts using the last-trade metadata', () => {
  const expiries = expiriesFrom([{ contract: 'CLZ26', expiry: '2026-12-03' }]);
  const result = buildCurve([bar('CLZ26', 90), bar('CLF27', 60), bar('CLG27', 62)], expiries);
  assert.deepEqual(result.curve.map(({ symbol }) => symbol), ['CLF27', 'CLG27']);
  assert.equal(result.signal, 'contango');
});

test('does not skip a nearer month with a missing close or use a different trading session', () => {
  const expiries = new Map([['CLG27', '2027-01-20']]);
  for (const nearBar of [bar('CLG27', null), bar('CLG27', 65, { date: '2026-12-02' })]) {
    const result = buildCurve([bar('CLF27', 60), nearBar, bar('CLH27', 62)], expiries);
    assert.equal(result.curve[1].close, null);
    assert.equal(result.signal, 'insufficient');
  }
});

test('preserves the final record and surfaces preliminary records for other contracts', () => {
  const result = buildCurve([bar('CLF27', 61), bar('CLF27', 90, { status: 'preliminary' }),
    bar('CLG27', 65, { status: 'preliminary' })]);
  assert.equal(result.curve[0].close, 61);
  assert.equal(result.curve[1].status, 'preliminary');
});

test('a listed near contract without a bar still counts for the comparison', () => {
  const listed = new Map([['CLF27', '2026-12-21']]);
  const result = buildCurve([bar('CLG27', 60), bar('CLH27', 62)], listed);
  assert.equal(result.curve[0].symbol, 'CLF27');
  assert.equal(result.curve[0].close, null);
  assert.equal(result.signal, 'insufficient');
});

test('rejects invalid calendar dates and future dates outside the query window', () => {
  const bounds = { start: '2026-11-24', end: '2026-12-04' };
  const result = buildCurve([
    bar('CLF27', 60, { date: '2026-11-31' }), bar('CLF27', 59, { date: '2026-12-05' }),
    bar('CLF27', 61), bar('CLG27', 62),
  ], new Map(), bounds);
  assert.equal(result.session, session);
  assert.equal(result.curve[0].close, 61);
});

test('continues past per-market failures and retains previously stored data for the failed market', async () => {
  const previous = { markets: [{ ...brent, ...buildCurve([bar('BG27', 74), bar('BH27', 72)]) }] };
  const get = async (path, { root }) => {
    if (root === 'B') throw new Error('offline');
    return path === 'contracts' ? [] : [bar('BZG27', 72), bar('BZH27', 74)];
  };
  const next = await collect([brent, brentFinancial], get, previous, now);
  assert.equal(next.markets[0].spread, 2);
  assert.equal(next.markets[0].stale, true);
  assert.equal(next.markets[1].signal, 'contango');
  assert.equal(next.errors.length, 1);
});

test('uses the upstream session to flag stale data', async () => {
  const get = async (path) => path === 'contracts' ? [] : [
    bar('BG27', 70, { date: '2026-11-25' }), bar('BH27', 73, { date: '2026-11-25' }),
  ];
  const current = await collect([brent], get, null, now);
  assert.equal(current.markets[0].stale, true);
  assert.equal(current.markets[0].session, '2026-11-25');
});

test('API client sends the key only in a header and stops on quota responses', async () => {
  let calls = 0;
  const get = finzClient('test-key', async (url, options) => {
    calls++;
    assert.equal(url.origin, 'https://api.finzdata.com');
    assert.equal(url.searchParams.get('continuous'), 'false');
    assert.equal(url.searchParams.get('adjust'), 'none');
    assert.equal(url.search.includes('test-key'), false);
    assert.equal(options.headers['X-API-Key'], 'test-key');
    assert.equal(options.redirect, 'error');
    return new Response(null, { status: 429 });
  });
  const snapshot = await collect([brent, brentFinancial], get, null, now);
  assert.equal(calls, 1);
  assert.equal(snapshot.errors.length, 2);
});

test('writes a single replaceable snapshot on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backwardation-test-'));
  try {
    const destination = join(dir, 'data', 'latest.json');
    assert.equal(await readSnapshot(destination), null);
    await writeSnapshot(destination, { version: 1 });
    await writeSnapshot(destination, { version: 1, markets: [] });
    assert.deepEqual(await readSnapshot(destination), { version: 1, markets: [] });
    assert.deepEqual(await readdir(join(dir, 'data')), ['latest.json']);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('pulls the prior market session and does not compare intraday revisions', async () => {
  const rows = [bar('BG27', 76), bar('BH27', 75),
    bar('BG27', 74, { date: '2026-12-02' }), bar('BH27', 75, { date: '2026-12-02' })];
  const current = await collect([brent], async (path) => path === 'contracts' ? [] : rows, null, now);
  assert.equal(current.markets[0].previous.session, '2026-12-02');
  assert.equal(current.markets[0].previous.curve[0].close, 74);
  const refresh = await collect([brent], async (path) => path === 'contracts' ? [] : rows.slice(0, 2), current, now);
  assert.equal(refresh.markets[0].previous.session, '2026-12-02');
});

test('retries a rate-limited request once after Retry-After with pacing enabled', async () => {
  let calls = 0;
  const waits = [];
  const get = finzClient('test-key', async () => {
    if (++calls === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
    return Response.json({ data: [] });
  }, { interval: 1, wait: async (ms) => waits.push(ms) });
  assert.deepEqual(await get('daily', { root: 'CL' }), []);
  assert.equal(calls, 2);
  assert.equal(waits[0], 2000);
});

test('archive preserves final closes if a later pull has gaps or preliminary replacements', () => {
  const old = [{ symbol: 'CLF27', month: '2027-01', close: 70, status: 'final' },
    { symbol: 'CLG27', month: '2027-02', close: 72, status: 'final' }];
  const incoming = [{ ...old[0], close: null }, { ...old[1], close: 80, status: 'preliminary' },
    { symbol: 'CLH27', month: '2027-03', close: 74, status: 'final' }];
  assert.deepEqual(mergeArchivedCurve(old, incoming).map(({ close }) => close), [70, 72, 74]);
});
