import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
try{
await db.exec(`
create schema auth;create schema private;
create role anon;create role authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,role text,active boolean,display_name text);
create table public.classes(id uuid primary key,class_name text,active boolean);
create table public.teacher_classes(teacher_id uuid,class_id uuid);
create table public.homework_assignments(id uuid primary key,class_id uuid,owner_id uuid,module text,title text,unit_number integer,pathway_id text,mission_target integer,assigned_at timestamptz,archived_at timestamptz,cancelled_at timestamptz);
create table public.student_class_memberships(id uuid primary key,student_id uuid,class_id uuid,ended_at timestamptz);
create table public.homework_recipients(assignment_id uuid,student_id uuid,membership_id uuid,primary key(assignment_id,student_id));
create table private.homework_archive_snapshots(assignment_id uuid primary key,students jsonb);
create table private.fixture_completion(assignment_id uuid,student_id uuid,completed_at timestamptz,primary key(assignment_id,student_id));
create function private.current_role() returns text language sql stable set search_path='' as $$select role from public.profiles where id=auth.uid() and active$$;
create function private.homework_can_manage(p_class uuid,p_owner uuid) returns boolean language sql stable set search_path='' as $$select private.current_role()='admin' or (p_owner=auth.uid() and exists(select 1 from public.teacher_classes where teacher_id=auth.uid() and class_id=p_class))$$;
-- Test seam only: the real production helper is reused unchanged by the migration.
create function private.homework_assignment_progress(text,uuid,uuid,integer,text,integer,timestamptz,timestamptz) returns table(mission_count integer,completed_at timestamptz) language sql stable as $$select 1,f.completed_at from private.fixture_completion f where f.assignment_id=$2 and f.student_id=$3 and f.completed_at between $7 and $8$$;
`);
await db.exec(await readFile(new URL('../supabase/migrations/20270102130000_teacher_homework_notifications.sql',import.meta.url),'utf8'));
const [teacher,other,admin,student,student2,outsider,inactive]=[1,2,3,4,5,6,7].map(id);
for(const [who,role,active] of [[teacher,'teacher',true],[other,'teacher',true],[admin,'admin',true],[student,'student',true],[student2,'student',true],[outsider,'student',true],[inactive,'teacher',false]])await db.query('insert into public.profiles values($1,$2,$3,$4)',[who,role,active,'Synthetic '+who.slice(-2)]);
await db.query("insert into public.classes values($1,'Class A',true),($2,'Class B',true)",[id(11),id(12)]);
await db.query('insert into public.teacher_classes values($1,$2),($3,$4),($5,$2)',[teacher,id(11),other,id(12),inactive]);
for(const [mid,sid,cid] of [[21,student,11],[22,student2,11],[23,outsider,12]])await db.query('insert into public.student_class_memberships values($1,$2,$3,null)',[id(mid),sid,id(cid)]);
for(const [aid,cid,owner,module] of [[31,11,teacher,'vocabulary'],[32,12,other,'vocabulary'],[33,11,teacher,'writing'],[34,11,teacher,'vocabulary']])await db.query("insert into public.homework_assignments values($1,$2,$3,$4,'Synthetic assignment',4,'meaning',1,now()-interval '1 day',null,null)",[id(aid),id(cid),owner,module]);
for(const [aid,sid,mid] of [[31,student,21],[31,student2,22],[32,outsider,23],[33,student,21],[34,student,21]])await db.query('insert into public.homework_recipients values($1,$2,$3)',[id(aid),sid,id(mid)]);
for(const [aid,sid] of [[31,student],[32,outsider],[33,student]])await db.query('insert into private.fixture_completion values($1,$2,clock_timestamp())',[id(aid),sid]);
await db.query("insert into private.fixture_completion values($1,$2,now()-interval '1 hour')",[id(34),student]);
const actor=async(who,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[who]);await db.exec('set role '+role);};
const updates=async()=>(await db.query('select public.teacher_homework_updates() as data')).rows[0].data;
const ack=async(rows)=>(await db.query('select public.teacher_homework_acknowledge($1::jsonb) as n',[JSON.stringify(rows)])).rows[0].n;
await actor(teacher);let x=await updates();assert.equal(x.count,1);assert.equal(x.rows[0].assignment_id,id(31));
assert.equal(await ack([{assignment_id:id(32),student_id:outsider}]),0);
assert.equal(await ack(x.rows),1);assert.equal(await ack(x.rows),0);assert.equal((await updates()).count,0);
await actor(other);assert.equal((await updates()).count,1);
await actor(admin);assert.equal((await updates()).count,2);
await actor(student);assert.equal((await updates()).count,0);await assert.rejects(ack(x.rows),/Staff access required/);
await actor(inactive);assert.equal((await updates()).count,0);
await actor('', 'anon');await assert.rejects(updates(),/permission denied/);
await db.exec('reset role');await db.query('insert into private.fixture_completion values($1,$2,clock_timestamp())',[id(31),student2]);
await actor(teacher);x=await updates();assert.equal(x.count,1);assert.equal(x.rows[0].student_id,student2);
await assert.rejects(db.query('select * from private.teacher_homework_notification_receipts'),/permission denied/);
await actor(other);assert.equal((await updates()).rows[0].assignment_id,id(32));
console.log('PASS: synthetic SQL receipt lifecycle, class and account isolation, new student completion, idempotency, historical cutoff, writing exclusion, student/inactive/anon denial. Completion helper is a fixture seam; actual assignment evidence integration still requires full-schema verification.');
}finally{await db.close();}
