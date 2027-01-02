import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import {createClient} from '../../src/vendor/supabase-2.117.3.js';
import {serve} from '../helpers/pathway-geometry-harness.mjs';
const api=process.env.SUPABASE_URL, anon=process.env.SUPABASE_ANON_KEY,service=process.env.SUPABASE_SERVICE_ROLE_KEY,db=process.env.DB_URL;
assert.equal(api,'http://127.0.0.1:54321');
assert.match(db??'',/@127\.0\.0\.1:54322\/postgres$/);
const root=fileURLToPath(new URL('../..',import.meta.url));
const admin=createClient(api,service,{auth:{persistSession:false,autoRefreshToken:false}});
const ordinary=process.env.FORMATIVE_WRITING_HOMEWORK_ONLY==='true';
const firstDraft=!ordinary&&process.env.WRITING_FIRST_DRAFT_ONLY==='true';
const formativeArgs=(a,id)=>({p_assignment:id,p_response:a.p_response??'A synthetic response with supporting detail.'});
const password='Synthetic-Writing-Hw-Only-5!';
const checked=async(p,label)=>{const {data,error}=await p;assert.ifError(error?Error(label+': '+error.message):null);return data;};
const ownerSql=sql=>execFileSync('psql',[db,'-XAtq','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8'}).trim();
const insert=(table,record)=>checked(admin.from(table).insert(record),table);
async function user(name,role){
 const email=name+'@synthetic.invalid';
 const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true}),'create '+name);
 await checked(admin.from('profiles').upsert({id:user.id,school_email:email,display_name:name,role,active:true,must_change_password:false}),'profile');
 const client=createClient(api,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 await checked(client.auth.signInWithPassword({email,password}),'sign in '+name);
 return {id:user.id,email,client};
}
const args=(classId,app)=>({p_request:crypto.randomUUID(),p_class:classId,p_title:'Synthetic '+app,p_instructions:'Write independently.',p_app:app,p_task:'You recently visited a fictional museum with your class.\n\nWrite '+(app==='email_writing'?'an email to your friend':app==='review_writing'?'a review for your school website':'an essay for your teacher')+' about the visit.\n\nIn your writing, you should:\n• describe what you saw\n• explain what surprised you\n• say whether you would recommend the museum.\n\nWrite between 120 and 160 words.',p_task_id:'hw_'+crypto.randomUUID(),p_task_version:1,p_due:new Date(Date.now()+7*86400000).toISOString()});
const submitArgs=(a,id)=>({p_request_id:crypto.randomUUID(),p_app:a.p_app,p_task:a.p_task,p_response:'A synthetic response with supporting detail.',p_task_id:a.p_task_id,p_task_version:a.p_task_version,p_assignment:id});
const rpc=(who,n,p)=>checked(who.client.rpc(n,p),n);
test('real authenticated Homework Centre writing contract, browser and safeguards',{timeout:240000},async()=>{
 if(ordinary)await mkdir('formative-writing-evidence',{recursive:true});
 const shot=async(page,name)=>{if(ordinary)await page.screenshot({path:'formative-writing-evidence/'+name+'.png',fullPage:true});};
 const teacher=await user('hwteacher','teacher'),student=await user('hwstudent','student'),outsider=await user('hwoutsider','student'),otherTeacher=await user('hwotherteacher','teacher'),secondStudent=ordinary?await user('hwsecondstudent','student'):null;
 const classes=await checked(admin.from('classes').insert([{class_name:'G9 Synthetic writing'},{class_name:'G9 Synthetic outside'},...(ordinary?[{class_name:'G10 Synthetic second'}]:[])]).select('id,class_name'),'classes');
 const cls=classes.find(c=>c.class_name.includes('writing')).id,out=classes.find(c=>c.class_name.includes('outside')).id;
 await insert('teacher_classes',[{teacher_id:teacher.id,class_id:cls},{teacher_id:otherTeacher.id,class_id:out}]);
 await insert('student_class_memberships',[{student_id:student.id,class_id:cls},{student_id:outsider.id,class_id:out}]);
 if(ordinary){const second=classes.find(c=>c.class_name.includes('second')).id;await insert('teacher_classes',[{teacher_id:teacher.id,class_id:second}]);await insert('student_class_memberships',[{student_id:secondStudent.id,class_id:second}]);}
 assert.equal(await rpc(teacher,'homework_writing_status'),false);
 if(firstDraft)assert.equal(await rpc(student,'writing_first_draft_status'),false);
 assert.ok((await teacher.client.rpc('homework_publish_writing',args(cls,'email_writing'))).error);
 assert.equal(Number(ownerSql('select count(*) from private.writing_retained_versions')),0);
 if(ordinary){assert.equal(await rpc(teacher,'homework_formative_writing_status'),false);ownerSql('update private.formative_homework_policy set enabled=true');}else ownerSql("update private.writing_retention_policy set enabled=true,approval_reference='SYNTHETIC LOCAL ONLY',retention_mode='enrolment',receipt_secret='fictional-local-receipt-secret-no-production-1234',homework_enabled=true");
 if(firstDraft)ownerSql('update private.writing_retention_policy set first_draft_enabled=true');
 let browser,server;
 try{
  assert.equal(await rpc(teacher,'homework_writing_status'),true);
  if(ordinary){assert.equal(await rpc(teacher,'homework_formative_writing_status'),true);assert.equal(await rpc(student,'writing_retention_status'),false);assert.equal(await rpc(student,'writing_first_draft_status'),false);}
  assert.ok((await otherTeacher.client.rpc('homework_publish_writing',args(cls,'review_writing'))).error);
  const catalogue=await rpc(teacher,'homework_catalogue');assert.ok(Array.isArray(catalogue)&&catalogue.length>0,'Synthetic catalogue unavailable');
  const roster=await rpc(teacher,'homework_classes');assert.ok(roster.some(c=>c.id===cls),'Teacher class not visible');
  const {server:s,origin}=await serve(root);server=s;
  // Forward only local Auth/PostgREST via same-origin test HTTP server.
  // This avoids a browser CORS mismatch and Playwright response disposal; never mock an RPC.
  const staticHandler=server.listeners('request')[0];server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
   const target=new URL(req.url,origin);
   if(!['/auth/v1/','/rest/v1/'].some(prefix=>target.pathname.startsWith(prefix)))return staticHandler(req,res);
   try{
    const headers={...req.headers};for(const name of ['host','connection','content-length','accept-encoding','origin','referer','sec-fetch-site','sec-fetch-mode','sec-fetch-dest'])delete headers[name];
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=Buffer.concat(chunks);
    const upstream=await fetch(api+target.pathname+target.search,{method:req.method,headers,...(body.length?{body}:{}),redirect:'manual',signal:AbortSignal.timeout(10000)});
    const responseHeaders={};for(const name of ['content-type','content-range','preference-applied','range-unit'])if(upstream.headers.has(name))responseHeaders[name]=upstream.headers.get(name);
    res.writeHead(upstream.status,responseHeaders).end(Buffer.from(await upstream.arrayBuffer()));
   }catch(error){res.writeHead(502,{'content-type':'application/json'}).end(JSON.stringify({message:'Synthetic local proxy error: '+error.name}));}
  });
  browser=await chromium.launch();
  const open=async(who,staff,app,home=false,disabled=false)=>{
   const page=await browser.newPage({viewport:{width:ordinary?1440:staff?1280:390,height:900}});
   const fixture=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/home-skills.css"><link rel="stylesheet" href="/homework.css"><link rel="stylesheet" href="/writing-activity.css"><div id="app"></div><script type="module">
import {createClient} from '/src/vendor/supabase-2.117.3.js';import {openHomework} from '/src/homework/centre.js';
const client=createClient(location.origin,${JSON.stringify(anon)},{auth:{persistSession:false,autoRefreshToken:false}});
try{const {error}=await client.auth.signInWithPassword({email:${JSON.stringify(who.email)},password:${JSON.stringify(password)}});if(error)throw Error('Browser authentication failed: '+error.message);
const checkedClient=client;
if(${home}){const {renderHome}=await import('/src/views/home.js');const {setPendingWriting}=await import('/src/views/pending-writing.js?v=adaptive-v3-2c-v1');const root=document.querySelector('#app');renderHome(root,{role:'teacher',display_name:'Synthetic Teacher',active:true,must_change_password:false},[],{students:[],assignedClassCount:2});const {data,error}=await client.rpc('pending_writing_for_staff',{});if(error)throw error;setPendingWriting(root,{status:'ready',rows:data});}else await openHomework({mount:document.querySelector('#app'),client:checkedClient,staff:${staff},onBack:()=>{},writingPolicy:${disabled?'{enabled:false}':ordinary?'undefined':`{inline:true,enabled:true,firstDraftEnabled:${firstDraft}}`}});window.fixtureReady=true;
}catch(error){window.fixtureError=String(error.message??error);document.querySelector('#app').textContent=window.fixtureError;}
</script>`;
   const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',msg=>{if(msg.type()==='error'&&msg.text().startsWith('Synthetic RPC '))errors.push(msg.text());});page.on('requestfailed',r=>{const u=new URL(r.url());errors.push('Failed request '+u.pathname+': '+r.failure()?.errorText);});
   await page.route('**/authenticated-writing-homework*',r=>r.fulfill({contentType:'text/html',body:fixture}));await page.goto(origin+'/authenticated-writing-homework');
   try{await page.waitForFunction(()=>window.fixtureReady||window.fixtureError,{},{timeout:12000});const e=await page.evaluate(()=>window.fixtureError??null);assert.equal(e,null);assert.equal(await page.locator('.hw-error:not([hidden])').count(),0);}catch(error){throw Error('Synthetic browser fixture failed: '+(await page.locator('#app').innerText()).slice(0,500)+'; '+errors.join(' | ')+'; '+error.message);}
   return page;
  };
  // Exercise a genuine authenticated teacher browser composer before learner routing.
  if(ordinary){const disabledPage=await open(teacher,true,'email_writing',false,true);await disabledPage.getByRole('button',{name:'Create homework'}).click();assert.equal(await disabledPage.locator('[name=module]').count(),0);await shot(disabledPage,'00-disabled-policy-baseline');await disabledPage.close();}
  const teacherPage=await open(teacher,true,'email_writing');
  await teacherPage.getByRole('button',{name:'Create homework'}).click();
  await teacherPage.locator('[name=title]').fill('Synthetic browser-authored email');
  await shot(teacherPage,'01-assignment-type-selector');
  await teacherPage.locator('[name=module]').selectOption('email_writing');
  await teacherPage.locator('[name=writingTask]').fill('You recently visited a fictional museum.\n\nWrite an email to your friend about the visit.\n\nIn your email, you should:\n• describe the museum\n• explain what surprised you\n• say whether you would recommend it.\n\nWrite between 120 and 160 words.');
  await teacherPage.locator('[name=due]').fill('2099-01-01T12:00');
  await teacherPage.locator('[name=class][value="'+cls+'"]').check();
  if(ordinary)await teacherPage.locator('[name=class][value="'+classes.find(c=>c.class_name.includes('second')).id+'"]').check();
  await teacherPage.locator('[data-hw-student-dialog] [name=student]').first().waitFor({state:'attached'});
  await shot(teacherPage,'02-writing-composer');
  await teacherPage.getByRole('button',{name:'Preview',exact:true}).click();
  await shot(teacherPage,'03-examination-question-preview');
  await teacherPage.getByRole('button',{name:ordinary?'Publish to 2 classes':'Publish homework',exact:true}).click();
  if(ordinary){await teacherPage.getByText('Homework published to 2 classes.').waitFor();await teacherPage.getByRole('button',{name:'View details for Synthetic browser-authored email'}).first().click();}
  await teacherPage.locator('.hw-detail-heading').getByRole('heading',{name:'Synthetic browser-authored email'}).waitFor();
  await shot(teacherPage,'04-published-homework-details');
  await teacherPage.close();
  const authoredRows=(await rpc(teacher,'homework_read')).filter(a=>a.title==='Synthetic browser-authored email');const authored=authoredRows.find(a=>a.class_id===cls);if(ordinary){assert.equal(authoredRows.length,2);assert.equal(authoredRows.find(a=>a.class_id!==cls).summary.assigned,1);assert.equal((await rpc(secondStudent,'homework_read')).filter(a=>a.title==='Synthetic browser-authored email').length,1);}
  assert.ok(authored?.writing_task_id);assert.equal(authored.writing_app,'email_writing');assert.equal(authored.summary.assigned,1);
  for(const app of ['email_writing','review_writing','essay_writing']){
   const a=args(cls,app),id=await rpc(teacher,'homework_publish_writing',a);
   assert.equal(await rpc(teacher,'homework_publish_writing',a),id);
   assert.deepEqual(await rpc(outsider,'homework_read',{p_assignment:id}),[]);
   assert.deepEqual(await rpc(otherTeacher,'homework_read',{p_assignment:id}),[]);
   assert.ok((await outsider.client.rpc('writing_submit_version',submitArgs(a,id))).error);
   if(ordinary){assert.ok((await outsider.client.rpc('homework_submit_formative_writing',formativeArgs(a,id))).error);assert.ok((await teacher.client.rpc('homework_submit_formative_writing',formativeArgs(a,id))).error);assert.ok((await student.client.rpc('writing_submit_version',submitArgs(a,id))).error);}
   assert.ok((await student.client.rpc('writing_submit_version',{...submitArgs(a,id),p_task_version:2})).error);
   if(firstDraft){assert.ok((await outsider.client.rpc('writing_first_draft_begin',{p_assignment:id})).error);assert.ok((await student.client.rpc('writing_submit_version',submitArgs(a,id))).error);assert.equal(await rpc(student,'writing_first_draft_status'),true);assert.equal(await rpc(teacher,'writing_first_draft_status'),false);}
   const page=await open(student,false,app);
   const card=page.locator('article').filter({has:page.getByRole('heading',{name:a.p_title})});
   if(app==='email_writing')await shot(page,'05-student-homework-card');
   await card.getByRole('button',{name:'Start writing'}).click();
   await page.getByLabel('Your response').fill('A synthetic response with supporting detail.');
   if(app==='email_writing')await shot(page,'06-assigned-writing-interface');
   await page.locator('[name=consent]').check();
   if(ordinary&&app==='email_writing'){
    await page.route('**/rest/v1/rpc/homework_submit_formative_writing',route=>route.abort(),{times:1});
    await page.getByRole('button',{name:'Submit writing'}).click();
    await page.getByText('Not submitted. Your writing is still here. Please try again.').waitFor();
    assert.equal(await page.getByLabel('Your response').inputValue(),'A synthetic response with supporting detail.');
    await page.getByRole('button',{name:'My Homework'}).click();
    await card.getByRole('button',{name:'Start writing'}).click();
    assert.equal(await page.getByLabel('Your response').inputValue(),'A synthetic response with supporting detail.');
    await page.locator('[name=consent]').check();
   }
   await page.getByRole('button',{name:'Submit writing'}).click();
   await page.getByText('Writing submitted. Your homework is complete.').waitFor();if(app==='email_writing')await shot(page,'07-submission-confirmation');await page.close();
   const detail=(await rpc(teacher,'homework_read',{p_assignment:id}))[0];assert.equal(detail.summary.completed,1);
   if(ordinary){
    const [mark]=await rpc(teacher,'homework_formative_writing_results',{p_assignment:id});assert.equal(mark.student_id,student.id);assert.equal(mark.marking_status,'awaiting');
    assert.equal(await rpc(student,'homework_submit_formative_writing',formativeArgs(a,id)),mark.submission_id);
    assert.ok((await student.client.rpc('homework_submit_formative_writing',{p_assignment:id,p_response:'Different retry'})).error);
    const [pending]=await rpc(teacher,'pending_writing_for_staff',{p_submission_id:mark.submission_id});assert.equal(pending.class_id,cls);assert.equal(pending.app_key,app);
    assert.deepEqual(await rpc(otherTeacher,'homework_formative_writing_results',{p_assignment:id}),[]);
    let markingPage=null;
    if(app==='email_writing'){const homePage=await open(teacher,true,app,true);await homePage.getByRole('heading',{name:/Awaiting marking/}).waitFor();const queue=homePage.locator('[data-pending-writing]');assert.equal(await queue.locator('[data-submission-id="'+mark.submission_id+'"]').count(),1);assert.equal(await homePage.locator('[data-pending-writing-notifications] [data-submission-id="'+mark.submission_id+'"]').count(),1);await shot(homePage,'08-teacher-awaiting-marking');await homePage.close();markingPage=await open(teacher,true,app);await markingPage.getByRole('button',{name:'View details for '+a.p_title}).click();await markingPage.getByRole('button',{name:'Mark writing'}).click();await markingPage.getByRole('heading',{name:'Teacher assessment'}).waitFor();await shot(markingPage,'09-exact-marking-workspace');}
    let annotations=[{id:crypto.randomUUID(),start:2,end:11,quote:'synthetic',color:'yellow',code:'WW',comment:'Choose a more precise word.'}];
    if(markingPage){
      await markingPage.getByRole('button',{name:'Annotate selection or insertion point'}).waitFor();
      await markingPage.locator('.wa-annotation-text').evaluate(el=>{const range=document.createRange();range.setStart(el.firstChild,2);range.setEnd(el.firstChild,11);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);});
      await markingPage.getByRole('button',{name:'Annotate selection or insertion point'}).click();
      await markingPage.locator('.wa-annotation-pop').getByRole('button',{name:/^WW —/}).click();
      await markingPage.locator('.wa-annotation-pop').getByRole('button',{name:'Annotation comment'}).click();
      await markingPage.getByLabel('Short teacher comment').fill('Choose a more precise word.');
      await markingPage.getByRole('button',{name:'Save comment'}).click();
      await markingPage.getByText('Annotations saved. Private draft.').waitFor();
      await markingPage.locator('label:has(input[name=content][value="4"])').click();
      await markingPage.locator('label:has(input[name=language][value="6"])').click();
      await markingPage.getByLabel('Strengths').fill('Clear purpose');
      await markingPage.getByLabel('Priorities for improvement').fill('Add details');
      await markingPage.getByLabel('Actionable next steps').fill('Revise the conclusion');
      await markingPage.getByRole('button',{name:'Save draft'}).click();
      await markingPage.getByText('Draft saved. Not yet visible to the student.').waitFor();
      annotations=(await checked(teacher.client.from('writing_formative_feedback').select('annotations').eq('submission_id',mark.submission_id),'browser annotations'))[0].annotations;
      assert.equal(annotations.length,1);assert.equal(annotations[0].quote,'synthetic');assert.equal(annotations[0].code,'WW');assert.equal(annotations[0].comment,'Choose a more precise word.');
      await markingPage.close();markingPage=await open(teacher,true,app);
      await markingPage.getByRole('button',{name:'View details for '+a.p_title}).click();
      await markingPage.getByRole('button',{name:'Mark writing'}).click();
      await markingPage.locator('[data-mark-status]').filter({hasText:'Draft'}).waitFor();
      assert.equal(await markingPage.getByLabel('Strengths').inputValue(),'Clear purpose');
    }else{
      const saved=await checked(teacher.client.from('writing_formative_feedback').insert({submission_id:mark.submission_id,content:4,language:6,strengths:'Clear purpose',priorities:'Add details',next_steps:'Revise the conclusion',annotations}).select('submission_id,released'),'save draft');assert.equal(saved[0].released,false);
    }
    assert.deepEqual(await checked(student.client.from('writing_formative_feedback').select('submission_id').eq('submission_id',mark.submission_id),'student private draft'),[]);
    assert.equal((await rpc(teacher,'homework_formative_writing_results',{p_assignment:id}))[0].marking_status,'draft');
    if(markingPage){markingPage.once('dialog',dialog=>dialog.accept());await markingPage.getByRole('button',{name:'Return marked work'}).click();await markingPage.getByText('Marked work returned successfully.').waitFor();await markingPage.close();}else await checked(teacher.client.from('writing_formative_feedback').update({released:true}).eq('submission_id',mark.submission_id).select('submission_id'),'release');
    assert.equal((await rpc(student,'homework_formative_writing_results',{p_assignment:id}))[0].marking_status,'released');
    assert.equal((await checked(student.client.from('writing_formative_feedback').select('content,language,released').eq('submission_id',mark.submission_id),'released feedback'))[0].language,6);
    assert.deepEqual((await checked(student.client.from('writing_formative_feedback').select('annotations').eq('submission_id',mark.submission_id),'released annotations'))[0].annotations,annotations);
    assert.deepEqual(await rpc(teacher,'pending_writing_for_staff',{p_submission_id:mark.submission_id}),[]);
    if(app==='email_writing'){const feedbackPage=await open(student,false,app);await feedbackPage.locator('details.hw-learner-history > summary').click();const completedCard=feedbackPage.locator('article').filter({has:feedbackPage.getByRole('heading',{name:a.p_title})});await completedCard.getByRole('button',{name:'Teacher feedback'}).click();await feedbackPage.getByText('Clear purpose').waitFor();await shot(feedbackPage,'10-released-student-feedback');await feedbackPage.close();}
   }
   if(firstDraft){const p=JSON.parse(ownerSql(`select row_to_json(d) from (select id,capture_id,assessment_digest from private.writing_first_draft_sessions where assignment_id='${id}') d`));assert.ok(p.capture_id);const verify={p_capture:p.capture_id,p_session:p.id,p_assignment:id,p_app:app,p_task:a.p_task,p_task_id:a.p_task_id,p_task_version:1,p_assessment_digest:p.assessment_digest};assert.equal(await rpc(student,'writing_first_draft_feedback_allowed',verify),true);assert.equal(await rpc(student,'writing_first_draft_feedback_allowed',{...verify,p_assessment_digest:'0'.repeat(64)}),false);assert.ok((await outsider.client.rpc('writing_first_draft_feedback_allowed',verify)).error);}

   assert.ok((await rpc(student,'student_notifications_read')).some(n=>n.assignment_id===id&&n.kind==='completed'));
   await rpc(teacher,'homework_manage',{p_id:id,p_action:'archive'});
   assert.equal((await rpc(teacher,'homework_read',{p_assignment:id}))[0].summary.completed,1);
   assert.ok((await teacher.client.rpc('homework_delete',{p_id:id})).error);
  }
  // Concurrent exact retry yields a single durable version. A concurrent close
  // either prevents the submission or preserves the completion in its snapshot.
  const a=args(cls,'review_writing'),id=await rpc(teacher,'homework_publish_writing',a),sub=submitArgs(a,id);
  const session=firstDraft?await rpc(student,'writing_first_draft_begin',{p_assignment:id}):null;
  const capture={p_session:session,p_request:sub.p_request_id,p_response:sub.p_response};
  const [one,two]=await Promise.all(ordinary?[rpc(student,'homework_submit_formative_writing',formativeArgs(sub,id)),rpc(student,'homework_submit_formative_writing',formativeArgs(sub,id))]:firstDraft?[rpc(student,'writing_first_draft_capture',capture),rpc(student,'writing_first_draft_capture',capture)]:[rpc(student,'writing_submit_version',sub),rpc(student,'writing_submit_version',sub)]);assert.deepEqual(one,two);
  if(firstDraft)assert.ok((await student.client.rpc('writing_first_draft_capture',{...capture,p_response:'Tampered retry.'})).error);
  assert.equal((await rpc(teacher,'homework_read',{p_assignment:id}))[0].summary.completed,1);
  const b=args(cls,'essay_writing'),bid=await rpc(teacher,'homework_publish_writing',b);
  const closeSession=firstDraft?await rpc(student,'writing_first_draft_begin',{p_assignment:bid}):null;
  const [submission,closure]=await Promise.all([ordinary?student.client.rpc('homework_submit_formative_writing',formativeArgs(b,bid)):firstDraft?student.client.rpc('writing_first_draft_capture',{p_session:closeSession,p_request:crypto.randomUUID(),p_response:'Synthetic before closure.'}):student.client.rpc('writing_submit_version',submitArgs(b,bid)),teacher.client.rpc('homework_manage',{p_id:bid,p_action:'archive'})]);
  assert.ifError(closure.error);const after=(await rpc(teacher,'homework_read',{p_assignment:bid}))[0];
  assert.ok(after.archived_at);assert.equal(after.summary.completed,submission.error?0:1);
  if(ordinary){
   const selected={...args(cls,'essay_writing'),p_students:[student.id]};const selectedId=await rpc(teacher,'homework_publish_writing',selected);assert.equal((await rpc(teacher,'homework_read',{p_assignment:selectedId}))[0].summary.assigned,1);
   assert.ok((await teacher.client.rpc('homework_publish_writing',{...args(cls,'essay_writing'),p_students:[outsider.id]})).error);
   assert.ok((await teacher.client.rpc('homework_publish_writing',{...args(cls,'essay_writing'),p_due:new Date(Date.now()-10000).toISOString()})).error);
   ownerSql(`update public.homework_assignments set assigned_at=now()-interval '2 days',due_at=now()-interval '1 day' where id='${selectedId}'`);
   assert.equal((await rpc(student,'homework_read',{p_assignment:selectedId}))[0].students[0].status,'overdue');
   await rpc(student,'homework_submit_formative_writing',formativeArgs(selected,selectedId));assert.equal((await rpc(teacher,'homework_read',{p_assignment:selectedId}))[0].summary.completed_late,1);
  }
  const c=args(cls,'email_writing'),cid=await rpc(teacher,'homework_publish_writing',c);
  if(ordinary){assert.equal(ownerSql('select count(*) from private.writing_retained_versions'),'0');ownerSql('update private.formative_homework_policy set enabled=false');assert.equal(await rpc(student,'homework_formative_writing_status'),false);}else ownerSql("update private.writing_retention_policy set enabled=false");
  assert.equal(await rpc(teacher,'homework_writing_status'),false);assert.ok((await student.client.rpc('writing_submit_version',submitArgs(c,cid))).error);
  assert.equal(ownerSql('select homework_enabled from private.writing_retention_policy'),'f');
  if(firstDraft){assert.equal(ownerSql('select first_draft_enabled from private.writing_retention_policy'),'f');assert.equal(await rpc(student,'writing_first_draft_status'),false);}
 }finally{
  if(ordinary)ownerSql('update private.formative_homework_policy set enabled=false');else ownerSql('update private.writing_retention_policy set enabled=false');
  await browser?.close();server?.close();
 }
});
