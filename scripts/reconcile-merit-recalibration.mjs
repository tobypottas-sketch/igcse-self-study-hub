// Default operation is read-only. The disposable rehearsal also rolls back
// its temporary ledger rows. This tool cannot activate the policy.
import {createHash} from 'node:crypto';
import {Client} from 'pg';
import {atomicMeritCoverage} from '../src/vocabulary/merit-atomic-evaluation.js';
import {filterCurrentVerifiedAdaptiveEvidence} from '../src/vocabulary/adaptive-current-membership.js';
import {validateMeritCoverageSnapshot} from '../src/reporting/merit-coverage-snapshot.js';
import {buildMeritStatus} from '../src/vocabulary/merits.js';
import {protectedMeritOpening} from '../src/vocabulary/merit-recalibration.js';

const mode = process.argv[2] ?? '--report';
const databaseUrl = process.env.MERIT_RECALIBRATION_DATABASE_URL;
if (!databaseUrl || !['--report','--rehearse'].includes(mode)) {
  throw new Error('Set MERIT_RECALIBRATION_DATABASE_URL and choose --report or --rehearse');
}
const rehearse = mode === '--rehearse';
if (rehearse && !['localhost','127.0.0.1','[::1]'].includes(new URL(databaseUrl).hostname)) {
  throw new Error('The rehearsal requires a disposable local database');
}

const db = new Client({connectionString:databaseUrl});
const read = async statement => (await db.query(statement)).rows;
const digest = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');
const group = (rows, key) => {
  const result = new Map();
  for (const row of rows) {
    const id = row[key];
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
};

async function reconcile() {
  await db.query(rehearse ? 'begin isolation level repeatable read' :
    'begin isolation level repeatable read read only');
  await db.query("set local statement_timeout='30s'");
  if (rehearse) {
    await db.query("set local lock_timeout='1s'");
    // Take locks before acquiring any evidence snapshot. A busy writer causes
    // a retryable failure rather than silently dropping concurrent progress.
    await db.query(`lock table public.profiles,public.classes,public.student_class_memberships,
      public.merit_catalogue_revision,public.merit_catalogue_snapshot,public.vocabulary_items,
      public.vocabulary_unit_occurrences,public.vocabulary_contexts,public.vocabulary_unit_activities,
      public.vocabulary_set_members,public.vocabulary_missions,public.vocabulary_unit_mastery,
      public.vocabulary_adaptive_challenges,public.vocabulary_adaptive_completions,
      public.vocabulary_pathway_sets,public.vocabulary_merit_awards in share mode`);
    await db.query('lock table private.merit_v2_openings in share row exclusive mode');
  }
  const [{cutoff, state}] = await read(`select clock_timestamp()::text cutoff,
    public.vocabulary_atomic_merit_catalogue_state() as state`);
  if (!state?.catalogueRevision) throw new Error('Missing merit catalogue revision');
  const publication = await db.query(
    'select version,coverage as units from public.merit_catalogue_snapshot where revision=$1',
    [state.catalogueRevision]
  );
  const {catalogue, setMembers} = state;
  const published = publication.rows[0];
  if (published && !validateMeritCoverageSnapshot(published, catalogue.occurrences)) {
    throw new Error('Invalid published merit coverage');
  }
  const coverageByUnit = published?.units ?? atomicMeritCoverage(catalogue);
  const students = await read(`select p.id,m.merit_pathways_required
    from public.profiles p left join lateral (
      select c.merit_pathways_required from public.student_class_memberships m
      join public.classes c on c.id=m.class_id and c.active
      where m.student_id=p.id and m.ended_at is null order by c.id limit 1
    ) m on true where p.role='student' order by p.id`);
  const missions = await read(`select student_id,unit_number,pathway_id,pathway_stage,
    set_number,completed_at,mission_kind,outcome from public.vocabulary_missions
    where outcome='pass' and mission_kind='pathway'
    order by student_id,completed_at,mission_id`);
  const unitMastery = await read(`select student_id as "studentId",occurrence_id as "occurrenceId",
    contextual_evidence as "contextualEvidence" from public.vocabulary_unit_mastery
    order by student_id,occurrence_id`);
  const awards = await read(`select student_id,merit_number from public.vocabulary_merit_awards
    order by student_id,merit_number`);
  const verified = await read(`select a.student_id,a.unit_number,a.pathway_id,a.set_number,
    a.route_version,a.classification,c.membership_snapshot
    from public.vocabulary_adaptive_completions a join public.vocabulary_adaptive_challenges c
    on c.challenge_id=a.challenge_id where c.status='completed_verified'
    order by a.student_id,a.unit_number,a.pathway_id,a.set_number`);
  const adaptiveCompletions = filterCurrentVerifiedAdaptiveEvidence(verified,setMembers);
  const result = buildMeritStatus({students,missions,unitMastery,awards,adaptiveCompletions,
    coverageByUnit,occurrences:catalogue.occurrences});

  const awardsByStudent=group(awards,'student_id');
  const missionByStudent=group(missions,'student_id');
  const masteryByStudent=group(unitMastery,'studentId');
  const adaptiveByStudent=group(adaptiveCompletions,'student_id');
  const openings=result.map(row => {
    const id=row.studentId;
    const opening=protectedMeritOpening(row,(awardsByStudent.get(id)??[]).map(a=>a.merit_number));
    return {id,...opening,proof:digest([state.catalogueRevision,missionByStudent.get(id)??[],
      masteryByStudent.get(id)??[],adaptiveByStudent.get(id)??[],opening])};
  });

  const totals = openings.reduce((sum,row) => ({
    students:sum.students+1,
    awarded:sum.awarded+row.awardedNumbers.length,
    pending:sum.pending+row.protectedNumbers.length,
    studentsWithPartialProgress:sum.studentsWithPartialProgress+Number(row.progressFifteenths>0)
  }),{students:0,awarded:0,pending:0,studentsWithPartialProgress:0});

  if (rehearse) {
    const stage = row => db.query(`select private.stage_merit_v2_opening(
      $1::uuid,$2::timestamptz,$3::text,$4::integer[],$5::integer[],$6::integer) as installed`,
      [row.id,cutoff,row.proof,row.awardedNumbers,row.protectedNumbers,row.progressFifteenths]);
    for(const row of openings) if (!(await stage(row)).rows[0].installed) throw new Error('Expected empty rehearsal ledger');
    for(const row of openings) if ((await stage(row)).rows[0].installed) throw new Error('Opening replay inserted twice');
    const actual=await read(`select student_id,awarded_numbers,protected_numbers,high_water,progress_fifteenths
      from private.merit_v2_openings order by student_id`);
    if (actual.length!==openings.length || actual.some((a,i)=>{
      const e=openings[i];
      return a.student_id!==e.id || a.high_water!==e.highWater ||
        a.progress_fifteenths!==e.progressFifteenths ||
        JSON.stringify(a.awarded_numbers)!==JSON.stringify(e.awardedNumbers) ||
        JSON.stringify(a.protected_numbers)!==JSON.stringify(e.protectedNumbers);
    })) throw new Error('Protected ledger differs from legacy calculation');
    totals.protectedPendingInRehearsal=actual.reduce((n,row)=>n+row.protected_numbers.length,0);
  }
  return totals;
}

try {
  await db.connect();
  const totals=await reconcile();
  await db.query('rollback');
  console.log(JSON.stringify({mode,...totals}));
} catch (error) {
  // The error detail can contain student identifiers. Keep console output aggregate-only.
  console.error('Merit reconciliation failed', error.code ?? 'validation');
  process.exitCode=1;
} finally {
  await db.end();
}
