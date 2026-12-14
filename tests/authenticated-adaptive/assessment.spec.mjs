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
    if(!/^\/src\/assessment\/[a-z-]+\.(js|css)$/.test(p)&&p!=='/src/vocabulary/unit-themes.js')return route.abort();
    return route.fulfill({contentType:p.endsWith('.css')?'text/css':'text/javascript',body:await readFile('.'+p,'utf8')});
   });
   await page.goto('http://localhost:4179/');
   assert.equal(await page.evaluate(()=>window.isSecureContext&&typeof crypto.randomUUID==='function'),true,'browser must match production secure-context request ID support');
   return page;
  }
  const staff=await pageFor(teacher,1280),student=await pageFor(learner,390);
  await staff.evaluate(async classId=>{const {mountAssessmentTeacher}=await import('/src/assessment/teacher-view.js');mountAssessmentTeacher(document.querySelector('#app'),{invoke:window.authenticatedAssessment,classes:[{id:classId,name:'Synthetic class'}]});},klass.id);
  await staff.getByRole('button',{name:'Create assessment'}).click();
  await staff.getByRole('button',{name:'Next step'}).click();
  await staff.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await staff.getByRole('button',{name:'Next step'}).click();
  await staff.getByLabel('Spelling questions').fill('1');
  await staff.getByLabel('Meaning questions').fill('0');
  await staff.getByLabel('Context questions').fill('0');
  await staff.getByRole('button',{name:'Next step'}).click();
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

