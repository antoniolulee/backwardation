const yearMs = 365 * 86_400_000;
const steps = 160;

export function intrinsicValue(spot, strike, side) {
  return Math.max(0, side === 'call' ? spot - strike : strike - spot);
}

export function americanValue({ spot, strike, time, volatility, rate, dividendYield, side }) {
  if ([spot, strike, time, volatility, rate, dividendYield].some(value => !Number.isFinite(value)) ||
      spot <= 0 || strike <= 0 || time < 0 || volatility <= 0) return null;
  if (time === 0) return intrinsicValue(spot, strike, side);

  const dt = time / steps;
  const logUp = volatility * Math.sqrt(dt);
  const up = Math.exp(logUp);
  const down = 1 / up;
  const probability = (Math.exp((rate - dividendYield) * dt) - down) / (up - down);
  if (!(probability >= 0 && probability <= 1)) return null;
  const discount = Math.exp(-rate * dt);
  const discountedUp = discount * probability;
  const discountedDown = discount * (1 - probability);
  const priceStep = up * up;
  const values = new Float64Array(steps + 1);
  let lowestSpot = spot * Math.exp(-steps * logUp);
  let nodeSpot = lowestSpot;
  for (let i = 0; i <= steps; i++, nodeSpot *= priceStep) {
    values[i] = intrinsicValue(nodeSpot, strike, side);
  }
  for (let level = steps - 1; level >= 0; level--) {
    lowestSpot *= up;
    nodeSpot = lowestSpot;
    for (let i = 0; i <= level; i++, nodeSpot *= priceStep) {
      const hold = discountedDown * values[i] + discountedUp * values[i + 1];
      values[i] = Math.max(hold, intrinsicValue(nodeSpot, strike, side));
    }
  }
  return Math.max(intrinsicValue(spot, strike, side), values[0]);
}

export function timeToExpiry(session, expiry) {
  return (Date.parse(expiry) - Date.parse(session)) / yearMs;
}

export function quoteDeviation(price, theoretical) {
  // A zero quote has no usable market price. A model value below half a cent rounds to zero.
  return Number.isFinite(price) && price > 0 && Number.isFinite(theoretical) && theoretical >= 0.005
    ? (price - theoretical) / theoretical
    : null;
}
