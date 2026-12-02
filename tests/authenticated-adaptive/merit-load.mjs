import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {buildMeritCoverageSnapshot,validateMeritCoverageSnapshot} from '../../src/reporting/merit-coverage-snapshot.js';

const url = new URL(process.env.DB_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.port, '54322');
assert.equal(url.pathname, '/postgres');
const pool = new pg.Pool({connectionString:url.href,max:48});
const query = (sql, args) => pool.query(sql, args);
const id = n => '49800400-0000-4000-8000-' + String(n).padStart(12,'0');
const students = Array.from({length:40},(_,i)=>id(i+1));
const teachers = [id(101),id(102),id(103)];
const outsider = id(111);
const administrator = id(112);
const classroom = id(201);
const publish = `select public.publish_merit_catalogue(revision,$1,$2)
  from public.merit_catalogue_revision where singleton`;
const outsideClass = id(202);
const read = (db, all, revision = null) => db.query(
  'select public.read_conditional_merit_inputs($1,$2) as result',[all,revision]
).then(({rows})=>rows[0].result);
const full = (db, all) => db.query(
  'select public.read_fast_merit_inputs($1) as result',[all]
).then(({rows})=>rows[0].result);

async function as(role, actor, run) {
  const db=await pool.connect();
  try {
    await db.query('begin');
    await db.query(role==='authenticated' ? 'set local role authenticated' : 'set local role service_role');
    await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true),set_config('request.jwt.claims',$3,true),set_config('statement_timeout','8s',true)",
      [actor??'',role,JSON.stringify({sub:actor,role})]);
    const result=await run(db);
    await db.query('commit');
    return result;
  } catch(error) {
    await db.query('rollback');
    throw error;
  } finally {
    db.release();
  }
}

const teacherRead = (revision, actor=teachers[0], all=false) =>
  as('authenticated',actor,db=>read(db,all,revision));
async function equivalent(actor=teachers[0],all=false,previous=null) {
  return as('authenticated',actor,async db=>{
    // Both reads see the same snapshot during the equivalence check.
    let candidate=await read(db,all,previous);
    if(candidate.state==='scope_changed')candidate=await read(db,all);
    const baseline=await full(db,all);
    const {revision,...payload}=candidate;
    assert.match(revision,/^[a-f0-9]{64}\.[a-f0-9]{64}$/);
    assert.deepEqual(payload,baseline);
    return candidate;
  });
}

async function seed() {
  for(const [ids,role] of [[students.concat(outsider),'student'],[teachers,'teacher'],[[administrator],'admin']]){
    await query("insert into auth.users(id,email) select actor,actor||'@merit-load.synthetic.invalid' from unnest($1::uuid[]) x(actor)",[ids]);
    await query("insert into public.profiles(id,role,display_name,school_email,active,must_change_password) select actor,$2,actor::text,actor||'@merit-load.synthetic.invalid',true,false from unnest($1::uuid[]) x(actor)",[ids,role]);
  }
  await query("insert into public.classes(id,class_name) values($1,'Merit benchmark'),($2,'Merit benchmark outside')",[classroom,outsideClass]);
  await query('insert into public.teacher_classes(teacher_id,class_id) select unnest($1::uuid[]),$2',[teachers,classroom]);
  await query('insert into public.student_class_memberships(student_id,class_id) select unnest($1::uuid[]),$2',[students,classroom]);
  await query('insert into public.student_class_memberships(student_id,class_id) values($1,$2)',[outsider,outsideClass]);
  await query(`insert into public.vocabulary_unit_mastery(student_id,occurrence_id,status,contextual_evidence)
    select actor,occurrence_id,'building','{"pathwayProgress":{"meaning":{"recognise":3}}}'
    from unnest($1::uuid[]) x(actor)
    cross join (select occurrence_id from public.vocabulary_unit_occurrences where active and status='live' and unit_number=4 order by occurrence_id limit 32) words`,[students]);
  await query(`insert into public.vocabulary_global_mastery(student_id,vocabulary_id,status)
    select distinct student_id,vocabulary_id,'building' from public.vocabulary_unit_mastery
    join public.vocabulary_unit_occurrences using(occurrence_id) where student_id=any($1)`,[students]);
  const {rows:[{catalogue}]}=await query("select public.export_merit_catalogue()->'catalogue' as catalogue");
  const coverage=buildMeritCoverageSnapshot(catalogue);
  assert.equal(validateMeritCoverageSnapshot(coverage,catalogue.occurrences),true);
  await query(publish,[coverage.version,coverage.units]);
  const {rows:words}=await query(`select occurrence_id,vocabulary_id from public.vocabulary_unit_occurrences
    where active and status='live' and unit_number=4 order by occurrence_id limit 32`);
  return {words,coverage};
}

