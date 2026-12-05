import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {promisify} from 'node:util';

const url=process.env.MERIT_RECALIBRATION_TEST_DATABASE_URL;
const execute=promisify(execFile);
test('operator cutover reconciles new commits, survives replay and freezes without losing earnings',
  {skip:!url,timeout:30000}, async()=>{
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname));
  const {Client}=await import('pg');
  const owner=new Client({connectionString:url});
  const writer=new Client({connectionString:url});
  await owner.connect();
  await writer.connect();
  const run=async mode=>{
    const {stdout}=await execute(process.execPath,['scripts/reconcile-merit-recalibration.mjs','--'+mode],
      {env:{...process.env,MERIT_RECALIBRATION_DATABASE_URL:url,MERIT_RECALIBRATION_APPROVAL:mode}});
    return JSON.parse(stdout);
  };
  try {
    assert.equal((await owner.query("select to_regclass('public.profiles') as existing")).rows[0].existing,null);
    const fixture=await readFile('tests/merit-recalibration-runtime.test.sql','utf8');
    const setup=fixture.slice(fixture.indexOf('do $$'),fixture.indexOf('\\ir '));
    await owner.query(setup);
    await owner.query(`alter table public.classes add column merit_pathways_required int default 2;
      alter table public.vocabulary_adaptive_challenges add column status text;
      create table public.merit_catalogue_revision(singleton boolean,revision uuid);
      create table public.merit_catalogue_snapshot(revision uuid,version text,coverage jsonb);
      create table public.vocabulary_missions(student_id uuid,unit_number int,pathway_id text,
        pathway_stage text,set_number int,completed_at timestamptz,mission_id uuid default gen_random_uuid(),
        mission_kind text,outcome text);
      create table public.vocabulary_unit_mastery(student_id uuid,occurrence_id text,contextual_evidence jsonb);
      create table public.vocabulary_items(id int);
      create table public.vocabulary_contexts(id int);
      create table public.vocabulary_unit_activities(id int);
      insert into public.merit_catalogue_revision values(true,gen_random_uuid());
      insert into public.merit_catalogue_snapshot select revision,'canonical-readiness-v1','{}' from public.merit_catalogue_revision;
      create function public.vocabulary_atomic_merit_catalogue_state() returns jsonb language sql as
        $$select jsonb_build_object('catalogueRevision',revision,'setMembers','[]'::jsonb,
          'catalogue','{"occurrences":[],"items":[],"contexts":[],"activities":[]}'::jsonb)
          from public.merit_catalogue_revision where singleton$$;`);
    for (const migration of ['20261205123000_merit_recalibration_ledger.sql','20261205124000_merit_recalibration_runtime.sql']) {
      await owner.query(await readFile('supabase/migrations/'+migration,'utf8'));
    }
    const s='00000000-0000-4000-8000-000000000001';
    const t='00000000-0000-4000-8000-000000000002';
    await owner.query("insert into public.profiles(id,role) values($1,'student'),($2,'teacher')",[s,t]);
    await owner.query("insert into public.vocabulary_merit_awards select $1,n,$2 from generate_series(1,16) n",[s,t]);
    await owner.query(`insert into public.vocabulary_missions(student_id,unit_number,pathway_id,pathway_stage,set_number,completed_at,mission_kind,outcome)
      select $1,4,'meaning','mastery',n,now(),'pathway','pass' from generate_series(1,115) n`,[s]);

    assert.equal((await run('report')).pending,7);
    const staged=await run('rehearse');
    assert.equal(staged.protectedPending,7);
    assert.equal((await owner.query('select private.merit_v2_mode() mode')).rows[0].mode,'legacy');
    assert.equal((await owner.query('select count(*)::int n from private.merit_v2_openings')).rows[0].n,0);

    // A live learner crosses the next legacy milestone while activation waits.
    await writer.query('begin');
    await writer.query(`insert into public.vocabulary_missions(student_id,unit_number,pathway_id,pathway_stage,set_number,completed_at,mission_kind,outcome)
      select $1,4,'meaning','mastery',n,now(),'pathway','pass' from generate_series(116,118) n`,[s]);
    await assert.rejects(run('activate'),/55P03/);
    assert.equal((await owner.query('select private.merit_v2_mode() mode')).rows[0].mode,'legacy');
    await writer.query('commit');

    assert.equal((await run('activate')).protectedPending,8);
    assert.equal((await run('activate')).alreadyActive,true);
    assert.deepEqual((await owner.query('select private.merit_v2_pending_numbers($1) n',[s])).rows[0].n,
      [17,18,19,20,21,22,23,24]);
    for(let n=1;n<=4;n++)await owner.query("select private.record_merit_v2_set($1,4,'meaning',$2,'standard')",[s,n]);
    const challenge='00000000-0000-4000-8000-000000000003';
    await owner.query(`insert into public.vocabulary_unit_occurrences
      select 'word'||n,4,true,'live' from generate_series(1,10) n;
      insert into public.vocabulary_set_members select 'word'||n,4,'meaning',5,n from generate_series(1,10) n;`);
    await owner.query("insert into public.vocabulary_pathway_sets values($1,4,'meaning',5,'active')",[s]);
    await owner.query(`insert into public.vocabulary_adaptive_challenges
      values($1,$2,4,'meaning',5,1,array(select 'word'||n from generate_series(1,10) n),null)`,[challenge,s]);
    await writer.query('begin');
    await writer.query("update public.vocabulary_pathway_sets set status='maintain' where set_number=5");
    const replay=owner.query("insert into public.vocabulary_adaptive_completions values($1,$2,4,'meaning',5,1,'verified_accelerated')",
      [challenge,s]);
    await writer.query('commit');
    await replay;
    assert.equal((await owner.query('select count(*)::int n from private.merit_v2_set_credits')).rows[0].n,5);
    assert.equal((await run('freeze')).frozen,true);
    assert.deepEqual((await owner.query('select private.merit_v2_pending_numbers($1) n',[s])).rows[0].n,
      [17,18,19,20,21,22,23,24,25]);
    await assert.rejects(run('activate'),/validation/);
  } finally {
    await writer.end();
    await owner.end();
  }
});
