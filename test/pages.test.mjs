import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { importSnapshotKey, openSnapshot, sealSnapshot } from '../src/snapshot-crypto.js';
import { markets } from '../src/catalog.js';
import { collectPagesSnapshot, toPagesSnapshot } from '../scripts/prepare-pages.mjs';

const now = new Date('2026-12-05T14:17:00Z');
const forbidden = 'private-test-marker';
const curve = [
  { symbol: 'CLF27', month: '2027-01', expiry: '2026-12-20', close: 82, volume: 100, status: 'final', internal: forbidden },
  { symbol: 'CLG27', month: '2027-02', close: 80, status: forbidden },
];
const quote = { root: 'CL', session: '2026-12-04', curve, upstream: forbidden,
  previous: { session: '2026-12-03', curve, internal: forbidden } };

test('Pages projects only the intended market fields from recent snapshots', () => {
  const result = toPagesSnapshot({ apiKey: forbidden, errors: [{ kind: 'missing_session', message: forbidden }], markets: [quote] }, now);
  assert.equal(result.source, 'FinzData');
  assert.equal(result.checkedAt, now.toISOString());
  assert.equal(result.markets[0].curve[0].close, 82);
  assert.equal(result.markets[0].previous.session, '2026-12-03');
  assert.equal(result.markets[0].stale, false);
  assert.doesNotMatch(JSON.stringify(result), /private-test-marker/);
});

test('Pages refuses stale, future, unsuccessful or incomplete-only snapshots', () => {
  for (const markets of [[], [{ ...quote, session: '2026-11-27' }], [{ ...quote, session: '2026-12-07' }],
    [{ ...quote, error: 'failed' }], [{ ...quote, curve: curve.slice(0, 1) }]]) {
    assert.throws(() => toPagesSnapshot({ markets }, now), /no usable recent futures curves/);
  }
});

test('Pages rejects a provider failure even after a recent market was fetched', () => {
  const failed = { errors: [{ root: 'GC', kind: 'provider_error', message: 'HTTP 429' }], markets: [quote] };
  assert.throws(() => toPagesSnapshot(failed, now), /requests failed/);
});

test('Pages fetches closes once per market and excludes the next Eastern trading date', async () => {
  const calls = [];
  const get = async (path, params) => {
    calls.push({ path, ...params });
    if (params.root !== 'CL') return [];
    return [
      { contract: 'CLF27', date: '2026-12-03', close: 79 },
      { contract: 'CLG27', date: '2026-12-03', close: 78 },
      { contract: 'CLF27', date: '2026-12-04', close: 82 },
      { contract: 'CLG27', date: '2026-12-04', close: 80 },
      { contract: 'CLF27', date: '2026-12-05', close: 9 },
    ];
  };
  const scheduledAt = new Date('2026-12-05T00:17:00Z');
  const result = await collectPagesSnapshot(get, scheduledAt);
  assert.deepEqual(calls, markets.map(({ root }) => ({ path: 'daily', root,
    continuous: 'false', adjust: 'none', start: '2026-11-24', end: '2026-12-05' })));
  const wti = result.markets.find(({ root }) => root === 'CL');
  assert.equal(result.checkedAt, scheduledAt.toISOString());
  assert.equal(wti.session, '2026-12-04');
  assert.equal(wti.signal, 'backwardation');
  assert.equal(wti.previous.session, '2026-12-03');
});

test('Pages accepts a four-day-old session when UTC has already changed dates', async () => {
  const scheduledAt = new Date('2026-12-05T00:17:00Z');
  const snapshot = await collectPagesSnapshot(async (_, { root }) => root === 'CL' ? [
    { contract: 'CLF27', date: '2026-11-30', close: 82 },
    { contract: 'CLG27', date: '2026-11-30', close: 80 },
  ] : [], scheduledAt);
  const published = toPagesSnapshot(snapshot, scheduledAt);
  assert.equal(published.markets.find(({ root }) => root === 'CL').stale, false);
});

test('Pages snapshot is encrypted, uses a new nonce and rejects a wrong key or tampering', async () => {
  const key = await importSnapshotKey(randomBytes(32).toString('base64url'));
  const wrongKey = await importSnapshotKey(randomBytes(32).toString('base64url'));
  const data = toPagesSnapshot({ markets: [quote] }, now);
  const payload = await sealSnapshot(data, key);
  assert.deepEqual(await openSnapshot(payload, key), data);
  assert.notDeepEqual(await sealSnapshot(data, key), payload);
  assert.equal(Buffer.from(payload).includes('CLF27'), false);
  await assert.rejects(openSnapshot(payload, wrongKey));
  payload[payload.length - 1] ^= 1;
  await assert.rejects(openSnapshot(payload, key));
});

test('manual Pages recovery accepts saved real closes with the original timestamp and a stale label', () => {
  const saved = { source: 'FinzData', priceType: 'close', checkedAt: '2026-11-28T15:00:00Z',
    errors: [{ root: 'GC', kind: 'provider_error', message: 'HTTP 503' }],
    markets: [{ ...quote, session: '2026-11-27', previous: null }] };
  const result = toPagesSnapshot(saved, now, { cached: true });
  assert.equal(result.cached, true);
  assert.equal(result.checkedAt, saved.checkedAt);
  assert.equal(result.markets[0].session, '2026-11-27');
  assert.equal(result.markets[0].stale, true);
  assert.throws(() => toPagesSnapshot({ ...saved, source: 'demo' }, now, { cached: true }), /FinzData closes/);
  assert.throws(() => toPagesSnapshot({ ...saved, markets: [{ ...quote, session: '2026-12-07' }] },
    now, { cached: true }), /No usable saved FinzData curves/);
});
