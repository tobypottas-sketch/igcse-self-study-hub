import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createClient} from '../../src/vendor/supabase-2.117.3.js';
import {createAssessmentHandler} from '../../supabase/functions/_shared/supervised-assessment-http.js';
const api=process.env.SUPABASE_URL;
assert.equal(api,'http://127.0.0.1:54321');
assert.match(process.env.DB_URL??'',/@127\.0\.0\.1:54322\/postgres$/);
const options={auth:{persistSession:false,autoRefreshToken:false}};
const admin=createClient(api,process.env.SUPABASE_SERVICE_ROLE_KEY,options);
const authClient=createClient(api,process.env.SUPABASE_ANON_KEY,options);
const handler=createAssessmentHandler({enabled:true,authClient,adminClient:admin,allowedOrigin:'http://127.0.0.1'});
const checked=async p=>{const r=await p;assert.ifError(r.error);return r.data;};
const sql=q=>execFileSync('psql',[process.env.DB_URL,'-XAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
async function profile(name,role){
 const email='assessment-'+name+'@synthetic.invalid',password='Synthetic-assessment-5!';
 const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true}));
 await checked(admin.from('profiles').upsert({id:user.id,school_email:email,display_name:name,role,active:true,must_change_password:false}));
 const client=createClient(api,process.env.SUPABASE_ANON_KEY,options);
 const {session}=await checked(client.auth.signInWithPassword({email,password}));
 return {id:user.id,client,token:session.access_token};
}
async function post(actor,body){
 const response=await handler(new Request('http://127.0.0.1',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+actor.token},body:JSON.stringify(body)}));
 return {status:response.status,body:await response.json()};
}
test('isolated actual Supabase Auth / PostgREST teacher and student lifecycle, concurrent replay and privacy',{timeout:120000},async()=>{
 const teacher=await profile('teacher','teacher'),learner=await profile('learner','student'),absent=await profile('absent','student'),outsider=await profile('outsider','teacher');
 const klass=await checked(admin.from('classes').insert({class_name:'Synthetic Assessment class'}).select('id').single());
 await checked(admin.from('teacher_classes').insert({teacher_id:teacher.id,class_id:klass.id}));
 await checked(admin.from('student_class_memberships').insert([{student_id:learner.id,class_id:klass.id},{student_id:absent.id,class_id:klass.id}]));
 // Synthetic approved form provisioned by the trusted fixture; catalogue
 // resolution and teacher create UI are separate outstanding gates.
 const sessionId=await checked(admin.rpc('assessment_candidate_create',{p_actor:teacher.id,p_class:klass.id,p_title:'Sample assessment',p_duration:420,p_items:[{type:'spelling',teacherWord:'honour',accepted:['honour'],prompt:'Word 1',occurrenceKey:'synthetic-1',catalogueVersion:'fixture'}]}));
 const manage=(actor,transition)=>post(actor,{action:'manage',sessionId,transition});
 assert.equal((await manage(outsider,'ready')).status,403);
 assert.equal((await manage(teacher,'ready')).status,200);
 assert.equal((await manage(teacher,'live')).status,409);
 sql(`insert into assessment_candidate.approved_classes(class_id,approved_at,approved_by) values('${klass.id}',clock_timestamp(),'${teacher.id}')`);
 const waiting=await post(learner,{action:'status',sessionId});
 assert.equal(waiting.status,200);assert.equal(waiting.body.questions,null);
 assert.equal((await manage(teacher,'live')).status,200);
 assert.equal((await post(outsider,{action:'teacher-report',sessionId})).status,403);
 assert.equal((await post(learner,{action:'teacher-report',sessionId})).status,403);
 const started=await post(learner,{action:'start',sessionId});
 assert.equal(started.status,200);assert.equal(JSON.stringify(started.body).includes('honour'),false);
 const itemId=started.body.questions[0].id;
 const direct=await learner.client.rpc('assessment_candidate_submit',{p_actor:learner.id,p_session:sessionId,p_request:crypto.randomUUID()});assert.ok(direct.error);
 assert.equal((await post(learner,{action:'save',sessionId,itemId,answer:' HONOUR ',revision:1})).status,200);
 const payload={action:'submit',sessionId,requestId:crypto.randomUUID()};
 const receipts=await Promise.all([post(learner,payload),post(learner,payload),post(learner,{...payload,requestId:crypto.randomUUID()})]);
 for(const receipt of receipts){assert.equal(receipt.status,200);assert.deepEqual(receipt.body,receipts[0].body);assert.equal('score' in receipt.body,false);}
 assert.equal(sql(`select count(*) from assessment_candidate.submissions where session_id='${sessionId}'`),'1');
 assert.equal((await post(learner,{action:'status',sessionId})).body.result,null);
 assert.equal((await manage(teacher,'closed')).status,200);
 assert.equal((await manage(teacher,'released')).status,200);
 const result=await post(learner,{action:'status',sessionId});assert.deepEqual(result.body.result,{score:1,total:1,finalisation:'manual'});
 const report=await post(teacher,{action:'teacher-report',sessionId});assert.equal(report.status,200);assert.equal(report.body.roster.length,2);
 assert.equal(report.body.roster.find(r=>r.studentId===absent.id).score,null);
});

