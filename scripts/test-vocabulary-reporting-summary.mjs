import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { calculateVocabularyUsage } from '../src/vocabulary/staff-usage.js';

const { PGlite } = createRequire(import.meta.url)('@electric-sql/pglite');
const db = new PGlite();
const migration=await readFile(new URL('../supabase/migrations/20261204110000_vocabulary_usage_summary.sql',import.meta.url),'utf8');
const evidenceMigration=await readFile(new URL('../supabase/migrations/20261204110100_teacher_progress_evidence.sql',import.meta.url),'utf8');
const now=new Date('2026-12-04T02:30:00Z');
const uuid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const asActor=async (id,work,role='authenticated')=>{
  await db.exec(`set role ${role}; set test.user_id = '${id??''}';`);
  try { return await work(); } finally { await db.exec('reset role'); }
};
const read=async assigned=>{
  const {rows:[row]}=await db.query('select public.vocabulary_usage_summary($1,$2) as report',[assigned,now.toISOString()]);
  return row.report;
};
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
    create table profiles(id uuid primary key, display_name text, role text, active boolean, must_change_password boolean);
    create table classes(id uuid primary key, class_name text, active boolean);
    create table teacher_classes(teacher_id uuid, class_id uuid, primary key(teacher_id,class_id));
    create table student_class_memberships(student_id uuid, class_id uuid, ended_at timestamptz);
    create index membership_student on student_class_memberships(student_id);
    create table activity_events(id bigint generated always as identity, user_id uuid, app_key text,
      event_type text, occurred_at timestamptz, active_seconds integer);
    create index activity_user_time on activity_events(user_id,occurred_at desc);
    create table vocabulary_global_mastery(student_id uuid, vocabulary_id text, status text, primary key(student_id,vocabulary_id));
    insert into profiles values
      ('${uuid(1)}','Teacher','teacher',true,false),('${uuid(2)}','Admin','admin',true,false),
      ('${uuid(3)}','Student','student',true,false),('${uuid(4)}','Inactive staff','teacher',false,false),
      ('${uuid(5)}','Reset needed','teacher',true,true),('${uuid(6)}','Other teacher','teacher',true,false),
      ('${uuid(7)}','Archived student','student',false,false);
    insert into classes values ('${uuid(11)}','Assigned',true),('${uuid(12)}','Second',true),
      ('${uuid(13)}','Outside',true),('${uuid(14)}','Archived',false),('${uuid(15)}','Empty',true);
    insert into teacher_classes values ('${uuid(1)}','${uuid(11)}'),('${uuid(1)}','${uuid(12)}'),
      ('${uuid(1)}','${uuid(14)}'),('${uuid(1)}','${uuid(15)}'),('${uuid(2)}','${uuid(11)}'),
      ('${uuid(6)}','${uuid(12)}'),('${uuid(6)}','${uuid(13)}');
    insert into student_class_memberships values ('${uuid(7)}','${uuid(11)}',null),
      ('${uuid(3)}','${uuid(14)}',null),('${uuid(3)}','${uuid(11)}','2026-11-01Z');
  `);
  await db.exec(migration);
  await db.exec(await readFile(new URL('../supabase/migrations/20261210143000_vocabulary_usage_china_calendar.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261223103838_vocabulary_usage_summary.sql',import.meta.url),'utf8'));
  await db.exec(`
    alter table student_class_memberships add column id bigint generated always as identity;
    alter table student_class_memberships add column started_at timestamptz not null default '2026-01-01Z';
    alter table activity_events add column attempt_id text, add column class_id uuid,
      add column mode text, add column metadata jsonb;
    create table vocabulary_missions(mission_id text primary key, student_id uuid, completed_at timestamptz);
    create table student_writing_submissions(id text primary key, student_id uuid, app_key text, submitted_at timestamptz);
  `);
  await db.exec(evidenceMigration);
  const readEvidence=(assigned,end=now.toISOString())=>db.query(
    'select public.teacher_progress_evidence($1,$2,$3,$4) as report',
    [assigned,'2026-11-27T02:30:00Z',end,now.toISOString()]
  ).then(({rows:[row]})=>row.report);
  for(const actor of [null,uuid(3),uuid(4),uuid(5)]) await assert.rejects(asActor(actor,()=>readEvidence(false)),{code:'42501'});
  await assert.rejects(asActor(null,()=>readEvidence(false),'anon'),{code:'42501'});
  await assert.rejects(asActor(uuid(1),()=>readEvidence(true,'2027-01-21T00:00:00Z')),{code:'22023'});
  for(const actor of [null,uuid(3),uuid(4),uuid(5)]) await assert.rejects(asActor(actor,()=>read(false)),{code:'42501'});
  await assert.rejects(asActor(null,()=>read(false),'anon'),{code:'42501'});
  const samples=[];
  for(const [count,attempts,words] of [[85,48,30],[250,48,30],[500,240,120],[1000,240,120]]){
    await db.exec(`
      delete from student_class_memberships where student_id > '${uuid(100)}';
      truncate activity_events, vocabulary_global_mastery;
      delete from profiles where id > '${uuid(100)}';
      insert into profiles select ('00000000-0000-0000-0000-'||lpad((n+100)::text,12,'0'))::uuid,
        'Fixture '||n,'student',true,false from generate_series(1,${count}) n;
      insert into student_class_memberships select id,'${uuid(11)}',null from profiles where id>'${uuid(100)}';
      insert into student_class_memberships select id,'${uuid(12)}',null from profiles where id>'${uuid(100)}'
        and right(id::text,3)::int % 3=0;
      insert into activity_events(user_id,app_key,event_type,occurred_at,active_seconds)
      select id,'vocabulary_paraphrase',case when n%4=0 then 'active_time' else 'question_attempt' end,
        '${now.toISOString()}'::timestamptz - make_interval(hours=>n*36 + case when n%7=0 then 0 else n%5 end),
        case when n%8=0 then -3 else 24 end
      from profiles cross join generate_series(1,${attempts}) n where id>'${uuid(100)}';
      insert into activity_events(user_id,app_key,event_type,occurred_at,active_seconds)
      select '${uuid(101)}','vocabulary_paraphrase',event,ts,0 from (values
        ('question_attempt','${now.toISOString()}'::timestamptz),
        ('question_attempt','${now.toISOString()}'::timestamptz),
        ('question_attempt','${now.toISOString()}'::timestamptz - interval '168 hours'),
        ('question_attempt','${now.toISOString()}'::timestamptz - interval '720 hours'),
        ('question_attempt','${now.toISOString()}'::timestamptz + interval '1 millisecond'),
        ('page_view','${now.toISOString()}'::timestamptz),
        ('active_time','${now.toISOString()}'::timestamptz)
      ) t(event,ts);
      insert into vocabulary_global_mastery
      select id, 'word'||n, (array['building','secure','unseen'])[1+n%3]
      from profiles cross join generate_series(1,${words}) n where id>'${uuid(100)}';
      analyze;
    `);
    const before=performance.now();
    const [{rows:profiles},{rows:memberships},{rows:classes},{rows:events},{rows:mastery}]=await Promise.all([
      db.query('select id,display_name from profiles where id>$1',[uuid(100)]),
      db.query('select student_id,class_id from student_class_memberships where student_id>$1',[uuid(100)]),
      db.query('select id,class_name from classes where id in ($1,$2,$3) order by id',[uuid(11),uuid(12),uuid(15)]),
      db.query("select id::text,user_id,event_type,occurred_at,active_seconds from activity_events where app_key='vocabulary_paraphrase' and event_type in ('question_attempt','active_time') and occurred_at<=$1",[now.toISOString()]),
      db.query("select student_id,vocabulary_id,status from vocabulary_global_mastery where status in ('building','secure')")
    ]);
    for(const event of events)event.occurred_at=event.occurred_at.toISOString();
    const legacy={role:'teacher',classes,memberships,profiles,events,mastery};
    const legacyMs=performance.now()-before;
    const after=performance.now();
    const summary=await asActor(uuid(1),()=>read(false));
    const summaryMs=performance.now()-after;
    assert.equal(summary.dateTimeZone,'Asia/Shanghai');
    assert.deepEqual(summary.classes,classes);
    assert.equal(summary.profiles.length,count);
    assert.equal(summary.memberships.length,memberships.length);
    for(const days of [7,30,0])for(const classId of ['all',uuid(11),uuid(12),uuid(15)]){
      const normalise=view=>({...view,students:view.students.map(row=>({...row,lastActive:row.lastActive&&new Date(row.lastActive).toISOString()}))});
      assert.deepEqual(normalise(calculateVocabularyUsage(summary,{days,classId,now})),normalise(calculateVocabularyUsage(legacy,{days,classId,now})));
    }
    const rawRows=events.length+mastery.length;
    const aggregateRows=summary.totals.length+summary.daily.length;
    const rawBytes=Buffer.byteLength(JSON.stringify(legacy));
    const aggregateBytes=Buffer.byteLength(JSON.stringify(summary));
    assert.ok(aggregateRows<rawRows/2);
    assert.ok(aggregateBytes<rawBytes/2);
    samples.push({students:count,rawRows,aggregateRows,rawBytes,aggregateBytes,legacyMs:Math.round(legacyMs),summaryMs:Math.round(summaryMs)});
  }
  assert.equal((await asActor(uuid(2),()=>read(true))).profiles.length,1000);
  assert.equal((await asActor(uuid(2),()=>read(false))).profiles.length,1001);
  const other=await asActor(uuid(6),()=>read(false));
  assert.deepEqual(other.classes.map(c=>c.id),[uuid(12),uuid(13)]);
  assert.ok(other.profiles.length<1000 && other.profiles.every(row=>other.memberships.some(m=>m.student_id===row.id)));
  await db.exec(`
    insert into profiles values ('${uuid(8)}','Outside Student','student',true,false);
    insert into student_class_memberships(student_id,class_id,ended_at) values ('${uuid(8)}','${uuid(13)}',null);
    insert into student_writing_submissions values ('outside','${uuid(8)}','essay_writing','2026-12-01Z'),
       ('included','${uuid(101)}','essay_writing','2026-12-01Z');
    insert into vocabulary_missions values ('included','${uuid(101)}','2026-12-02Z'),('end','${uuid(101)}','${now.toISOString()}');
    insert into activity_events (user_id,class_id,app_key,event_type,occurred_at,attempt_id,metadata) values
      ('${uuid(101)}','${uuid(13)}','reading','question_attempt','2026-12-02Z','different-class','{"private":"excluded"}'),
      ('${uuid(101)}','${uuid(11)}','reading','question_attempt','2026-12-02Z','current-class','{"preview":true,"private":"excluded"}'),
      ('${uuid(8)}','${uuid(13)}','reading','question_attempt','2026-12-02Z','outside-student','{}');
  `);
  const evidence=await asActor(uuid(1),()=>readEvidence(false));
  assert.deepEqual(evidence.missions.map(m=>m.mission_id),['included']);
  assert.deepEqual(evidence.submissions.map(w=>w.id),['included']);
  assert.equal(evidence.events.some(e=>e.attempt_id==='different-class'||e.attempt_id==='outside-student'),false);
  const current=evidence.events.find(e=>e.attempt_id==='current-class');
  assert.equal(current.preview,'true');
  assert.equal(Object.hasOwn(current,'metadata'),false);
  assert.equal((await asActor(uuid(2),()=>readEvidence(false))).submissions.length,2);
  assert.equal((await asActor(uuid(2),()=>readEvidence(true))).submissions.length,1);
  await db.exec(`insert into activity_events(user_id, app_key, event_type, occurred_at)
    select '${uuid(101)}','reading','app_open','2026-12-02Z' from generate_series(1,20001)`);
  assert.deepEqual(await asActor(uuid(1),()=>readEvidence(true)),{requiresPaging:true});
  console.table(samples);
} finally {
  await db.close();
}
