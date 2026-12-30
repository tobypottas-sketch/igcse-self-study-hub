// Exact V2/V3 conversion: common denominator of 15 and 8.
// Pure accounting helper; eligibility and persistence remain server-authoritative.
export const MERIT_UNITS = 120;
export const STAGE_UNITS = 15;
export const LEGACY_UNIT = 8;
export const REVIEW_THRESHOLD = 5;
function nonnegative(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid merit accounting value');
  return value;
}
export function reconcileMeritCredit({openingFifteenths, walletFifteenths, v2Earned, newStages}) {
  const opening = nonnegative(openingFifteenths) * LEGACY_UNIT;
  const wallet = nonnegative(walletFifteenths) * LEGACY_UNIT;
  const earned = nonnegative(v2Earned) * MERIT_UNITS;
  const stages = nonnegative(newStages) * STAGE_UNITS;
  // Take the greater outstanding entitlement, never sum two competing models
  // of the same learning or subtract an already-issued merit twice.
  const credit = Math.max(wallet, opening + stages - earned, 0);
  if (!Number.isSafeInteger(credit)) throw new RangeError('Merit credit overflow');
  return {additionalMerits: Math.floor(credit / MERIT_UNITS), residualUnits: credit % MERIT_UNITS};
}
export function advanceMeritCredit(residualUnits, newStages = 1) {
  const credit = nonnegative(residualUnits) + nonnegative(newStages) * STAGE_UNITS;
  if (!Number.isSafeInteger(credit)) throw new RangeError('Merit credit overflow');
  return {additionalMerits: Math.floor(credit / MERIT_UNITS), residualUnits: credit % MERIT_UNITS};
}
export function exceptionalActivity(earnedToday) {
  return nonnegative(earnedToday) >= REVIEW_THRESHOLD;
}