async function checkInvalidation(words,coverage) {
  let snapshot=await equivalent();
  assert.equal(snapshot.inputs.students.length,40);
  const initial=snapshot.revision;
  assert.equal((await teacherRead(initial)).state,'unchanged');
  const adminRoster=(await equivalent(administrator,true)).inputs.students.map(student=>student.id);
  for(const actor of [...students,outsider])assert.ok(adminRoster.includes(actor));
  await assert.rejects(teacherRead(initial,teachers[0],true),{code:'42501'});
  await assert.rejects(teacherRead(initial,students[0]),{code:'42501'});
  await assert.rejects(teacherRead(initial,outsider),{code:'42501'});
  assert.equal(await as('authenticated',students[0],db=>db.query(
    'select count(*)::int as visible from private.merit_notification_revisions'
  ).then(({rows})=>rows[0].visible)),0);
  assert.equal(await as('authenticated',teachers[0],db=>db.query(
    'select count(*)::int as visible from private.merit_notification_revisions where student_id=$1',[outsider]
  ).then(({rows})=>rows[0].visible)),0);

  async function changed(sql,args) {
    await query(sql,args);
    const next=await equivalent(teachers[0],false,snapshot.revision);
    assert.notEqual(next.revision,snapshot.revision);
    snapshot=next;
    return next;
  }
  const [student,other]=students;
  const word=words[0].occurrence_id;
  await query("update public.vocabulary_unit_mastery set status='secure' where student_id=$1 and occurrence_id=$2",[student,word]);
  assert.equal((await teacherRead(initial)).state,'unchanged');
  await query("insert into public.vocabulary_unit_mastery(student_id,occurrence_id,contextual_evidence) values($1,$2,'{\"pathwayProgress\":{}}')",[outsider,word]);
  assert.equal((await teacherRead(initial)).state,'unchanged');
  await changed("update public.vocabulary_unit_mastery set contextual_evidence='{\"pathway_progress\":{\"context\":{}}}' where student_id=$1 and occurrence_id=$2",[student,word]);
  await changed('delete from public.vocabulary_unit_mastery where student_id=$1 and occurrence_id=$2',[student,word]);
  const mission=randomUUID();
  await query(`insert into public.vocabulary_mission_starts(mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage,set_number)
    values($1,$2,4,'pathway','meaning','recognise',1)`,[mission,student]);
  await changed(`insert into public.vocabulary_missions(mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage,practice_family,mission_size,score,stars,best_streak,completed_at,set_number)
    values($1,$2,4,'pathway','meaning','recognise','meaning',10,10,3,10,now(),1)`,[mission,student]);
  await changed('delete from public.vocabulary_missions where mission_id=$1',[mission]);
  await changed('insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by) values($1,1,$2)',[student,teachers[0]]);
  await changed('update public.vocabulary_merit_awards set merit_number=2 where student_id=$1',[student]);
  await changed('delete from public.vocabulary_merit_awards where student_id=$1',[student]);
  await changed("update public.profiles set display_name='Corrected synthetic name' where id=$1",[student]);
  await changed('update public.classes set merit_pathways_required=3 where id=$1',[classroom]);
  assert.equal((await changed('update public.profiles set active=false where id=$1',[other])).inputs.students.length,39);
  await changed('update public.profiles set active=true where id=$1',[other]);
  assert.equal((await changed('update public.student_class_memberships set class_id=$2 where student_id=$1',[other,outsideClass])).inputs.students.length,39);
  await changed('update public.student_class_memberships set class_id=$2 where student_id=$1',[other,classroom]);
  assert.equal((await changed('update public.classes set active=false where id=$1',[classroom])).inputs.students.length,0);
  await changed('update public.classes set active=true where id=$1',[classroom]);
  await query('delete from public.teacher_classes where teacher_id=$1',[teachers[0]]);
  assert.deepEqual(await teacherRead(snapshot.revision),{state:'scope_changed'});
  snapshot=await equivalent();
  assert.equal(snapshot.inputs.assignedClassCount,0);
  assert.deepEqual(snapshot.inputs.students,[]);
  await changed('insert into public.teacher_classes(teacher_id,class_id) values($1,$2)',[teachers[0],classroom]);
  await query('update public.profiles set must_change_password=true where id=$1',[teachers[0]]);
  await assert.rejects(teacherRead(snapshot.revision),{code:'42501'});
  await query('update public.profiles set must_change_password=false, active=false where id=$1',[teachers[0]]);
  await assert.rejects(teacherRead(snapshot.revision),{code:'42501'});
  await query('update public.profiles set active=true where id=$1',[teachers[0]]);
  await query('update public.vocabulary_unit_occurrences set active=active where occurrence_id=$1',[word]);
  assert.equal((await teacherRead(snapshot.revision)).state,'stale');
  await changed(publish,[coverage.version,coverage.units]);
  const corrected=structuredClone(coverage.units);
  assert.equal(corrected[4].meaning.available,true);
  corrected[4].meaning={available:false,occurrenceIds:[]};
  await changed(publish,[coverage.version,corrected]);
  await changed(publish,[coverage.version,coverage.units]);
  await changed('truncate table public.vocabulary_merit_awards');
  console.log('Scoped payload equivalence, invalidation, and role checks passed');
}

