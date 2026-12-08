// V3 operator runner. --report is read-only; --activate/--freeze require
// explicit operator approval and a direct PostgreSQL session connection.
// Never activate before the compatible migration stack and client are deployed.
import {Client} from 'pg';
import {createHash} from 'node:crypto';
import {reconcileMeritCredit} from '../src/vocabulary/merit-v3-accounting.js';

const operation=process.argv[2]??'--report';
const allowed=['--report','--activate','--freeze'];
const databaseUrl=process.env.MERIT_V3_DATABASE_URL;
if(!allowed.includes(operation)||!databaseUrl)
  throw new Error('Set MERIT_V3_DATABASE_URL; choose --report, --activate or --freeze');
const mutation=operation!=='--report';
if(mutation && process.env.MERIT_V3_APPROVAL!==operation.slice(2))
  throw new Error('Explicit V3 production approval is required');
if(mutation && /pooler\./i.test(new URL(databaseUrl).hostname))
  throw new Error('Use a direct/session PostgreSQL connection, not a transaction pooler');

const db=new Client({connectionString:databaseUrl});
const rows=async(sql,params=[]) => (await db.query(sql,params)).rows;
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const integer=value=>{
  const number=Number(value);
  if(!Number.isSafeInteger(number)||number<0)throw new Error('Invalid reconciliation total');
  return number;
};
const stageId=s=>[s.student_id,s.unit_number,s.pathway_id,s.set_number,s.stage].join('|');

// The standard-route writer adds an item to pathway_sets.history only after
// verifying the complete mission and matching the exact published set.
// Do not count a mere passing mission that never advanced the student's set.
// Earliest evidence is retained so pre-V2 stages cannot be re-earned.
const HISTORICAL_STAGES_SQL=`
with standard as (
  select distinct on (m.student_id,m.unit_number,m.pathway_id,m.set_number,m.pathway_stage)
    m.student_id,m.unit_number,m.pathway_id,m.set_number,m.pathway_stage as stage,
    m.recorded_at as first_at,m.mission_id as evidence_id,'standard'::text as route,true as membership_current
  from public.vocabulary_missions m
  join public.vocabulary_pathway_sets s
    on s.student_id=m.student_id and s.unit_number=m.unit_number
    and s.pathway_id=m.pathway_id and s.set_number=m.set_number
  join lateral jsonb_array_elements(s.history) h
    on h->>'missionId'=m.mission_id::text
    and h->>'stage'=m.pathway_stage and h->>'outcome'='pass'
  where m.mission_kind='pathway' and m.outcome='pass' and m.score>=8
    and m.set_number>0 and m.pathway_stage in ('recognise','match','apply','recall','mastery')
    and m.pathway_stage=any(s.completed_stages)
  order by m.student_id,m.unit_number,m.pathway_id,m.set_number,m.pathway_stage,
    m.recorded_at,m.mission_id
), adaptive as (
  select a.student_id,a.unit_number,a.pathway_id,a.set_number,st.stage,
    a.verified_at as first_at,a.challenge_id as evidence_id,'adaptive'::text as route,private.vocabulary_adaptive_membership_is_current(a.challenge_id) as membership_current
  from public.vocabulary_adaptive_completions a
  join public.vocabulary_adaptive_challenges c
    on c.challenge_id=a.challenge_id and c.student_id=a.student_id
    and c.unit_number=a.unit_number and c.pathway_id=a.pathway_id
    and c.set_number=a.set_number and c.route_version=a.route_version
  cross join (values ('recall'),('mastery')) st(stage)
  where a.classification='verified_accelerated' and c.status='completed_verified'
    and a.unit_number=4 and a.pathway_id in ('meaning','context')
    and a.route_version=1 and not c.assistance_used and a.set_number>0
    and (select count(*) from public.vocabulary_adaptive_assignments q
      join public.vocabulary_adaptive_attempts t on t.challenge_id=q.challenge_id
        and t.question_id=q.question_id
      where q.challenge_id=a.challenge_id and q.stage=st.stage
        and t.correct and t.typed and not t.assisted)=10
    and (select count(*) from public.vocabulary_adaptive_assignments q
      where q.challenge_id=a.challenge_id and q.stage=st.stage)=10
), first_proof as (
  select distinct on (student_id,unit_number,pathway_id,set_number,stage)
    student_id,unit_number,pathway_id,set_number,stage,first_at,evidence_id,route,membership_current
  from (select * from standard union all select * from adaptive) evidence
  order by student_id,unit_number,pathway_id,set_number,stage,first_at,evidence_id
), published as (
  select m.unit_number,m.pathway_id,m.set_number
  from public.vocabulary_set_members m
  join public.vocabulary_unit_occurrences o
    on o.unit_number=m.unit_number and o.occurrence_id=m.occurrence_id
  where o.active and o.status='live'
  group by 1,2,3 having count(*)=10 and count(distinct m.occurrence_id)=10
)
select f.student_id,f.unit_number,f.pathway_id,f.set_number,f.stage,
  f.first_at::text,f.evidence_id,f.route,
  (f.first_at >= (select cutoff from private.merit_v2_policy where singleton)
    and p.unit_number is not null and f.membership_current) as eligible_since_v2
from first_proof f left join published p using(unit_number,pathway_id,set_number)
order by f.student_id,f.unit_number,f.pathway_id,f.set_number,f.stage
`;