test('administrator sandbox-only handler runs real marking without any classroom activation',{timeout:120000},async()=>{
 const administrator=await profile('sandbox-admin','admin'),other=await profile('sandbox-other','admin'),student=await profile('sandbox-student','student');
 const sandbox=createAssessmentHandler({enabled:true,sandboxOnly:true,authClient,adminClient:admin,allowedOrigin:'http://127.0.0.1'});
 const invoke=async(actor,body)=>{
  const response=await sandbox(new Request('http://127.0.0.1',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+actor.token},body:JSON.stringify(body)}));
  return {status:response.status,body:await response.json()};
 };
 assert.equal((await invoke(student,{action:'sandbox-init'})).status,403);
 assert.equal((await invoke(administrator,{action:'list'})).status,403);
 const init=await invoke(administrator,{action:'sandbox-init'});assert.equal(init.status,200);
 const sessionId=init.body;
 assert.equal((await invoke(other,{action:'teacher-report',sessionId})).status,403);
 for(const transition of ['ready','live'])assert.equal((await invoke(administrator,{action:'manage',sessionId,transition})).status,200);
 const started=await invoke(administrator,{action:'start',sessionId});assert.equal(started.status,200);assert.equal(JSON.stringify(started.body).includes('honour'),false);
 assert.equal((await invoke(administrator,{action:'save',sessionId,itemId:started.body.questions[0].id,answer:'honour',revision:1})).status,200);
 assert.equal((await invoke(administrator,{action:'submit',sessionId,requestId:crypto.randomUUID()})).status,200);
 for(const transition of ['closed','released'])assert.equal((await invoke(administrator,{action:'manage',sessionId,transition})).status,200);
 const result=await invoke(administrator,{action:'status',sessionId});assert.equal(result.body.result.score,1);
 assert.equal((await post(administrator,{action:'list'})).body.length,0);
 const impact=await invoke(administrator,{action:'sandbox-impact',sessionId});assert.equal(impact.status,200);assert.equal(impact.body.synthetic,true);assert.equal(impact.body.forms[0].completed,1);
});

test('authenticated teacher and student browser journey using real transport and database',{timeout:120000},async()=>{
 const {chromium}=await import('playwright');
 const {readFile}=await import('node:fs/promises');
 const teacher=await profile('browser-teacher','teacher'),learner=await profile('browser-learner','student');
 const klass=await checked(admin.from('classes').insert({class_name:'Synthetic Assessment Browser class'}).select('id').single());
 await checked(admin.from('teacher_classes').insert({teacher_id:teacher.id,class_id:klass.id}));
 await checked(admin.from('student_class_memberships').insert({student_id:learner.id,class_id:klass.id}));
 sql(`insert into assessment_candidate.approved_classes(class_id,approved_at,approved_by) values('${klass.id}',clock_timestamp(),'${teacher.id}')`);
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  async function pageFor(actor,width){
   const page=await browser.newPage({viewport:{width,height:900}});
   await page.exposeFunction('authenticatedAssessment',async body=>{const result=await post(actor,body);if(result.status!==200)throw Error('Assessment unavailable '+result.status);return result.body;});
   await page.route('http://localhost:4179/**',async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><main id="app"></main></body></html>'});
    if(!/^\/src\/assessment\/[a-z-]+\.(js|css)$/.test(p))return route.abort();
    return route.fulfill({contentType:p.endsWith('.css')?'text/css':'text/javascript',body:await readFile('.'+p,'utf8')});
   });
   await page.goto('http://localhost:4179/');
   assert.equal(await page.evaluate(()=>window.isSecureContext&&typeof crypto.randomUUID==='function'),true,'browser must match production secure-context request ID support');
   return page;
  }
  const staff=await pageFor(teacher,1280),student=await pageFor(learner,390);
  await staff.evaluate(async classId=>{const {mountAssessmentTeacher}=await import('/src/assessment/teacher-view.js');mountAssessmentTeacher(document.querySelector('#app'),{invoke:window.authenticatedAssessment,classes:[{id:classId,name:'Synthetic class'}]});},klass.id);
  await staff.getByRole('button',{name:'Create assessment'}).click();
  await staff.getByLabel('Previously taught unit numbers').fill('');
  await staff.getByLabel('Older unit numbers').fill('');
  await staff.getByLabel('Spelling questions').fill('1');
  await staff.getByLabel('Meaning questions').fill('0');
  await staff.getByLabel('Context questions').fill('0');
  await staff.getByLabel('Recent weight').fill('100');
  await staff.getByLabel('Previous weight').fill('0');
  await staff.getByLabel('Older weight').fill('0');
  await staff.getByRole('button',{name:'Generate draft'}).click();
  await staff.getByRole('button',{name:'Confirm moderated form'}).click();
  await staff.getByRole('button',{name:'Start assessment'}).click();
  await staff.getByRole('button',{name:'Close assessment'}).waitFor();
  const rows=(await post(teacher,{action:'list',classId:klass.id})).body;
  const id=rows[0].id;
  const teacherWord=(await post(teacher,{action:'teacher-report',sessionId:id})).body.items[0].teacherWord;
  await student.evaluate(async id=>{const {createAssessmentSession}=await import('/src/assessment/session.js');const {mountAssessmentStudent}=await import('/src/assessment/student-view.js');mountAssessmentStudent(document.querySelector('#app'),{session:createAssessmentSession({sessionId:id,invoke:window.authenticatedAssessment}),pollMs:1000});},id);
  await student.getByRole('button',{name:'Start assessment'}).click();
  await student.getByLabel('Word 1').fill(teacherWord);
  await student.getByRole('button',{name:'Submit assessment'}).click();
  await student.getByRole('button',{name:'Confirm submission'}).click();
  await student.getByRole('heading',{name:'Responses received'}).waitFor();
  await staff.getByRole('button',{name:'Close assessment'}).click();
  await staff.getByRole('button',{name:'Release results'}).click();
  await student.getByText('1 / 1 · Submitted',{exact:true}).waitFor();
 }finally{await browser.close();}
});
