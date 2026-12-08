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