const SNAPSHOT_SQL=`
select p.id as student_id,coalesce(o.progress_fifteenths,0) as opening,
  coalesce(w.credit_fifteenths,0) as wallet,
  coalesce(e.earned,0) as earned,
  coalesce(w.high_water,0) as high_water,
  (o.student_id is not null) has_opening,
  (select count(*)::int from public.vocabulary_merit_awards a
    where a.student_id=p.id) as confirmed,
  cardinality(private.merit_v2_pending_numbers(p.id)) as pending
from public.profiles p
left join private.merit_v2_openings o on o.student_id=p.id
left join private.merit_v2_wallets w on w.student_id=p.id
left join lateral (select count(*)::int earned from private.merit_v2_earnings e
  where e.student_id=p.id) e on true
where p.role='student' order by p.id
`;

async function obtainBoundary(){
  await db.query("set local lock_timeout='1s'");
  // SHARE blocks mission writers and teacher confirmations until the snapshot
  // commits. A busy writer fails quickly instead of losing earned evidence.
  await db.query(`lock table public.profiles,public.classes,
    public.student_class_memberships,public.teacher_classes,
    public.vocabulary_missions,public.vocabulary_pathway_sets,
    public.vocabulary_adaptive_challenges,public.vocabulary_adaptive_completions,
    public.vocabulary_adaptive_assignments,public.vocabulary_adaptive_attempts,
    public.vocabulary_set_members,public.vocabulary_unit_occurrences,
    public.vocabulary_merit_awards,private.merit_v2_openings,
    private.merit_v2_wallets,private.merit_v2_earnings in share mode nowait`);
  await db.query('lock table private.merit_v3_policy in share row exclusive mode nowait');
}

