import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareSessions, measureCurve } from '../src/signals.js';

const sample = (session, front, next, pair = ['CLF27', 'CLG27']) => ({
  session, curve: [{ symbol: pair[0], close: front }, { symbol: pair[1], close: next }],
});
const earlier = (front, next) => sample('2026-12-02', front, next);
const later = (front, next, pair) => sample('2026-12-03', front, next, pair);

test('classifies spreads within the relative flat band and skips percentages for nonpositive closes', () => {
  assert.deepEqual(measureCurve(later(100, 99.75).curve), { spread: 0.25, spreadRatio: 0.0025, signal: 'flat' });
  assert.equal(measureCurve(later(100, 100.25).curve).signal, 'flat');
  assert.equal(measureCurve(later(100, 99.74).curve).signal, 'backwardation');
  assert.equal(measureCurve(later(100, 100.26).curve).signal, 'contango');
  assert.deepEqual(measureCurve(later(-2, -3).curve), { spread: 1, spreadRatio: null, signal: 'backwardation' });
});

test('flags entry, exit and meaningful strengthening on the same pair', () => {
  assert.equal(compareSessions(later(100, 99), earlier(100, 101)).type, 'entered');
  assert.equal(compareSessions(later(100, 100), earlier(100, 99)).type, 'exited');
  assert.equal(compareSessions(later(100, 98), earlier(100, 99)).type, 'strengthened');
  assert.equal(compareSessions(later(100, 98.95), earlier(100, 99)), null);
});

test('rollovers never produce entry alerts and unavailable baselines produce no change', () => {
  assert.equal(compareSessions(later(100, 99, ['CLG27', 'CLH27']), earlier(100, 101)).type, 'roll');
  assert.equal(compareSessions(later(100, 99), earlier(null, 101)), null);
  assert.equal(compareSessions(later(100, 99), later(100, 101)), null);
});
