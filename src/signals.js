export const FLAT_BAND = 0.0025;

export function measureCurve(curve) {
  const [front, next] = curve;
  if (!Number.isFinite(front?.close) || !Number.isFinite(next?.close)) {
    return { spread: null, spreadRatio: null, signal: 'insufficient' };
  }
  const spread = front.close - next.close;
  const spreadRatio = front.close > 0 && next.close > 0 ? spread / front.close : null;
  const signal = spread === 0 || (spreadRatio !== null && Math.abs(spreadRatio) <= FLAT_BAND)
    ? 'flat' : spread > 0 ? 'backwardation' : 'contango';
  return { spread, spreadRatio, signal };
}

export function compareSessions(current, previous) {
  if (!previous?.session || previous.session >= current.session) return null;
  const before = measureCurve(previous.curve);
  const after = measureCurve(current.curve);
  if (before.signal === 'insufficient' || after.signal === 'insufficient') return null;
  const samePair = current.curve.slice(0, 2).every(({ symbol }, index) => symbol === previous.curve[index].symbol);
  let type;
  if (!samePair) type = 'roll';
  else if (after.signal === 'backwardation' && before.signal !== 'backwardation') type = 'entered';
  else if (before.signal === 'backwardation' && after.signal !== 'backwardation') type = 'exited';
  else if (after.signal === 'backwardation' && before.signal === 'backwardation' &&
    after.spreadRatio !== null && before.spreadRatio !== null && after.spreadRatio - before.spreadRatio >= FLAT_BAND) type = 'strengthened';
  return type ? { type, previousSession: previous.session } : null;
}