async function buildSnapshot(){
  const [v2]=await rows('select mode,cutoff::text as cutoff from private.merit_v2_policy where singleton');
  const [v3]=await rows('select mode,activated_at::text as activated_at from private.merit_v3_policy where singleton');
  if(v2?.mode!=='active'||!v2.cutoff)
    throw new Error('V2 active ledger and cutoff required');
  const students=await rows(SNAPSHOT_SQL);
  const stages=await rows(HISTORICAL_STAGES_SQL);
  const counts=new Map();
  const ids=new Set();
  for(const stage of stages){
    if(ids.has(stageId(stage)))throw new Error('Duplicate canonical stage in snapshot');
    ids.add(stageId(stage));
    if(stage.eligible_since_v2)
      counts.set(stage.student_id,(counts.get(stage.student_id)??0)+1);
  }
  const projected=[];
  let confirmed=0,pending=0,newStages=0,merits=0,residual=0,affected=0;
  for(const s of students){
    const opening=integer(s.opening),wallet=integer(s.wallet),
      earned=integer(s.earned),oldHigh=integer(s.high_water);
    const n=counts.get(s.student_id)??0;
    if(!s.has_opening&&(wallet!==0||earned!==0||oldHigh!==0||integer(s.confirmed)>0||integer(s.pending)>0))
      throw new Error('Unprotected legacy profile detected');
    const result=reconcileMeritCredit({
      openingFifteenths:opening,walletFifteenths:wallet,v2Earned:earned,newStages:n
    });
    projected.push({studentId:s.student_id,opening,wallet,earned,oldHigh,newStages:n,
      ...result,confirmed:integer(s.confirmed),pending:integer(s.pending)});
    confirmed+=integer(s.confirmed);pending+=integer(s.pending);
    newStages+=n;merits+=result.additionalMerits;residual+=result.residualUnits;
    if(result.additionalMerits)affected++;
  }
  if(projected.length!==students.length)throw new Error('Student roster changed');
  return {v2,v3,stages,projected,totals:{
    profiles:students.length,confirmed,pending,newStages,additionalMerits:merits,
    affectedStudents:affected,residualUnits:residual,
    adaptiveVerifiedCompletions:stages.filter(s=>s.route==='adaptive').length/2
  }};
}
async function assignedReport(projected){
  const actor=process.env.MERIT_V3_OWNER_PROFILE_ID;
  if(!actor)return null;
  if(!/^[0-9a-f-]{36}$/i.test(actor))throw new Error('Invalid owner profile ID');
  const assigned=await rows(`select distinct m.student_id
    from public.teacher_classes t
    join public.classes c on c.id=t.class_id and c.active
    join public.student_class_memberships m on m.class_id=c.id and m.ended_at is null
    join public.profiles p on p.id=m.student_id and p.active and p.role='student'
    where t.teacher_id=$1`,[actor]);
  const ids=new Set(assigned.map(x=>x.student_id));
  const own=projected.filter(s=>ids.has(s.studentId));
  return {students:own.length,confirmed:own.reduce((v,s)=>v+s.confirmed,0),
    pending:own.reduce((v,s)=>v+s.pending,0),
    newStages:own.reduce((v,s)=>v+s.newStages,0),
    additionalMerits:own.reduce((v,s)=>v+s.additionalMerits,0),
    affectedStudents:own.filter(s=>s.additionalMerits>0).length};
}
async function activate(snapshot){
  if(snapshot.v3?.mode==='active')
    return {alreadyActive:true}; // validated only after the lock
  if(snapshot.v3?.mode!=='standby')throw new Error('V3 must be standby');
  const [{activated_at:activatedAt}]=await rows('select clock_timestamp()::text as activated_at');
  // One evidence digest per learner. Re-activation never overwrites an opening.
  const evidence=new Map();
  for(const stage of snapshot.stages){
    if(!evidence.has(stage.student_id))evidence.set(stage.student_id,[]);
    evidence.get(stage.student_id).push([stageId(stage),stage.first_at,stage.evidence_id,stage.eligible_since_v2]);
  }
  const openings=snapshot.projected.map(s=>({
    student_id:s.studentId,activated_at:activatedAt,
    source_digest:sha([snapshot.v2.cutoff,evidence.get(s.studentId)??[],
      s.opening,s.wallet,s.earned,s.oldHigh,s.confirmed,s.pending]),
    opening_fifteenths:s.opening,v2_wallet_fifteenths:s.wallet,
    v2_earned_merits:s.earned,eligible_new_stages:s.newStages,
    original_high_water:s.oldHigh,reconciled_merits:s.additionalMerits,
    residual_units:s.residualUnits
  }));
  if((await db.query(`insert into private.merit_v3_openings
    (student_id,activated_at,source_digest,opening_fifteenths,
     v2_wallet_fifteenths,v2_earned_merits,eligible_new_stages,
     original_high_water,reconciled_merits,residual_units)
    select student_id,activated_at,source_digest,opening_fifteenths,
     v2_wallet_fifteenths,v2_earned_merits,eligible_new_stages,
     original_high_water,reconciled_merits,residual_units
    from jsonb_to_recordset($1::jsonb) x(
      student_id uuid,activated_at timestamptz,source_digest text,
      opening_fifteenths integer,v2_wallet_fifteenths integer,
      v2_earned_merits integer,eligible_new_stages integer,
      original_high_water integer,reconciled_merits integer,residual_units integer)`,
    [JSON.stringify(openings)])).rowCount!==openings.length)
    throw new Error('V3 opening count mismatch');
  if((await db.query(`insert into private.merit_v3_wallets(student_id,residual_units,high_water)
    select student_id,residual_units,original_high_water+reconciled_merits
    from private.merit_v3_openings`)).rowCount!==openings.length)
    throw new Error('V3 wallet count mismatch');

  const stageEntries=snapshot.stages.map(s=>({
    student_id:s.student_id,unit_number:s.unit_number,pathway_id:s.pathway_id,
    set_number:s.set_number,stage:s.stage,verified_at:s.first_at,
    source:'reconciliation',source_evidence_id:s.evidence_id
  }));
  if((await db.query(`insert into private.merit_v3_stage_credits
     (student_id,unit_number,pathway_id,set_number,stage,verified_at,source,source_evidence_id)
    select student_id,unit_number,pathway_id,set_number,stage,verified_at,source,source_evidence_id
    from jsonb_to_recordset($1::jsonb) x(student_id uuid,unit_number int,
      pathway_id text,set_number int,stage text,verified_at timestamptz,
      source text,source_evidence_id uuid)`,[JSON.stringify(stageEntries)])).rowCount!==stageEntries.length)
    throw new Error('Canonical stage ledger count mismatch');
  const [earned]=await rows(`with minted as (
      insert into private.merit_v3_earnings
        (student_id,merit_number,school_day,daily_slot,earned_at,source)
      select o.student_id,o.original_high_water+n,
        (o.activated_at at time zone 'Asia/Shanghai')::date,n,
        o.activated_at,'retrospective'
      from private.merit_v3_openings o
      cross join lateral generate_series(1,o.reconciled_merits) n
      returning 1
    ) select count(*)::int n from minted`);
  if(earned.n!==snapshot.totals.additionalMerits)
    throw new Error('Retrospective merit count mismatch');

  // Confirm exact conversion parity with the database's authoritative
  // integer function for every staged learner before policy switches.
  const [mismatch]=await rows(`select count(*)::int n from private.merit_v3_openings o
     cross join lateral private.merit_v3_reconcile_units(
       o.opening_fifteenths,o.v2_wallet_fifteenths,
       o.v2_earned_merits,o.eligible_new_stages) b
     where b.additional_merits<>o.reconciled_merits
       or b.residual_units<>o.residual_units`);
  if(mismatch.n)throw new Error('V3 database/JavaScript accounting differs');
  const switched=await db.query(`update private.merit_v3_policy
     set mode='active',activated_at=$1,source_v2_cutoff=$2
     where singleton and mode='standby'`,[activatedAt,snapshot.v2.cutoff]);
  if(switched.rowCount!==1)throw new Error('V3 activation did not switch');
  const [pending]=await rows(`select coalesce(sum(cardinality(
    private.merit_v2_pending_numbers(o.student_id))),0)::int n
    from private.merit_v3_openings o`);
  if(pending.n!==snapshot.totals.pending+snapshot.totals.additionalMerits)
    throw new Error('Retrospective pending projection differs');
  return {activatedAt,verifiedPending:pending.n};
}
async function freeze(){
  const state=await db.query(`update private.merit_v3_policy
    set mode='frozen',frozen_at=clock_timestamp()
    where singleton and mode='active' returning frozen_at::text`);
  if(state.rowCount!==1)throw new Error('V3 is not active');
  return {frozen:true,frozenAt:state.rows[0].frozen_at};
}
try{
  await db.connect();
  await db.query(operation==='--report'
    ? 'begin isolation level repeatable read read only'
    : 'begin isolation level repeatable read');
  await db.query("set local statement_timeout='60s'");
  if(operation!=='--report')await obtainBoundary();
  const snapshot=operation==='--freeze'?null:await buildSnapshot();
  const result=operation==='--freeze'?await freeze():
    operation==='--activate'?await activate(snapshot):{};
  const owner=snapshot?await assignedReport(snapshot.projected):null;
  await db.query(mutation?'commit':'rollback');
  console.log(JSON.stringify({operation,cutoff:snapshot?.v2.cutoff,
    ...snapshot?.totals,...(owner?{ownerAssignedClasses:owner}:{}),...result}));
}catch(error){
  await db.query('rollback').catch(()=>{});
  console.error('V3 reconciliation failed',error.code??'validation');
  process.exitCode=1;
}finally{await db.end()}