async function benchmark(words, size, conditional) {
  const measurements={unchanged:[],full:[],submission:[]};
  const payloadBytes={unchanged:[],full:[]};
  let fullReads=0;
  let timeouts=0;
  const attemptIds=[];
  const revisions=new Map();
  async function poll(actor,force=false) {
    await as('authenticated',actor,async db=>{
      const started=performance.now();
      const value=conditional ? await read(db,false,force?null:revisions.get(actor)) : await full(db,false);
      const ms=performance.now()-started;
      assert.ok(['ready','unchanged'].includes(value.state));
      if(value.state==='ready')fullReads++;
      if(value.revision)revisions.set(actor,value.revision);
      const group=value.state==='ready'?'full':'unchanged';
      measurements[group].push(ms);
      payloadBytes[group].push(Buffer.byteLength(JSON.stringify(value)));
    });
  }
  async function commit(actor, word, round) {
    await as('service_role',actor,async db=>{
      const {rows:[expected]}=await db.query(`select
        (select updated_at::text from public.vocabulary_global_mastery where student_id=$1 and vocabulary_id=$2) as global_updated,
        (select updated_at::text from public.vocabulary_unit_mastery where student_id=$1 and occurrence_id=$3) as unit_updated`,
        [actor,word.vocabulary_id,word.occurrence_id]);
      const attemptId=randomUUID();
      const payload={
        attempt_id:attemptId, student_id:actor, update_mastery:true, app_key:'vocabulary_paraphrase',
        event_type:'question_attempt', activity_id:word.occurrence_id, mode:'practice', score:1,max_score:1,
        vocabulary_id:word.vocabulary_id,occurrence_id:word.occurrence_id,
        expected_global_exists:expected.global_updated!==null,expected_unit_exists:expected.unit_updated!==null,
        expected_global_updated_at:expected.global_updated,expected_unit_updated_at:expected.unit_updated,
        global_status:'building',unit_status:'building',
        unit_contextual_evidence:{pathwayProgress:{meaning:{recognise:(conditional?20:0)+round}}}
      };
      const save=async()=> (await db.query('select public.commit_vocabulary_attempt($1) as result',[payload])).rows[0].result;
      const started=performance.now();
      const first=await save();
      measurements.submission.push(performance.now()-started);
      assert.equal(first.committed,true);
      attemptIds.push({attemptId,actor,payload});
    });
  }
  async function wave(work) {
    const results=await Promise.allSettled(work);
    for(const result of results){
      if(result.status==='fulfilled')continue;
      if(result.reason.code==='57014')timeouts++;
      else throw result.reason;
    }
  }
  for(let round=1;round<=12;round++){
    const word=words[round];
    await wave([...students.slice(0,size).map(actor=>commit(actor,word,round)),...teachers.map(actor=>poll(actor))]);
    await wave(teachers.map(actor=>poll(actor)));
    await wave(teachers.map(actor=>poll(actor)));
    // Force full reads during the same load sequence to collect both distributions.
    if(round%3===0)await wave(teachers.map(actor=>poll(actor,true)));
  }
  for(const {attemptId,actor,payload} of attemptIds.filter((_,i)=>i%size===0)){
    const retry=await as('service_role',actor,db=>db.query(
      'select public.commit_vocabulary_attempt($1) as result',[payload]
    ).then(({rows})=>rows[0].result));
    assert.equal(retry.duplicate,true,`ambiguous response replay: ${attemptId}`);
  }
  const persisted=await query('select count(*)::int as saved from public.activity_events where attempt_id=any($1)',[attemptIds.map(x=>x.attemptId)]);
  assert.equal(persisted.rows[0].saved,attemptIds.length);
  function summary(values){
    const sorted=values.toSorted((a,b)=>a-b);
    const quantile=p=>Number(sorted[Math.ceil(p*sorted.length)-1]?.toFixed(2));
    return sorted.length ? {n:sorted.length,p50:quantile(.5),p95:quantile(.95),p99:quantile(.99),max:quantile(1)} : null;
  }
  const output={size,conditional,fullReads,timeouts,timeoutRate:timeouts/(12*size+120),
    measuredRpcQueries:12*size+120,verifiedWrites:persisted.rows[0].saved,
    ms:Object.fromEntries(Object.entries(measurements).map(([k,v])=>[k,summary(v)])),
    bytes:Object.fromEntries(Object.entries(payloadBytes).map(([k,v])=>[k,summary(v)]))};
  console.log(JSON.stringify(output));
  assert.equal(timeouts,0);
  assert.equal(attemptIds.length,12*size);
  if(conditional){
    assert.ok(fullReads<120);
    assert.ok(output.ms.unchanged.p95<100);
    assert.ok(output.ms.full.p95<1000);
    assert.ok(output.ms.submission.p95<500);
  }
}