test('actual Administrator Sandbox entry: full shared teacher and student workspaces with isolated hosted-style transport',{timeout:180000},async()=>{
 const {chromium}=await import('playwright');
 const {readFile,mkdir}=await import('node:fs/promises');
 const {resolve,extname}=await import('node:path');
 const administrator=await profile('parity-admin','admin');
 const sandbox=createAssessmentHandler({enabled:true,sandboxOnly:true,authClient,adminClient:admin,allowedOrigin:'http://localhost:4180'});
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const dir=resolve('test-results/assessment-parity');await mkdir(dir,{recursive:true});
 const root=resolve('.');
 try{
  const page=await browser.newPage({viewport:{width:1360,height:900},acceptDownloads:true});
  page.on('pageerror',e=>console.log('Sandbox page error:',e.message));
  page.on('requestfailed',r=>console.log('Sandbox request failed:',new URL(r.url()).pathname,r.failure()?.errorText));
  await page.route('http://localhost:4180/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/login-test')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>Test sign-in</body></html>'});
   if(path==='/src/config.js')return route.fulfill({contentType:'text/javascript',body:'export const getSupabaseConfig=()=>('+JSON.stringify({url:'http://localhost:4180/api',publishableKey:process.env.SUPABASE_ANON_KEY})+');'});
   if(path.startsWith('/api/')){
    const req=route.request(),url=new URL(req.url()),headers={...req.headers()};delete headers.host;delete headers.origin;delete headers['content-length'];
    const upstream=api+path.slice(4)+url.search;
    const init={method:req.method(),headers,...(!['GET','HEAD','OPTIONS'].includes(req.method())?{body:req.postData()}: {})};
    const response=path==='/api/functions/v1/supervised-assessment-action'?await sandbox(new Request(upstream,init)):await fetch(upstream,init);
    const resultHeaders=Object.fromEntries(response.headers);delete resultHeaders['content-encoding'];delete resultHeaders['content-length'];
    return route.fulfill({status:response.status,headers:resultHeaders,body:Buffer.from(await response.arrayBuffer())});
   }
   const file=resolve(root,'.'+path);if(!file.startsWith(root+'/'))return route.abort();
   const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
   try{return route.fulfill({contentType:types[extname(file)]??'application/octet-stream',body:await readFile(file)});}catch{return route.fulfill({status:404,body:'not found'});}
  });
  await page.goto('http://localhost:4180/login-test');
  await page.evaluate(async()=>{const {getSupabaseClient}=await import('/src/supabase.js');const c=await getSupabaseClient();const {error}=await c.auth.signInWithPassword({email:'assessment-parity-admin@synthetic.invalid',password:'Synthetic-assessment-5!'});if(error)throw Error(error.message);});
  await page.goto('http://localhost:4180/admin-sandbox.html');
  await page.getByRole('button',{name:'Assessment Centre sandbox'}).click();
  await page.getByRole('heading',{name:'Assessment history'}).waitFor();
  await page.screenshot({path:dir+'/teacher-history-desktop.png',fullPage:true});
  const classes=page.getByLabel('Class',{exact:true});assert.equal(await classes.locator('option').count(),2);
  await classes.selectOption({label:'Synthetic G10 ESL B'});
  await page.getByRole('button',{name:'Create assessment'}).click();
  await page.getByLabel('Title',{exact:true}).fill('Parity spelling');
  await page.getByRole('button',{name:'Next step'}).click();
  await page.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await page.getByLabel('Vocabulary pathway (target pool)').selectOption('spelling_recall');
  await page.getByRole('button',{name:'Load words from selected units'}).click();
  await page.locator('.assessment-targets input[type=checkbox]').first().check();
  await page.screenshot({path:dir+'/teacher-builder-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Next step'}).click();
  await page.getByLabel('Spelling questions').fill('1');
  await page.getByRole('button',{name:'Next step'}).click();
  await page.getByRole('button',{name:'Generate draft'}).click();
  await page.getByRole('button',{name:'Confirm moderated form'}).waitFor();
  await page.getByLabel('Edit title').fill('Parity spelling edited');
  await page.getByRole('button',{name:'Save draft changes'}).click();
  await page.getByRole('heading',{name:'Parity spelling edited'}).waitFor();
  await page.getByRole('button',{name:'Set evidence phase'}).click();
  await page.getByText('Evidence phase saved.',{exact:true}).waitFor();
  const teacherWord=(await page.locator('.assessment-question strong').first().textContent()).replace(/^\d+\. /,'');
  await page.getByRole('button',{name:'Confirm moderated form'}).click();
  await page.getByRole('button',{name:'Start assessment'}).click();
  await page.getByRole('button',{name:'Close assessment'}).waitFor();
  await page.getByRole('button',{name:'Student experience'}).click();
  assert.equal(await page.getByLabel('Synthetic learner',{exact:true}).locator('option').count(),3);
  await page.getByRole('button',{name:/Parity spelling edited/}).click();
  await page.getByRole('button',{name:'Start assessment'}).click();
  await page.getByLabel('Word 1').fill(teacherWord);
  await page.screenshot({path:dir+'/student-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:dir+'/student-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Submit assessment'}).click();
  await page.getByRole('button',{name:'Confirm submission'}).click();
  await page.getByRole('heading',{name:'Responses received'}).waitFor();
  await page.getByRole('button',{name:'Teacher workspace'}).click();
  const actionsMenu=page.locator('.assessment-actions').first();await actionsMenu.locator('summary').click();assert.equal(await actionsMenu.getAttribute('open'),'');await page.getByRole('heading',{name:'Assessment history'}).click();assert.equal(await actionsMenu.getAttribute('open'),null);
  await page.getByRole('button',{name:'Open',exact:true}).click();
  await page.getByText(/3 eligible · 1 submitted/).waitFor();
  await page.getByRole('button',{name:'Close assessment'}).click();
  await page.getByRole('button',{name:'Release results'}).click();
  await page.getByRole('button',{name:'Reuse as new draft'}).waitFor();
  const exportResults=page.waitForEvent('download');await page.getByRole('button',{name:'Export class results CSV'}).click();assert.equal((await exportResults).suggestedFilename(),'supervised-assessment-class-results.csv');
  await page.getByRole('button',{name:'Authorise make-up'}).first().click();
  await page.getByRole('heading',{name:'Parity spelling edited — make-up'}).waitFor();
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.locator('.assessment-history-card').filter({hasText:'Parity spelling edited'}).filter({hasNotText:'make-up'}).getByRole('button',{name:'Open',exact:true}).click();
  await page.getByRole('button',{name:'Reuse as new draft'}).click();
  await page.getByRole('heading',{name:'Parity spelling edited — copy'}).waitFor();
  await page.getByRole('button',{name:'Save item'}).click();
  await page.getByRole('button',{name:'Confirm moderated form'}).waitFor();
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.getByRole('button',{name:'Student experience'}).click();
  await page.getByRole('button',{name:/Parity spelling edited · Submitted/}).click();
  await page.getByText('1 / 1 · Submitted',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Teacher workspace'}).click();
  await page.getByRole('button',{name:'Educational impact'}).click();
  await page.getByRole('heading',{name:'Educational impact — released supervised evidence'}).waitFor();
  await page.screenshot({path:dir+'/impact-mobile.png',fullPage:true});
  await page.setViewportSize({width:1360,height:900});
  await page.screenshot({path:dir+'/impact-desktop.png',fullPage:true});
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export aggregate CSV'}).click();
  assert.equal((await download).suggestedFilename(),'supervised-assessment-impact.csv');
  await page.evaluate(()=>{window.print=()=>{document.body.dataset.printRequested='true';};});
  await page.getByRole('button',{name:'Print report'}).click();assert.equal(await page.locator('body').getAttribute('data-print-requested'),'true');
  await page.emulateMedia({media:'print'});assert.equal(await page.locator('.assessment-private-report').first().isVisible(),false);await page.emulateMedia({media:'screen'});
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.getByLabel('Class',{exact:true}).selectOption({label:'Synthetic G9 ESL A'});
  await page.getByRole('button',{name:'Create assessment'}).click();
  await page.getByLabel('Title',{exact:true}).fill('Parity mixed');
  await page.getByLabel('Duration (minutes)').fill('8');
  await page.getByLabel('Scheduled availability (optional, local time)').fill('2099-12-31T12:00');
  await page.getByRole('button',{name:'Next step'}).click();
  await page.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await page.getByRole('button',{name:'Next step'}).click();
  await page.getByLabel('Spelling questions').fill('1');
  await page.getByLabel('Meaning questions').fill('1');
  await page.getByLabel('Context questions').fill('1');
  await page.getByRole('button',{name:'Next step'}).click();
  await page.getByRole('button',{name:'Generate draft'}).click();
  await page.getByRole('heading',{name:'Parity mixed'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Save item'}).count(),3);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:dir+'/teacher-mixed-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Confirm moderated form'}).click();
  await page.getByRole('button',{name:'Start assessment'}).click();
  await page.getByText('Assessment unavailable. Check permissions, connection and content selection.',{exact:true}).waitFor();
  assert.equal(sql(`select count(*) from assessment_candidate.sessions where teacher_id='${administrator.id}' and sandbox_owner is null`),'0');
 }finally{await browser.close();}
});
