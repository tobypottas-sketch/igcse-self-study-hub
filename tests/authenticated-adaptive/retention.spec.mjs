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
async function profile(name,role,acceptanceId){
 const email='daily-review-'+name+(acceptanceId?'@retention-acceptance.synthetic.invalid':'@synthetic.invalid'),password='Synthetic-daily-review-5!';
 const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true,...(acceptanceId?{app_metadata:{retention_acceptance_id:acceptanceId}}:{})}));
 if(role)await checked(admin.from('profiles').upsert({id:user.id,school_email:email,display_name:name,role,active:true,must_change_password:false}));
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
 const klass=await checked(admin.from('classes').insert({class_name:'G11 ESL2'}).select('id').single());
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
 assert.equal((await post(action,teacher,{action:'queue'})).status,403);
 assert.equal((await post(action,{token:'invalid'},{action:'queue'})).status,401);
 const unauth=await post(sandbox,{token:'invalid'},{action:'queue'});assert.equal(unauth.status,401);
 // Explicit old-pilot fixture cannot confer access to the new genuine pathway.
 sql(`insert into private.vocabulary_retention_pilot(student_id,enabled) values(${literal(learner.id)},true);
 insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source)
 values(${literal(learner.id)},${literal(target.occurrence_id)},clock_timestamp()-interval '1 day',clock_timestamp()-interval '2 days',gen_random_uuid(),'historical');`);
 assert.equal((await post(action,learner,{action:'queue'})).status,403);
 assert.deepEqual(await checked(learner.client.rpc('retention_genuine_access')),{student:false,classes:[]});
 // Create a verified synthetic prior exposure in this disposable stack only.
 // Disable triggers only within this transaction to seed historical fixture rows
 // without invoking normal activity/XP writers; runtime requests use all guards.
 const challenge=crypto.randomUUID(),question=crypto.randomUUID(),prior=crypto.randomUUID();
 const prompt=material.publicPrompt.prompt,answer=material.privateMaterial.answer;
 const setNumber=Number(sql(`select set_number from public.vocabulary_set_members where unit_number=4 and pathway_id='meaning' and occurrence_id=${literal(target.occurrence_id)} limit 1`));
 assert.ok(Number.isInteger(setNumber)&&setNumber>=1&&setNumber<=12);
 sql(`begin;
 update public.student_class_memberships set started_at=now()-interval '10 days' where student_id=${literal(learner.id)};
 update public.vocabulary_items set updated_at=now()-interval '10 days' where vocabulary_id=${literal(target.vocabulary_id)};
 update public.vocabulary_unit_occurrences set updated_at=now()-interval '10 days' where occurrence_id=${literal(target.occurrence_id)};
 insert into private.retention_genuine_classes(class_id,enabled,start_day,end_day,school_days)
 values(${literal(klass.id)},true,(now() at time zone 'Asia/Shanghai')::date-1,(now() at time zone 'Asia/Shanghai')::date+1,
 array[(now() at time zone 'Asia/Shanghai')::date-1,(now() at time zone 'Asia/Shanghai')::date]);
 insert into private.retention_genuine_enrolments(student_id,class_id,membership_id,enabled)
 select student_id,class_id,id,true from public.student_class_memberships where student_id=${literal(learner.id)};
 insert into private.retention_genuine_prompts(occurrence_id,version,sense_id,item_revision,occurrence_revision,prompt,canonical,accepted,enabled)
 select o.occurrence_id,1,o.sense_id,i.updated_at,o.updated_at,${literal(prompt)},${literal(answer)},array[${literal(answer)}],true
 from public.vocabulary_unit_occurrences o join public.vocabulary_items i using(vocabulary_id) where o.occurrence_id=${literal(target.occurrence_id)};
 set local session_replication_role=replica;
 insert into public.vocabulary_adaptive_challenges(challenge_id,student_id,unit_number,pathway_id,set_number,route_version,status,membership_snapshot,issued_at,expires_at,settled_at)
 values(${literal(challenge)},${literal(learner.id)},4,'meaning',${setNumber},1,'completed_verified',array(select occurrence_id from public.vocabulary_set_members where unit_number=4 and pathway_id='meaning' and set_number=${setNumber} order by occurrence_id limit 10),now()-interval '3 days',now()-interval '3 days'+interval '12 hours',now()-interval '3 days'+interval '1 hour');
 insert into public.vocabulary_adaptive_assignments(challenge_id,stage,position,question_id,occurrence_id,question_family,content_source,prompt_fingerprint)
 values(${literal(challenge)},'recall',1,${literal(question)},${literal(target.occurrence_id)},'type_word_from_definition','item',encode(sha256(convert_to('recall|type_word_from_definition|'||${literal(prompt)},'UTF8')),'hex'));
 insert into public.vocabulary_adaptive_attempts(challenge_id,question_id,attempt_id,student_id,correct,typed,assisted,response_fingerprint,recorded_at)
 values(${literal(challenge)},${literal(question)},${literal(prior)},${literal(learner.id)},true,true,false,'synthetic-fixture',now()-interval '3 days');
 insert into public.activity_events(user_id,class_id,app_key,event_type,attempt_id,occurred_at,metadata)
 values(${literal(learner.id)},${literal(klass.id)},'vocabulary_paraphrase','question_attempt',${literal(prior)},now()-interval '3 days',
 jsonb_build_object('occurrence_id',${literal(target.occurrence_id)},'target_id',${literal(target.vocabulary_id)},'question_type','type_word_from_definition','outcome','correct','attempt_number',1,'support_level','none','retry_used',false,'recovery',false));
 set local session_replication_role=origin;
 update private.retention_genuine_control set enabled=true,activate_at=clock_timestamp()+interval '1 day';
 commit;`);
 assert.deepEqual(await checked(learner.client.rpc('retention_genuine_access')),{student:false,classes:[]});
 assert.deepEqual(await checked(teacher.client.rpc('retention_genuine_access')),{student:false,classes:[]});
 assert.equal((await post(action,learner,{action:'queue'})).status,403);
 sql("update private.retention_genuine_control set activate_at=clock_timestamp()-interval '1 day'");
 assert.deepEqual(await checked(learner.client.rpc('retention_genuine_access')),{student:true,classes:[]});
 assert.equal((await checked(teacher.client.rpc('retention_genuine_access'))).classes[0].id,klass.id);
 assert.equal((await post(action,other,{action:'queue'})).status,403);
 const first=await post(action,learner,{action:'queue'});assert.equal(first.status,200,JSON.stringify(first.body));
 assert.equal(first.body.questions.length,1);
 // Cross-midnight fixture: retain yesterday's open opportunity; no actual
 // server clock change, and no altered production function or client time.
 const oldId=first.body.questions[0].reviewId;
 assert.equal(sql(`select ((timestamptz '2027-01-01 15:59:59.999999+00' at time zone 'Asia/Shanghai')::date+1=(timestamptz '2027-01-01 16:00:00+00' at time zone 'Asia/Shanghai')::date)::text`),'true');
 sql(`update private.retention_genuine_reviews set school_day=school_day-1,issued_at=issued_at-interval '1 day' where id=${literal(oldId)}`);
 const expired=await post(action,learner,{action:'respond',reviewId:oldId,attemptId:crypto.randomUUID(),answer});
 assert.equal(expired.status,409);assert.equal(expired.body.error,'REVIEW_EXPIRED');
 const q=await post(action,learner,{action:'queue'});assert.equal(q.status,200,JSON.stringify(q.body));
 assert.equal(q.body.questions.length,1);assert.deepEqual(Object.keys(q.body.questions[0]).sort(),['prompt','questionType','reviewId']);
 assert.notEqual(q.body.questions[0].reviewId,oldId);
 assert.deepEqual(await post(action,learner,{action:'queue'}),q);
 const req={action:'respond',reviewId:q.body.questions[0].reviewId,attemptId:crypto.randomUUID(),answer};
 assert.equal((await post(action,other,req)).status,403);
 const direct=await learner.client.rpc('retention_genuine_queue',{p_student:learner.id});assert.ok(direct.error);
 assert.ok((await learner.client.rpc('retention_genuine_respond',{p_student:learner.id,p_review:req.reviewId,p_attempt:req.attemptId,p_answer:answer})).error);
 const settled=await post(action,learner,req);assert.equal(settled.status,200,JSON.stringify(settled.body));assert.equal(settled.body.correct,true);
 assert.deepEqual(await post(action,learner,req),settled);
 assert.notEqual((await post(action,learner,{...req,answer:'changed'})).status,200);
 assert.equal(sql(`select count(*) from private.retention_genuine_reviews where id=${literal(req.reviewId)} and correct and qualifying_attempt=${literal(prior)} and reviewed_at>=prior_exposure_at+interval '24 hours'`),'1');
 const sq=await post(sandbox,administrator,{action:'queue'});assert.equal(sq.status,200,JSON.stringify(sq.body));assert.equal(sq.body.questions.length,10);
 const sreq={action:'respond',reviewId:sq.body.questions[0].reviewId,attemptId:crypto.randomUUID(),answer:'congestion'};
 assert.equal((await post(sandbox,administrator,sreq)).body.correct,true);
 assert.equal(sql('select count(*) from private.vocabulary_retention_evidence'),'0');
 assert.equal(sql('select count(*) from private.retention_genuine_reviews where reviewed_at is not null'),'1');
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
 const report=await checked(teacher.client.rpc('retention_genuine_class_report',{p_class:klass.id}));
 assert.equal(report.scope,'genuine-class');assert.equal(report.learners.length,1);assert.equal(report.learners[0].eligible,true);
 assert.equal(report.records.length,2);
 assert.equal(report.records.filter(r=>r.state==='completed'&&r.correct===true).length,1);
 assert.equal(report.records.filter(r=>r.state==='missed'&&r.correct===null&&r.gapSeconds===null).length,1);
 assert.ok(report.records.every(r=>!('response' in r)&&!('accepted' in r)));
 assert.ok((await learner.client.rpc('retention_genuine_class_report',{p_class:klass.id})).error);
 assert.ok((await other.client.rpc('retention_genuine_class_report',{p_class:klass.id})).error);
 // Actual Auth/PostgREST scope: administrator sees four enabled pilot classes,
 // assigned teacher sees only their authorised subset; an outsider stays hidden.
 const additional=await checked(admin.from('classes').insert([{class_name:'G9 ESL 2'},{class_name:'G9 ESL 4'},{class_name:'G10 ESL 5'},{class_name:'Retention outside'}]).select('id,class_name'));
 const extra=additional.map(c=>'('+literal(c.id)+",true,(now() at time zone 'Asia/Shanghai')::date,(now() at time zone 'Asia/Shanghai')::date,array[(now() at time zone 'Asia/Shanghai')::date])").join(',');
 sql('insert into private.retention_genuine_classes(class_id,enabled,start_day,end_day,school_days) values '+extra);
 assert.ok((await teacher.client.rpc('retention_genuine_cohort_report')).error);
 const all=await checked(administrator.client.rpc('retention_genuine_cohort_report'));
 assert.equal(all.classIds.length,4);assert.equal(all.records.length,2);
 assert.ok(!all.classIds.includes(additional.find(c=>c.class_name==='Retention outside').id));
 const second=additional.find(c=>c.class_name==='G9 ESL 2').id;
 await checked(admin.from('teacher_classes').insert({teacher_id:teacher.id,class_id:second}));
 const subset=await checked(teacher.client.rpc('retention_genuine_cohort_report'));
 assert.deepEqual([...subset.classIds].sort(),[klass.id,second].sort());
 assert.equal(subset.records.length,2);
 assert.ok((await learner.client.rpc('retention_genuine_cohort_report')).error);
 sql(`update private.retention_genuine_classes set enabled=false where class_id=${literal(second)}`);
 assert.ok((await teacher.client.rpc('retention_genuine_cohort_report')).error);
 sql("update private.retention_genuine_control set enabled=false");
 assert.equal((await post(action,learner,{action:'queue'})).status,403);
 assert.deepEqual(await checked(administrator.client.rpc('retention_genuine_access')),{student:false,classes:[]});
 sql("update private.retention_genuine_control set enabled=true");

 sql(`update private.retention_genuine_enrolments set enabled=false where student_id=${literal(learner.id)}`);
 assert.equal((await post(action,learner,{action:'queue'})).status,403);

 // Actual signed-in test accounts, separate private run, no changes to the genuine
 // clock while acceptance is active. All fixture writes are runner-local.
 const runId=crypto.randomUUID();
 const synthetic=await profile('acceptance-learner','student',runId);
 const missing=await profile('acceptance-missing','student',runId);
 const impostor=await profile('acceptance-impostor','student');
 const staff=await profile('acceptance-staff','teacher',runId);
 const verifier=await profile('acceptance-verifier',null,runId);
 const restricted=await profile('acceptance-restricted','teacher',runId);
 const classes=await checked(admin.from('classes').insert(['A','B','C','D'].map(suffix=>({class_name:'Retention acceptance '+runId+' / '+suffix}))).select('id,class_name'));
 const classA=classes.find(c=>c.class_name.endsWith('/ A')).id;
 const classB=classes.find(c=>c.class_name.endsWith('/ B')).id;
 await checked(admin.from('student_class_memberships').insert([{student_id:synthetic.id,class_id:classA},{student_id:missing.id,class_id:classA},{student_id:impostor.id,class_id:classA}]));
 await checked(admin.from('teacher_classes').insert([...classes.map(c=>({teacher_id:staff.id,class_id:c.id})),{teacher_id:restricted.id,class_id:classB}]));
 const aChallenge=crypto.randomUUID(),aQuestion=crypto.randomUUID(),aPrior=crypto.randomUUID();
 sql(`begin;
 update private.retention_genuine_control set enabled=false,activate_at=timestamptz '2027-01-10 16:00:00+00';
 insert into private.retention_acceptance_runs(id,approval_reference,starts_at,expires_at)
 values(${literal(runId)},'CI synthetic approval',now()-interval '1 hour',now()+interval '1 hour');
 insert into private.retention_acceptance_actors(actor_id,acceptance_id,enabled,cohort_verifier)
 values ${[synthetic,staff,restricted,verifier,impostor].map(a=>'('+literal(a.id)+','+literal(runId)+',true,'+(a===verifier?'true':'false')+')').join(',')};
 insert into private.retention_genuine_classes(class_id,enabled,start_day,end_day,school_days,acceptance_id)
 values ${classes.map(c=>'('+literal(c.id)+",true,(now() at time zone 'Asia/Shanghai')::date-1,(now() at time zone 'Asia/Shanghai')::date+1,array[(now() at time zone 'Asia/Shanghai')::date],"+literal(runId)+')').join(',')};
 update public.student_class_memberships set started_at=now()-interval '10 days' where student_id in (${literal(synthetic.id)},${literal(missing.id)},${literal(impostor.id)});
 insert into private.retention_genuine_enrolments(student_id,class_id,membership_id,enabled)
 select student_id,class_id,id,true from public.student_class_memberships where student_id in (${literal(synthetic.id)},${literal(missing.id)},${literal(impostor.id)});
 set local session_replication_role=replica;
 insert into public.vocabulary_adaptive_challenges(challenge_id,student_id,unit_number,pathway_id,set_number,route_version,status,membership_snapshot,issued_at,expires_at,settled_at)
 select ${literal(aChallenge)},${literal(synthetic.id)},unit_number,pathway_id,set_number,route_version,status,membership_snapshot,issued_at,expires_at,settled_at from public.vocabulary_adaptive_challenges where challenge_id=${literal(challenge)};
 insert into public.vocabulary_adaptive_assignments(challenge_id,stage,position,question_id,occurrence_id,question_family,content_source,prompt_fingerprint)
 select ${literal(aChallenge)},stage,position,${literal(aQuestion)},occurrence_id,question_family,content_source,prompt_fingerprint from public.vocabulary_adaptive_assignments where challenge_id=${literal(challenge)} and question_id=${literal(question)};
 insert into public.vocabulary_adaptive_attempts(challenge_id,question_id,attempt_id,student_id,correct,typed,assisted,response_fingerprint,recorded_at)
 select ${literal(aChallenge)},${literal(aQuestion)},${literal(aPrior)},${literal(synthetic.id)},correct,typed,assisted,response_fingerprint,recorded_at from public.vocabulary_adaptive_attempts where attempt_id=${literal(prior)};
 insert into public.activity_events(user_id,class_id,app_key,event_type,attempt_id,occurred_at,metadata)
 select ${literal(synthetic.id)},${literal(classA)},app_key,event_type,${literal(aPrior)},occurred_at,metadata from public.activity_events where attempt_id=${literal(prior)};
 set local session_replication_role=origin;
 commit;`);
 const access=a=>checked(a.client.rpc('retention_genuine_access'));
 const classReport=(a,id)=>a.client.rpc('retention_genuine_class_report',{p_class:id});
 const control=()=>sql("select enabled::text||'|'||extract(epoch from activate_at)::text from private.retention_genuine_control");
 const unchanged=control();
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);
 assert.deepEqual(await access(staff),{student:false,classes:[]});
 sql(`update private.retention_acceptance_runs set enabled=true where id=${literal(runId)}`);
 assert.deepEqual(await access(synthetic),{student:true,classes:[]});
 assert.deepEqual(await access(missing),{student:false,classes:[]});
 assert.deepEqual(await access(administrator),{student:false,classes:[]});
 assert.equal((await post(action,learner,{action:'queue'})).status,403);
 assert.equal((await post(action,missing,{action:'queue'})).status,403);
 assert.equal((await post(action,impostor,{action:'queue'})).status,403);
 assert.equal((await post(action,other,{action:'queue',acceptanceId:runId})).status,400);
 assert.ok((await classReport(administrator,classA)).error);
 assert.ok((await classReport(staff,klass.id)).error);
 assert.ok((await classReport(restricted,classA)).error);
 assert.equal((await access(staff)).classes.length,4);
 assert.equal((await access(verifier)).classes.length,4);
 assert.equal((await post(action,verifier,{action:'queue'})).status,403);
 assert.ok((await classReport(verifier,klass.id)).error);
 assert.deepEqual(await checked(verifier.client.from('profiles').select('id').eq('id',learner.id)),[]);
 assert.deepEqual(await checked(verifier.client.from('classes').select('id').eq('id',klass.id)),[]);
 assert.deepEqual(await checked(staff.client.from('profiles').select('id').eq('id',learner.id)),[]);
 assert.deepEqual(await checked(staff.client.from('classes').select('id').eq('id',klass.id)),[]);
 assert.equal((await access(restricted)).classes.length,1);
 const concurrent=await Promise.all(Array.from({length:6},()=>post(action,synthetic,{action:'queue'})));
 assert.equal(concurrent[0].status,200,JSON.stringify(concurrent[0].body));
 assert.equal(concurrent[0].body.allocated,1);
 assert.ok(concurrent.every(x=>JSON.stringify(x)===JSON.stringify(concurrent[0])));
 const aReq={action:'respond',reviewId:concurrent[0].body.questions[0].reviewId,attemptId:crypto.randomUUID(),answer:'definitely incorrect'};
 const race=await Promise.all([post(action,synthetic,aReq),post(action,synthetic,aReq)]);
 assert.equal(race[0].status,200,JSON.stringify(race[0].body));assert.deepEqual(race[0],race[1]);assert.equal(race[0].body.correct,false);
 assert.notEqual((await post(action,synthetic,{...aReq,attemptId:crypto.randomUUID(),answer})).status,200);
 assert.equal((await post(action,missing,aReq)).status,403);
 const ar=await checked(classReport(staff,classA));
 assert.equal(ar.acceptanceId,runId);assert.equal(ar.learners.length,1);assert.equal(ar.records.length,1);assert.equal(ar.records[0].correct,false);
 assert.ok(ar.records.every(r=>!('response' in r)&&!('accepted' in r)));
 const ac=await checked(staff.client.rpc('retention_genuine_cohort_report'));
 assert.equal(ac.acceptanceId,runId);assert.equal(ac.classIds.length,4);assert.equal(ac.records.length,1);
 assert.deepEqual(await checked(verifier.client.rpc('retention_genuine_cohort_report')),ac);
 assert.equal(sql(`select count(*) from private.retention_genuine_reviews where student_id=${literal(synthetic.id)} and acceptance_id=${literal(runId)} and correct=false`),'1');
 assert.equal(sql(`select count(*) from private.retention_genuine_reviews where student_id=${literal(synthetic.id)} and acceptance_id is null`),'0');
 // Private owner grant and Auth app_metadata are both necessary. User-controlled
 // metadata cannot make a missing grant or mismatched server marker valid.
 assert.ok((await synthetic.client.schema('private').from('retention_acceptance_actors').select('*')).error);
 await checked(missing.client.auth.updateUser({data:{retention_acceptance_id:runId}}));
 assert.equal((await post(action,missing,{action:'queue'})).status,403);
 await checked(admin.auth.admin.updateUserById(synthetic.id,{app_metadata:{retention_acceptance_id:crypto.randomUUID()}}));
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);
 await checked(admin.auth.admin.updateUserById(synthetic.id,{app_metadata:{retention_acceptance_id:runId}}));
 sql(`update private.retention_genuine_enrolments set enabled=false where student_id=${literal(synthetic.id)}`);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);
 sql(`update private.retention_genuine_enrolments set enabled=true where student_id=${literal(synthetic.id)}`);
 sql(`update private.retention_acceptance_actors set enabled=false where actor_id=${literal(synthetic.id)}`);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);
 sql(`update private.retention_acceptance_actors set enabled=true where actor_id=${literal(synthetic.id)};
 update private.retention_genuine_classes set enabled=false where class_id=${literal(classA)}`);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);assert.ok((await classReport(staff,classA)).error);
 sql(`update private.retention_genuine_classes set enabled=true where class_id=${literal(classA)};
 update private.retention_acceptance_runs set starts_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where id=${literal(runId)}`);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);assert.deepEqual(await access(staff),{student:false,classes:[]});
 sql(`update private.retention_acceptance_runs set starts_at=now()+interval '1 hour',expires_at=now()+interval '2 hours' where id=${literal(runId)}`);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);
 sql(`update private.retention_acceptance_runs set starts_at=now()-interval '1 hour',expires_at=now()+interval '1 hour',enabled=false where id=${literal(runId)}`);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);assert.equal(control(),unchanged);
 // Genuine path still uses its original clock and rejects synthetic classes/
 // actors even once armed in the disposable environment.
 sql("update private.retention_genuine_control set enabled=true,activate_at=clock_timestamp()-interval '1 day'");
 const genuineIds=[klass.id,...additional.filter(c=>c.class_name!=='Retention outside').map(c=>c.id)].sort();
 // The earlier emergency-disable scenario intentionally left 'second' off.
 assert.deepEqual((await access(administrator)).classes.map(c=>c.id).sort(),genuineIds.filter(id=>id!==second));
 sql(`update private.retention_genuine_classes set enabled=true where class_id=${literal(second)}`);
 assert.deepEqual((await access(administrator)).classes.map(c=>c.id).sort(),genuineIds);
 assert.ok((await classReport(administrator,classA)).error);
 assert.equal((await post(action,synthetic,{action:'queue'})).status,403);
 sql("update private.retention_genuine_control set enabled=false,activate_at=timestamptz '2027-01-10 16:00:00+00'");
});
