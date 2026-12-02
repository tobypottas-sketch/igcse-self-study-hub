const categories = {
  missions: 'mission', personalBests: 'personal_best', weeklyGoals: 'weekly_goal',
  achievements: 'achievement', stageClears: 'stage_clear',
  pathwayMasteries: 'pathway_mastery', unitMasteries: 'unit_mastery'
} as const;

type Parts = Record<keyof typeof categories, number>;
type Ledger = {
  openingEarned: number; ledgerEarned: number; entitledEarned: number;
  verifiedEarned: number; pending: number; spent: number; available: number;
  historicalMilestones: string;
};

export async function readCohortEntitlements(
  client: {rpc: (...args: any[]) => any}, ids: string[]
) {
  const {data,error}=await client.rpc('vocabulary_xp_cohort_entitlements',{p_students:ids});
  if(error||!Array.isArray(data))throw new Error('Cohort ledger unavailable');
  return new Map<string,{entitlement:Ledger;components:Record<string,number>}>(
    data.map(row=>[row.student_id,row]));
}

export function emptyLedgerSummary() {
  return {students:0,openingEarned:0,ledgerEarned:0,pending:0,spent:0,available:0,ambiguousStudents:0};
}

export function recordLedgerTotals(
  summary: {ledger: ReturnType<typeof emptyLedgerSummary>; components: Parts; earnedXpSum: number; zeroXp: number},
  row: {entitlement: Ledger;components: Record<string,number>}
) {
  const e=row.entitlement;
  const keys=['openingEarned','ledgerEarned','entitledEarned','verifiedEarned','pending','spent','available'] as const;
  const valid=(value: number)=>Number.isSafeInteger(value)&&value>=0;
  const parts=Object.entries(categories).map(([key,category])=>[key,row.components[category]??0] as const);
  if(!keys.every(key=>valid(e[key])) || !parts.every(([,value])=>valid(value))
    || parts.reduce((total,[,value])=>total+value,0)!==e.ledgerEarned
    || e.openingEarned+e.ledgerEarned!==e.entitledEarned
    || e.verifiedEarned+e.pending!==e.entitledEarned || e.spent+e.available!==e.verifiedEarned)
    throw new Error('Invalid cohort ledger reconciliation');
  summary.ledger.students++;
  for(const key of ['openingEarned','ledgerEarned','pending','spent','available'] as const)summary.ledger[key]+=e[key];
  if(e.historicalMilestones==='potential_credit_withheld_unresolved')summary.ledger.ambiguousStudents++;
  for(const [key,value] of parts)summary.components[key as keyof Parts]+=value;
  summary.earnedXpSum+=e.entitledEarned;
  if(e.entitledEarned===0)summary.zeroXp++;
}
