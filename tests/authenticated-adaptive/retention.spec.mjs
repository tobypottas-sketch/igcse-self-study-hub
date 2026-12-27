import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createClient} from '../../src/vendor/supabase-2.117.3.js';
import {validSandboxRetentionDashboard} from '../../src/reporting/vocabulary-retention-report.js';
import {buildRetentionRecall} from '../../supabase/functions/_shared/vocabulary-retention-marking.js';
const api=process.env.SUPABASE_URL;
assert.equal(api,'http://127.0.0.1:54321');
assert.match(process.env.DB_URL??'',/@127\.0\.0\.1:54322\/postgres$/);
const ports=JSON.parse(process.env.EDGE_PORTS);
const admin=createClient(api,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const checked=async p=>{const r=await p;assert.ifError(r.error);return r.data;};
const sql=q=>execFileSync('psql',[process.env.DB_URL,'-XAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const literal=v=>"'"+String(v).replaceAll("'","''")+"'";
async function profile(name,role){
 const email='daily-review-'+name+'@synthetic.invalid',password='Synthetic-daily-review-5!';
 const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true}));
 await checked(admin.from('profiles').upsert({id:user.id,school_email:email,display_name:name,role,active:true,must_change_password:false}));
 const client=createClient(api,process.env.SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const {session}=await checked(client.auth.signInWithPassword({email,password}));
 return {id:user.id,client,token:session.access_token};
}
async function post(route,actor,body){
 const response=await fetch('http://127.0.0.1:'+ports[route],{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+actor.token},body:JSON.stringify(body)});
 return {status:response.status,body:await response.json()};
}
test('real Supabase Auth, actual Deno Edge handlers, PostgREST permissions and separated retention evidence',{timeout:120000},async()=>{
 const learner=await profile('learner','student'),other=await profile('other','student'),administrator=await profile('administrator','admin'),teacher=await profile('teacher','teacher');
 const klass=await checked(admin.from('classes').insert({class_name:'Isolated Daily Review class'}).select('id').single());
 await checked(admin.from('student_class_memberships').insert([{student_id:learner.id,class_id:klass.id},{student_id:other.id,class_id:klass.id}]));
 await checked(admin.from('teacher_classes').insert({teacher_id:teacher.id,class_id:klass.id}));
 const rows=await checked(admin.from('vocabulary_unit_occurrences').select('occurrence_id,vocabulary_id,sense_id,active,status,vocabulary_items(vocabulary_id,term,senses)').eq('unit_number',4));
 let target,material;
 for(const row of rows){const m=await buildRetentionRecall({occurrence:row,item:row.vocabulary_items});if(m){target=row;material=m;break;}}
 assert.ok(target,'no serviceable target in fixture');
 const action='vocabulary-retention-action',sandbox='vocabulary-retention-sandbox';
 assert.equal((await post(action,learner,{action:'queue'})).status,403);
 assert.equal((await post(sandbox,learner,{action:'queue'})).status,403);
 assert.equal((await post(sandbox,teacher,{action:'queue'})).status,403);
 const unauth=await post(sandbox,{token:'invalid'},{action:'queue'});assert.equal(unauth.status,401);
 // Explicit disposable fixture state, never production or fabricated historical evidence in a live database.
 sql(`insert into private.vocabulary_retention_pilot(student_id,enabled) values(${literal(learner.id)},true);
 insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source)
 values(${literal(learner.id)},${literal(target.occurrence_id)},clock_timestamp()-interval '1 day',clock_timestamp()-interval '2 days',gen_random_uuid(),'historical');`);
 const q=await post(action,learner,{action:'queue'});assert.equal(q.status,200,JSON.stringify(q.body));
 assert.equal(q.body.questions.length,1);assert.deepEqual(Object.keys(q.body.questions[0]).sort(),['prompt','questionType','reviewId']);
 const req={action:'respond',reviewId:q.body.questions[0].reviewId,attemptId:crypto.randomUUID(),answer:material.privateMaterial.answer};
 assert.equal((await post(action,other,req)).status,403);
 const direct=await learner.client.rpc('retention_catalogue',{p_student:learner.id,p_occurrence:target.occurrence_id});assert.ok(direct.error);
 const settled=await post(action,learner,req);assert.equal(settled.status,200,JSON.stringify(settled.body));assert.equal(settled.body.correct,true);
 assert.deepEqual(await post(action,learner,req),settled);
 assert.equal(sql(`select count(*) from private.vocabulary_retention_evidence where review_id=${literal(req.reviewId)} and next_stage=1 and next_due_at=reviewed_at+interval '48 hours'`),'1');
 const sq=await post(sandbox,administrator,{action:'queue'});assert.equal(sq.status,200,JSON.stringify(sq.body));assert.equal(sq.body.questions.length,10);
 const sreq={action:'respond',reviewId:sq.body.questions[0].reviewId,attemptId:crypto.randomUUID(),answer:'congestion'};
 assert.equal((await post(sandbox,administrator,sreq)).body.correct,true);
 assert.equal(sql('select count(*) from private.vocabulary_retention_evidence'),'1');
 assert.equal(sql('select count(*) from private.vocabulary_retention_sandbox_reviews where attempt_id is not null'),'1');
 const sandboxReport=await checked(administrator.client.rpc('retention_sandbox_report'));
 assert.equal(sandboxReport.scope,'administrator-synthetic');assert.equal(sandboxReport.allocated,10);
 assert.equal(sandboxReport.attempts,1);assert.equal(sandboxReport.correct,1);assert.equal(sandboxReport.open,9);
 assert.equal(sandboxReport.knownIntervals,0);assert.equal(sandboxReport.unknownIntervals,1);
 for(const deniedActor of [learner,teacher,other])assert.ok((await deniedActor.client.rpc('retention_sandbox_report')).error);
 const dashboard=await checked(administrator.client.rpc('retention_sandbox_dashboard'));
 assert.ok(validSandboxRetentionDashboard(dashboard));assert.equal(dashboard.students.length,20);assert.ok(dashboard.allocated>=1000);
 assert.equal(dashboard.preview.attempts,1);assert.equal(dashboard.preview.open,9);
 for(const deniedActor of [learner,teacher,other])assert.ok((await deniedActor.client.rpc('retention_sandbox_dashboard')).error);
 const report=await checked(teacher.client.rpc('vocabulary_retention_class_report',{p_class:klass.id,p_start:new Date(Date.now()-86400000).toISOString(),p_end:new Date(Date.now()+86400000).toISOString(),p_assigned_only:true}));
 assert.equal(report.attempts,1);assert.equal(report.correct,1);assert.equal(report.eligible,1);
 const studentReport=await learner.client.rpc('vocabulary_retention_class_report',{p_class:klass.id,p_start:new Date(Date.now()-86400000).toISOString(),p_end:new Date(Date.now()+86400000).toISOString()});assert.ok(studentReport.error);
 sql(`update private.vocabulary_retention_pilot set enabled=false where student_id=${literal(learner.id)}`);
 assert.equal((await post(action,learner,{action:'queue'})).status,403);
});