async function buffers() {
  await as('authenticated',teachers[0],async db=>{
    const ready=await read(db,false);
    for(const [label,sql,args] of [
      ['baseline','select public.read_fast_merit_inputs(false)',[]],
      ['conditional unchanged','select public.read_conditional_merit_inputs(false,$1)',[ready.revision]],
      ['conditional full','select public.read_conditional_merit_inputs(false,null)',[]]
    ]){
      const {rows}=await db.query('explain (analyze,buffers,format json) '+sql,args);
      const [{Plan:plan,'Execution Time':ms}]=rows[0]['QUERY PLAN'];
      console.log(JSON.stringify({label,ms,bufferHits:plan['Shared Hit Blocks'],bufferReads:plan['Shared Read Blocks']}));
    }
  });
}

try {
  const {words,coverage}=await seed();
  assert.equal(words.length,32);
  await checkInvalidation(words,coverage);
  for(const size of [13,20,40]){
    await query('alter table public.vocabulary_unit_mastery disable trigger merit_notification_mastery_update');
    try { await benchmark(words,size,false); }
    finally { await query('alter table public.vocabulary_unit_mastery enable trigger merit_notification_mastery_update'); }
    await benchmark(words,size,true);
  }
  await buffers();
} finally {
  await pool.end();
}
