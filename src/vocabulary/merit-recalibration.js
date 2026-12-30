// Policy v2 is prospective. Legacy pending numbers are protected separately
// from fractional progress and never pass through the new earning cap.
export const MERIT_POLICY_V2 = Object.freeze({
  setsPerMerit: 5,
  dailyLimit: 2,
  timeZone: 'Asia/Shanghai'
});

export function protectedMeritOpening(status, awardNumbers) {
  const awards = [...new Set(awardNumbers)].sort((a,b) => a-b);
  const pending = [...status.pendingNumbers];
  const valid = n => Number.isInteger(n) && n >= 1 && n <= 1000;
  if (!awards.every(valid) || !pending.every(valid) ||
      pending.some((n,i) => n !== (awards.at(-1) ?? 0) + i + 1)) {
    throw new Error('Legacy merit numbering does not reconcile');
  }

  const missions = status.passedMissions + status.equivalentAchievementCredits;
  if (!Number.isSafeInteger(missions) || missions < 0) throw new Error('Invalid legacy progress');
  // Fifteenths preserve the exact fractions from the introductory three-
  // mission milestone and subsequent five-mission milestones.
  const partial = missions < 3 ? missions * 5 : ((missions - 3) % 5) * 3;
  const highWater = Math.max(awards.at(-1) ?? 0, pending.at(-1) ?? 0);
  return {
    awardedNumbers:awards,
    protectedNumbers:pending,
    highWater,
    progressFifteenths:partial
  };
}

export function meritPolicyV2Copy() {
  return 'Master five eligible sets for a school merit. You can earn up to two new merits each day (China time). Further practice still earns XP and builds progress. Merits you already earned are protected.';
}
