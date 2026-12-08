import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import pg from 'pg';

const url=process.env.MERIT_V3_TEST_DATABASE_URL;
const owner='00000000-0000-4000-8000-000000000002';
if(!url)throw new Error('Disposable MERIT_V3_TEST_DATABASE_URL is mandatory');
const run=(operation,approval)=>{
 const cmd=spawnSync(process.execPath,['scripts/reconcile-merit-v3.mjs',operation],{
  env:{...process.env,MERIT_V3_DATABASE_URL:url,MERIT_V3_OWNER_PROFILE_ID:owner,
   ...(approval?{MERIT_V3_APPROVAL:approval}:{MERIT_V3_APPROVAL:''})},
  encoding:'utf8',timeout:20000
 });
 return {status:cmd.status,stdout:cmd.stdout,stderr:cmd.stderr};
};
test('transactional V3 report, bounded lock failure, replay and emergency freeze', {timeout:90000},async()=>{
 const client=new pg.Client({connectionString:url});
 await client.connect();
 try{
  const report=run('--report');
  assert.equal(report.status,0,report.stderr);
  const summary=JSON.parse(report.stdout);
  assert.equal(summary.profiles,1);
  assert.equal(summary.newStages,8);
  assert.equal(summary.additionalMerits,1);
  assert.equal(summary.ownerAssignedClasses.students,1);
  assert.equal(summary.ownerAssignedClasses.additionalMerits,1);
  // A concurrent learning transaction must make activation fail closed and
  // without partial entitlements, not wait indefinitely or skip evidence.
  await client.query('begin');
  await client.query('lock table public.vocabulary_missions in row exclusive mode');
  const denied=run('--activate','activate');
  assert.notEqual(denied.status,0);
  const [unchanged]= (await client.query(`
    select mode from private.merit_v3_policy where singleton`)).rows;
  assert.equal(unchanged.mode,'standby');
  await client.query('rollback');

  const activated=run('--activate','activate');
  assert.equal(activated.status,0,activated.stderr);
  const result=JSON.parse(activated.stdout);
  assert.equal(result.additionalMerits,1);
  assert.equal(result.verifiedPending,1);
  const [state]=(await client.query(`
    select p.mode,w.high_water,w.residual_units,
      private.merit_v2_pending_numbers(o.student_id) pending
    from private.merit_v3_policy p
    cross join private.merit_v3_openings o
    join private.merit_v3_wallets w using(student_id)
    where p.singleton`)).rows;
  assert.deepEqual({mode:state.mode,highWater:state.high_water,
    units:state.residual_units,pending:state.pending},
    {mode:'active',highWater:1,units:0,pending:[1]});
  assert.equal((await client.query(`
    select count(*)::int n from private.merit_v3_stage_credits`)).rows[0].n,8);

  const retried=run('--activate','activate');
  assert.equal(retried.status,0,retried.stderr);
  assert.equal(JSON.parse(retried.stdout).alreadyActive,true);
  assert.equal((await client.query(`
    select count(*)::int n from private.merit_v3_earnings`)).rows[0].n,1);

  // Two concurrent legitimate stage-settlement attempts may see the same
  // canonical identity; exactly one can add 15 accounting units.
  const pair=[new pg.Client({connectionString:url}),new pg.Client({connectionString:url})];
  await Promise.all(pair.map(c=>c.connect()));
  try{
    const student='00000000-0000-4000-8000-000000000001';
    const evidence='00000000-0000-4000-8000-000000000009';
    const results=await Promise.all(pair.map(c=>c.query(
      'select private.merit_v3_record_stage($1,$2,$3,$4,$5,$6,$7)',
      [student,4,'meaning',3,'recognise','standard',evidence])));
    assert.equal(results.length,2);
    const [afterStage]=(await client.query(`
      select count(*)::int n from private.merit_v3_stage_credits
      where student_id=$1`,[student])).rows;
    assert.equal(afterStage.n,9);
    const [wallet]=(await client.query(`
      select residual_units from private.merit_v3_wallets where student_id=$1`,[student])).rows;
    assert.equal(wallet.residual_units,15);
    // Atomic teacher confirmation is permitted through the existing
    // authorised numbered-entitlement boundary; retries preserve attribution.
    await Promise.all(pair.map(c=>c.query(
      "select set_config('request.jwt.claim.role','service_role',false)")));
    const selection=JSON.stringify([{studentId:student,number:1}]);
    const confirmed=await Promise.all(pair.map(c=>c.query(
      'select public.confirm_numbered_merits($1,$2::jsonb) result',
      [owner,selection])));
    assert.equal(confirmed.length,2);
    const [award]=(await client.query(`
      select count(*)::int n,min(awarded_by) awarding_teacher
      from public.vocabulary_merit_awards where student_id=$1 and merit_number=1`,
      [student])).rows;
    assert.equal(award.n,1);
    assert.equal(award.awarding_teacher,owner);
  }finally{await Promise.all(pair.map(c=>c.end()));}
  const [permissions]=(await client.query(`
    select has_function_privilege('authenticated',
      'private.merit_v3_record_stage(uuid,integer,text,integer,text,text,uuid)',
      'EXECUTE') can_earn`)).rows;
  assert.equal(permissions.can_earn,false);

  const frozen=run('--freeze','freeze');
  assert.equal(frozen.status,0,frozen.stderr);
  assert.equal(JSON.parse(frozen.stdout).frozen,true);
  assert.equal((await client.query(`
    select mode from private.merit_v3_policy where singleton`)).rows[0].mode,'frozen');
  // The V2 mode remains technically active but both trusted V2 and V3
  // earning gates must reject new credits while V3 is frozen.
  assert.equal((await client.query(`
    select count(*)::int n from private.merit_v2_earnings`)).rows[0].n,0);
 }finally{
  await client.query('rollback').catch(()=>{});
  await client.end();
 }
});
