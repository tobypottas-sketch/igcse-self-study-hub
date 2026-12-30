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
    if(!/^\/src\/assessment\/[a-z-]+\.(js|css)$/.test(p)&&p!=='/content/vocabulary/unit-registry.js'&&p!=='/src/writing/first-draft-evidence.js')return route.abort();
    return route.fulfill({contentType:p.endsWith('.css')?'text/css':'text/javascript',body:await readFile('.'+p,'utf8')});
   });
   await page.goto('http://localhost:4179/');
   assert.equal(await page.evaluate(()=>window.isSecureContext&&typeof crypto.randomUUID==='function'),true,'browser must match production secure-context request ID support');
   return page;
  }
  const staff=await pageFor(teacher,1280),student=await pageFor(learner,390);
  await staff.evaluate(async classId=>{const {mountAssessmentTeacher}=await import('/src/assessment/teacher-view.js');mountAssessmentTeacher(document.querySelector('#app'),{invoke:window.authenticatedAssessment,classes:[{id:classId,name:'Synthetic class'}]});},klass.id);
  await staff.getByRole('button',{name:'New test'}).click();

  await staff.locator('.assessment-unit-picker>summary').click();
  await staff.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await staff.getByRole('button',{name:'Done',exact:true}).click();

  await staff.getByLabel('Question count').fill('1');

  await staff.getByRole('button',{name:'Review test'}).click();
  await staff.getByRole('button',{name:'Confirm test'}).click();
  await staff.getByRole('dialog').getByRole('button',{name:'Confirm test',exact:true}).click();
  await staff.getByRole('button',{name:'Start assessment'}).click();
  await staff.getByRole('dialog').getByRole('button',{name:'Start assessment',exact:true}).click();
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
  await staff.getByRole('dialog').getByRole('button',{name:'Close assessment',exact:true}).click();
  await staff.getByRole('button',{name:'Release results'}).click();
  await staff.getByRole('dialog').getByRole('button',{name:'Release results',exact:true}).click();
  await student.getByText('1 / 1 · Submitted',{exact:true}).waitFor();
 }finally{await browser.close();}
});

for(const engine of ['chromium','webkit'])test('actual Administrator Sandbox entry: '+engine+' full shared workspaces and isolated transport',{timeout:240000},async()=>{
 const playwright=await import('playwright');
 const {readFile,mkdir}=await import('node:fs/promises');
 const {resolve,extname}=await import('node:path');
 const administrator=await profile('parity-admin-'+engine,'admin');
 const teacher=await profile('parity-teacher-'+engine,'teacher'),student=await profile('parity-student-'+engine,'student');
 const sandbox=createAssessmentHandler({enabled:true,sandboxOnly:true,authClient,adminClient:admin,allowedOrigin:'http://localhost:4180'});
 const browser=await playwright[engine].launch({headless:true,...(engine==='chromium'?{args:['--no-sandbox']}:{})});
 const dir=resolve('test-results/assessment-parity',engine);await mkdir(dir,{recursive:true});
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
  await page.evaluate(async engine=>{const {getSupabaseClient}=await import('/src/supabase.js');const c=await getSupabaseClient();const {error}=await c.auth.signInWithPassword({email:'assessment-parity-admin-'+engine+'@synthetic.invalid',password:'Synthetic-assessment-5!'});if(error)throw Error(error.message);},engine);
  await page.goto('http://localhost:4180/index.html');
  await page.getByRole('button',{name:'Assessment Centre',exact:true}).waitFor();
  await page.screenshot({path:dir+'/teacher-hub-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:dir+'/teacher-hub-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Assessment Centre',exact:true}).click();
  await page.getByRole('heading',{name:'Live student assessments are disabled'}).waitFor();
  await page.screenshot({path:dir+'/assessment-hub-mobile.png',fullPage:true});
  await page.setViewportSize({width:1360,height:900});
  await page.getByRole('button',{name:'Open assessment sandbox'}).click();
  await page.getByRole('navigation',{name:'Assessment library'}).waitFor();
  await page.screenshot({path:dir+'/teacher-history-desktop.png',fullPage:true});
  const classes=page.getByLabel('Class',{exact:true});assert.equal(await classes.locator('option').count(),2);
  await classes.selectOption({label:'Synthetic G10 ESL B'});
  await page.getByRole('button',{name:'Templates'}).click();
  await page.getByRole('heading',{name:'Assessment templates'}).waitFor();
  await page.screenshot({path:dir+'/templates-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Use Quick spelling test'}).click();
  await page.screenshot({path:dir+'/builder-details-desktop.png',fullPage:true});
  await page.getByLabel('Test name',{exact:true}).fill('Parity spelling');

  await page.locator('.assessment-unit-picker>summary').click();
  await page.getByLabel('Search vocabulary units').fill('transport');
  
  await page.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByText('Advanced options',{exact:true}).click();
  await page.getByRole('checkbox',{name:'Spelling & Recall',exact:true}).check();
  await page.getByRole('button',{name:'Manual selection'}).click();
  await page.locator('.assessment-targets input[type=checkbox]').first().check();
  await page.screenshot({path:dir+'/teacher-builder-desktop.png',fullPage:true});

  await page.getByLabel('Question count').fill('1');

  await page.screenshot({path:dir+'/builder-review-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Review test'}).click();
  await page.getByRole('button',{name:'Confirm test'}).waitFor();
  await page.screenshot({path:dir+'/teacher-moderation-desktop.png',fullPage:true});
  await page.getByText('Test settings',{exact:true}).click();
  await page.getByLabel('Edit title').fill('Parity spelling edited');
  await page.getByRole('button',{name:'Save draft changes'}).click();
  await page.getByRole('heading',{name:'Parity spelling edited'}).waitFor();
  await page.getByText('Test settings',{exact:true}).click();
  await page.getByRole('button',{name:'Set evidence phase'}).click();
  await page.getByText('Evidence phase saved.',{exact:true}).waitFor();
  const teacherWord=(await page.locator('.assessment-question strong').first().textContent()).replace(/^\d+\. /,'');
  await page.getByRole('button',{name:'Confirm test'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Confirm test',exact:true}).click();
  await page.getByRole('button',{name:'Start assessment'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Start assessment',exact:true}).click();
  await page.getByRole('button',{name:'Close assessment'}).waitFor();
  await page.getByRole('button',{name:'Student experience'}).click();
  assert.equal(await page.getByLabel('Synthetic learner',{exact:true}).locator('option').count(),3);
  await page.getByRole('button',{name:/Parity spelling edited/}).click();
  await page.getByRole('button',{name:'Start assessment'}).click();
  await page.getByLabel('Word 1').fill(teacherWord);
  await page.screenshot({path:dir+'/student-desktop.png',fullPage:true});
  await page.setViewportSize({width:768,height:1024});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:dir+'/student-tablet.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:dir+'/student-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Submit assessment'}).click();
  await page.getByRole('button',{name:'Confirm submission'}).click();
  await page.getByRole('heading',{name:'Responses received'}).waitFor();
  await page.getByRole('button',{name:'Teacher workspace'}).click();
  const actionsMenu=page.locator('.assessment-actions').first();await actionsMenu.locator('summary').click();assert.equal(await actionsMenu.getAttribute('open'),'');await page.getByRole('heading',{name:'Teacher workspace',exact:true}).click();assert.equal(await actionsMenu.getAttribute('open'),null);
  await page.getByRole('button',{name:'Monitor participation',exact:true}).click();
  await page.getByText('3 eligible',{exact:true}).waitFor();
  await page.locator('.assessment-participation-count[data-state=submitted] strong').filter({hasText:/^1$/}).waitFor();
  assert.equal(await page.locator('.assessment-report-overview,.assessment-moderation-summary').count(),0);
  await page.screenshot({path:dir+'/teacher-monitoring-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Close assessment'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Close assessment',exact:true}).click();
  await page.getByRole('button',{name:'Release results'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Release results',exact:true}).click();
  await page.getByRole('button',{name:'Reuse as new draft'}).waitFor();
  const exportResults=page.waitForEvent('download');await page.getByRole('button',{name:'Export class results CSV'}).click();assert.equal((await exportResults).suggestedFilename(),'supervised-assessment-class-results.csv');
  await page.getByRole('button',{name:'Authorise make-up'}).first().click();
  await page.getByRole('heading',{name:'Parity spelling edited — make-up'}).waitFor();
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.locator('.assessment-history-card').filter({hasText:'Parity spelling edited'}).filter({hasNotText:'make-up'}).getByRole('button',{name:'View results',exact:true}).click();
  await page.getByRole('button',{name:'Reuse as new draft'}).click();
  await page.getByRole('heading',{name:'Parity spelling edited — copy'}).waitFor();
  await page.getByLabel('Edit question 1',{exact:true}).click();
  await page.getByRole('button',{name:'Save item'}).first().click();
  await page.getByRole('button',{name:'Confirm test'}).waitFor();
  await page.getByRole('button',{name:'Save as template'}).click();
  await page.getByRole('heading',{name:'Assessment templates'}).waitFor();
  await page.getByRole('button',{name:'Edit template'}).click();
  await page.getByText('Test settings',{exact:true}).click();
  await page.getByRole('button',{name:'Save draft changes'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Confirm test'}).count(),0);
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.getByRole('button',{name:'Student experience'}).click();
  await page.getByRole('button',{name:/Parity spelling edited · Submitted/}).click();
  await page.getByText('1 / 1 · Submitted',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Teacher workspace'}).click();
  await page.getByRole('button',{name:'Results',exact:true}).click();
  await page.getByRole('button',{name:'Educational impact'}).click();
  await page.getByRole('heading',{name:'Educational Impact',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Learning progress',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Delayed vocabulary recall',exact:true}).waitFor();
  await page.getByText('SYNTHETIC EVIDENCE · Not a school impact claim.',{exact:true}).waitFor();
  await page.screenshot({path:dir+'/impact-mobile.png',fullPage:true});
  await page.setViewportSize({width:1360,height:900});
  await page.screenshot({path:dir+'/impact-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Explore populated example dashboard'}).click();
  await page.getByRole('heading',{name:'Example baseline → Example delayed retention',exact:true}).waitFor();
  assert.deepEqual(await page.locator('.impact-plot-row strong').allTextContents(),['50.0%','60.0%','50.0%','55.0%']);
  assert.deepEqual(await page.locator('.impact-plot-change strong').allTextContents(),['+10.0 pp','+5.0 pp']);
  assert.deepEqual(await page.locator('.impact-cohort > strong').allTextContents(),['4 / 4','4 / 4']);
  assert.equal(await page.locator('.impact-delayed-metric strong').textContent(),'55.0%');
  await page.screenshot({path:dir+'/impact-example-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Show sandbox assessment results'}).click();
  await page.getByRole('button',{name:'Explore populated example dashboard'}).waitFor();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export aggregate CSV'}).click();
  assert.equal((await download).suggestedFilename(),'supervised-assessment-impact.csv');
  await page.evaluate(()=>{window.print=()=>{document.body.dataset.printRequested='true';};});
  await page.getByRole('button',{name:'Print report'}).click();assert.equal(await page.locator('body').getAttribute('data-print-requested'),'true');
  await page.emulateMedia({media:'print'});assert.equal(await page.locator('.assessment-private-report').first().isVisible(),false);await page.emulateMedia({media:'screen'});
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.getByLabel('Class',{exact:true}).selectOption({label:'Synthetic G9 ESL A'});
  await page.getByRole('button',{name:'New test'}).click();
  await page.getByLabel('Test name',{exact:true}).fill('Parity mixed');
  await page.getByLabel('Time limit (minutes)',{exact:true}).fill('8');
  await page.getByText('Advanced options',{exact:true}).click();
  await page.getByLabel('Scheduled availability (optional, local time)').fill('2099-12-31T12:00');

  await page.locator('.assessment-unit-picker>summary').click();
  await page.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  
  await page.getByLabel('Use cumulative weighting').check();
  assert.equal(await page.getByLabel('Previously taught (%)',{exact:true}).isDisabled(),true);
  assert.equal(await page.getByLabel('Older vocabulary (%)',{exact:true}).isDisabled(),true);
  await page.getByLabel('Recently taught (%)',{exact:true}).fill('90');

  await page.getByRole('button',{name:'Review test'}).click();
  await page.getByRole('alert').filter({hasText:'Percentages total 90%. Add 10 percentage points to reach 100%.'}).waitFor();
  await page.getByLabel('Recently taught (%)',{exact:true}).fill('100');
  assert.equal(await page.locator('.assessment-validation').textContent(),'');


  assert.equal(await page.getByRole('button',{name:'Remove vocabulary unit 4'}).isVisible(),true);

  await page.getByText('Custom question distribution',{exact:true}).click();
  await page.getByLabel('Spelling questions').fill('1');
  await page.getByLabel('Meaning questions').fill('1');
  await page.getByLabel('Context questions').fill('1');
  await page.screenshot({path:dir+'/builder-questions-desktop.png',fullPage:true});

  await page.getByRole('button',{name:'Review test'}).click();
  await page.getByRole('heading',{name:'Parity mixed'}).waitFor();
  assert.equal(await page.locator('.assessment-moderation-item').count(),3);
  for(let ordinal=1;ordinal<=3;ordinal++){const editor=page.getByLabel('Edit question '+ordinal,{exact:true});await editor.click();await page.locator('.assessment-moderation-item').nth(ordinal-1).getByRole('button',{name:'Save item'}).waitFor();await editor.click();}
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:dir+'/teacher-mixed-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Confirm test'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Confirm test',exact:true}).click();
  await page.getByRole('button',{name:'Start assessment'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Start assessment',exact:true}).click();
  await page.getByText('Assessment unavailable. Check permissions, connection and content selection, then retry.',{exact:true}).waitFor();
  assert.equal(sql(`select count(*) from assessment_candidate.sessions where teacher_id='${administrator.id}' and sandbox_owner is null`),'0');
  await page.getByRole('button',{name:'All assessments'}).click();
  const fixedTargets=JSON.parse(sql(`select jsonb_agg(i.occurrence_key order by i.ordinal) from assessment_candidate.items i join assessment_candidate.sessions s on s.id=i.session_id where s.sandbox_owner='${administrator.id}' and s.title='Parity mixed'`));
  assert.equal(fixedTargets.length,3);
  await page.getByRole('button',{name:'New test'}).click();
  await page.locator('.assessment-type-options').getByRole('button',{name:'Mixed',exact:true}).click();
  await page.getByText('Advanced options',{exact:true}).click();
  await page.getByLabel('Test name',{exact:true}).fill('Manual mixed verified');

  await page.locator('.assessment-unit-picker>summary').click();
  await page.getByRole('button',{name:/Unit 4 · transport/i}).click();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Manual selection'}).click();
  for(const target of fixedTargets)await page.locator('.assessment-targets input[value='+JSON.stringify(target)+']').check();

  await page.getByText('Custom question distribution',{exact:true}).click();
  for(const label of ['Spelling questions','Meaning questions','Context questions'])await page.getByLabel(label,{exact:true}).fill('1');

  await page.screenshot({path:dir+'/manual-mixed-review-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Review test'}).click();
  await page.getByRole('heading',{name:'Manual mixed verified'}).waitFor();
  assert.equal(await page.locator('.assessment-moderation-item').count(),3);
  const manualKeys=JSON.parse(sql(`select jsonb_agg(i.occurrence_key) from assessment_candidate.items i join assessment_candidate.sessions s on s.id=i.session_id where s.sandbox_owner='${administrator.id}' and s.title='Manual mixed verified'`));
  assert.deepEqual(manualKeys.sort(),fixedTargets.sort());
  await page.getByRole('button',{name:'All assessments'}).click();
  const scheduled=page.locator('.assessment-list-row').filter({hasText:'Parity mixed'});
  await scheduled.getByLabel(/More actions/).click();
  await page.screenshot({path:dir+'/scheduled-actions-mobile.png',fullPage:true});
  await scheduled.getByRole('button',{name:'Manage scheduling'}).click();
  await page.screenshot({path:dir+'/schedule-dialog-mobile.png',fullPage:true});
  await page.getByRole('dialog').getByLabel('Scheduled availability').fill('');
  await page.getByRole('dialog').getByRole('button',{name:'Save schedule'}).click();
  await scheduled.getByText('Teacher controlled',{exact:false}).waitFor();
  await scheduled.getByLabel(/More actions/).click();
  await scheduled.getByRole('button',{name:'Cancel assessment'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel assessment'}).click();
  try{await scheduled.getByText('Cancelled',{exact:true}).waitFor();}catch(error){console.log('Cancellation diagnostic:',sql(`select jsonb_build_object('state',state,'archived',archived_at is not null,'scheduled',scheduled_at is not null) from assessment_candidate.sessions where sandbox_owner='${administrator.id}' and title='Parity mixed'`),await page.locator('.assessment-centre [role=status]').first().textContent());throw error;}
  await page.screenshot({path:dir+'/cancelled-assessment-mobile.png',fullPage:true});
  assert.equal(await page.getByRole('button',{name:'Archive',exact:true}).getAttribute('aria-pressed'),'true');

  assert.equal(sql(`select count(*) from assessment_candidate.sessions where sandbox_owner='${administrator.id}' and title='Parity mixed' and state='ready' and archived_at is not null`),'1');
  await page.getByLabel('Class',{exact:true}).selectOption({label:'Synthetic G10 ESL B'});
  const released=page.locator('.assessment-list-row').filter({hasText:'Parity spelling edited'}).filter({hasNotText:'copy'}).filter({hasNotText:'make-up'});
  await released.getByLabel(/More actions/).click();
  await released.getByRole('button',{name:'Archive assessment'}).click();
  await page.screenshot({path:dir+'/archive-confirmation-mobile.png',fullPage:true});
  await page.getByRole('dialog').getByRole('button',{name:'Archive assessment'}).click();
  await page.locator('.assessment-report-state').filter({hasText:/^Archived$/}).waitFor();
  await page.screenshot({path:dir+'/archived-results-mobile.png',fullPage:true});
  await page.getByText('1 / 1',{exact:true}).waitFor();
  await page.getByRole('button',{name:'All assessments'}).click();
  await page.getByRole('button',{name:'Archive',exact:true}).click();
  await released.getByRole('button',{name:'View results'}).click();
  await page.getByText('1 / 1',{exact:true}).waitFor();
  await page.getByRole('button',{name:'All assessments'}).click();
  const copy=page.locator('.assessment-list-row').filter({hasText:'Parity spelling edited — copy'});
  await copy.getByLabel(/More actions/).click();
  await copy.getByRole('button',{name:'Delete draft'}).click();
  await page.screenshot({path:dir+'/delete-draft-confirmation-mobile.png',fullPage:true});
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await copy.getByLabel(/More actions/).click();
  await copy.getByRole('button',{name:'Delete draft'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Delete draft'}).click();
  await copy.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Back to Teacher Hub'}).click();
  await page.getByRole('button',{name:'Assessment Centre',exact:true}).waitFor();
  await page.goto('http://localhost:4180/admin-sandbox.html');
  await page.getByRole('button',{name:'Preview student assessments'}).click();
  await page.getByLabel('Synthetic class',{exact:true}).selectOption({label:'Synthetic G10 ESL B'});
  await page.getByRole('heading',{name:'My assessments'}).waitFor();
  for(const role of ['teacher','student']){
   await page.goto('http://localhost:4180/login-test');
   await page.evaluate(async ({role,engine})=>{const {getSupabaseClient}=await import('/src/supabase.js');const c=await getSupabaseClient();const {error}=await c.auth.signInWithPassword({email:'assessment-parity-'+role+'-'+engine+'@synthetic.invalid',password:'Synthetic-assessment-5!'});if(error)throw Error(error.message);},{role,engine});
   await page.goto('http://localhost:4180/index.html');
   if(role==='teacher'){
    await page.getByRole('button',{name:'Assessment Centre',exact:true}).click();
    await page.getByRole('heading',{name:'Live student assessments are disabled'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Open assessment sandbox'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Open classroom assessments'}).count(),0);
    await page.screenshot({path:dir+'/teacher-activation-disabled.png',fullPage:true});
   }else{
    await page.locator('[data-action="homework-centre"]').waitFor();
    assert.equal(await page.locator('[data-action="staff-assessment-centre"]').count(),0);
    await page.locator('[data-action="assessment-centre"]').click();
    await page.getByRole('heading',{name:'My assessments',exact:true}).waitFor();
    await page.getByText('Assessments unavailable. You can return to the Hub and continue learning.',{exact:true}).waitFor();
    assert.equal(await page.locator('.assessment-centre button').count(),1);
    assert.equal(await page.getByRole('button',{name:'Back to Hub',exact:true}).count(),1);
   }
   await page.goto('http://localhost:4180/admin-sandbox.html');
   await page.getByText('Administrator sandbox unavailable.',{exact:false}).waitFor();
  }
 }finally{await browser.close();}
});

test('synthetic supervised writing: real database scope, immutable first response, teacher marks and matched evidence',{timeout:120000},async()=>{
 const owner=await profile('writing-owner','admin'), outsider=await profile('writing-other','admin'), student=await profile('writing-real-role','student');
 const classes=(await post(owner,{action:'sandbox-classes'})).body, klass=classes[0], [learner,unverified]=klass.learners;
 const request=(operation,extra={},actor=owner)=>post(actor,{action:'writing-sandbox',operation,classId:klass.id,...extra});
 assert.equal((await request('list',{},outsider)).status,403);
 assert.equal((await request('list',{},student)).status,403);
 assert.ok((await owner.client.rpc('assessment_candidate_writing_sandbox',{p_actor:owner.id,p_class:klass.id,p_operation:'list'})).error);
 const payload={title:'Synthetic writing comparison',app:'email_writing',baseline:'Write to a friend about a fictional museum visit.',followup:'Write to a friend about a fictional park visit.',duration:120,note:'Equal difficulty, genre, time and supervision.',moderated:true};
 assert.notEqual((await request('create',{payload:{...payload,followup:payload.baseline}})).status,200);
 const created=await request('create',{payload});assert.equal(created.status,200);const cycleId=created.body.id;
 const phase=(operation,phase,extra={})=>request(operation,{cycleId,phase,...extra});
 assert.equal((await phase('open','followup')).status,409);
 assert.equal((await phase('begin','baseline',{learnerId:learner.id})).status,409);
 const list=await request('list');assert.equal(JSON.stringify(list.body).includes(payload.baseline),false);
 for(const p of ['baseline','followup']){
  assert.equal((await phase('open',p)).status,200);
  assert.equal((await phase('review',p)).status,409);
  assert.equal((await phase('begin',p,{learnerId:classes[1].learners[0].id})).status,403);
  for(const l of [learner,unverified]){
   const picked=await phase('begin',p,{learnerId:l.id});assert.equal(picked.status,200);assert.equal(picked.body.task,payload[p]);
   const submission={learnerId:l.id,payload:{requestId:crypto.randomUUID(),response:'Fictional '+p+' first response.  '}};
   assert.equal((await phase('submit',p,submission)).status,200);
   assert.equal((await phase('submit',p,submission)).status,200);
   assert.equal((await phase('submit',p,{...submission,payload:{...submission.payload,response:'Changed'}})).status,409);
  }
  assert.equal((await phase('close',p)).status,200);
  assert.equal((await phase('release',p)).status,409);
  const review=await phase('review',p);assert.equal(review.status,200);assert.equal(review.body.find(l=>l.learnerId===learner.id).response,'Fictional '+p+' first response.  ');
  assert.equal((await phase('mark',p,{learnerId:learner.id,payload:{content:7,language:9,supervised:true}})).status,409);
  for(const l of [learner,unverified]){
   const marks={learnerId:l.id,payload:{content:p==='baseline'?0:4,language:p==='baseline'?2:6,supervised:l.id===learner.id}};
   assert.equal((await phase('mark',p,marks)).status,200);
   assert.equal((await phase('mark',p,marks)).status,409);
  }
  assert.equal((await phase('release',p)).status,200);
 }
 const evidence=await request('impact',{cycleId});assert.equal(evidence.status,200);assert.equal(JSON.stringify(evidence.body).includes('Fictional'),false);
 const {summarizeSandboxWritingImpact}=await import('../../src/assessment/impact-evidence.js');const report=summarizeSandboxWritingImpact(evidence.body);
 assert.equal(report.matched,1);assert.equal(report.eligible,klass.learners.length);assert.equal(report.missing,klass.learners.length-1);
 assert.deepEqual(report.criteria.map(r=>r.change),[4,4,8]);
 const learnerList=await request('learner-list',{learnerId:learner.id});assert.equal(learnerList.status,200);assert.equal(learnerList.body.length,2);
 const {chromium}=await import('playwright'),{readFile}=await import('node:fs/promises');
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({acceptDownloads:true});
  await page.exposeFunction('writingRPC',async body=>{const result=await post(owner,body);if(result.status!==200)throw Error('HTTP '+result.status);return result.body;});
  await page.route('http://localhost:4180/**',async route=>{
   const p=new URL(route.request().url()).pathname;
   if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><main id="teacher"></main><main id="student"></main>'});
   if(!['/src/assessment/writing-sandbox.js','/src/assessment/impact-evidence.js','/src/writing/first-draft-evidence.js'].includes(p))return route.abort();
   return route.fulfill({contentType:'text/javascript',body:await readFile('.'+p,'utf8')});
  });
  await page.goto('http://localhost:4180/');
  await page.evaluate(async ({classId,learnerId})=>{const m=await import('/src/assessment/writing-sandbox.js');m.mountSandboxWritingTeacher(document.querySelector('#teacher'),{invoke:window.writingRPC,classId});m.mountSandboxWritingStudent(document.querySelector('#student'),{invoke:window.writingRPC,classId,learnerId});},{classId:klass.id,learnerId:learner.id});
  await page.getByRole('button',{name:'Writing attainment',exact:true}).click();
  const writingDetail=page.locator('#teacher [data-writing-detail]');
  await writingDetail.getByRole('heading',{name:'Writing attainment · matched evidence',exact:true}).waitFor();
  assert.deepEqual(await writingDetail.locator('.writing-coverage strong').allTextContents(),['3','1','2']);
  assert.deepEqual(await writingDetail.locator('.writing-coverage small').allTextContents(),['Eligible','Matched','Missing or unverified']);
  const contentCriterion=writingDetail.locator('.writing-criterion').filter({hasText:'Content /6'});
  assert.deepEqual(await contentCriterion.locator('.impact-pair-row strong').allTextContents(),['0.00','4.00']);
  assert.equal(await contentCriterion.locator('[data-change="improved"]').textContent(),'+4.00 marks');
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export aggregate CSV',exact:true}).click();const csv=await readFile(await (await download).path(),'utf8');assert.match(csv,/SYNTHETIC EVIDENCE ONLY/);assert.doesNotMatch(csv,/Fictional|Learner A|Learner B|Learner C/);
  await page.locator('#student').getByText('Content 4/6 · Language 6/9',{exact:true}).waitFor();
 }finally{await browser.close();}
});

test('genuine moderated vocabulary: real Auth and PostgREST, class scope, teacher browser registration, independent delayed evidence',{timeout:120000},async()=>{
 const {chromium}=await import('playwright');
 const {readFile}=await import('node:fs/promises');
 const teacher=await profile('moderated-teacher','teacher'),learner=await profile('moderated-learner','student'),absent=await profile('moderated-absent','student'),outsider=await profile('moderated-outsider','teacher');
 const klass=await checked(admin.from('classes').insert({class_name:'Synthetic Moderated Vocabulary class'}).select('id').single());
 await checked(admin.from('teacher_classes').insert({teacher_id:teacher.id,class_id:klass.id}));
 await checked(admin.from('student_class_memberships').insert([{student_id:learner.id,class_id:klass.id},{student_id:absent.id,class_id:klass.id}]));
 assert.deepEqual((await post(teacher,{action:'approved-classes'})).body,[]);
 const ids=[];
 for(const title of ['Baseline','Follow-up','Delayed']){
  ids.push(await checked(admin.rpc('assessment_candidate_create',{p_actor:teacher.id,p_class:klass.id,p_title:title,p_duration:300,p_items:[{type:'meaning',accepted:['answer'],prompt:title+' fictional cue',occurrenceKey:'fictional-1',catalogueVersion:'fixture'}]})));
 }
 const [baselineId,followupId,delayedId]=ids;
 const payload={action:'create-cycle',classId:klass.id,baselineId,followupId,delayedId,practicePlan:'Practice plan',moderationNote:'Comparable independent forms',minDays:7,maxDays:14};
 assert.equal((await post(teacher,payload)).status,403);
 sql(`insert into assessment_candidate.approved_classes(class_id,approved_at,approved_by) values('${klass.id}',clock_timestamp(),'${teacher.id}')`);
 assert.equal((await post(teacher,{action:'approved-classes'})).body[0].id,klass.id);
 assert.deepEqual((await post(outsider,{action:'approved-classes'})).body,[]);
 assert.equal((await post(outsider,payload)).status,403);
 assert.equal((await post(learner,payload)).status,403);
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const staff=await browser.newPage({viewport:{width:1280,height:900}});
  await staff.exposeFunction('authenticatedAssessment',async body=>{const r=await post(teacher,body);if(r.status!==200)throw Error('Assessment unavailable '+r.status);return r.body;});
  await staff.route('http://localhost:4179/**',async route=>{
   const p=new URL(route.request().url()).pathname;
   if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><main id="app"></main></body></html>'});
    if(!/^\/src\/assessment\/[a-z-]+\.(js|css)$/.test(p)&&p!=='/content/vocabulary/unit-registry.js'&&p!=='/src/writing/first-draft-evidence.js')return route.abort();
   return route.fulfill({contentType:p.endsWith('.css')?'text/css':'text/javascript',body:await readFile('.'+p,'utf8')});
  });
  await staff.goto('http://localhost:4179/');
  await staff.evaluate(async()=>{const {mountAssessmentTeacher}=await import('/src/assessment/teacher-view.js');const classes=await window.authenticatedAssessment({action:'approved-classes'});mountAssessmentTeacher(document.querySelector('#app'),{invoke:window.authenticatedAssessment,classes,sandbox:false});});
  await staff.getByRole('button',{name:'Results',exact:true}).click();
  await staff.getByRole('button',{name:'Educational impact',exact:true}).click();
  await staff.getByRole('button',{name:'Moderated assessment cycles'}).click();
  assert.equal(await staff.getByRole('button',{name:'Writing',exact:true}).count(),0);
  await staff.getByRole('button',{name:'New vocabulary cycle'}).click();
  await staff.getByLabel('Baseline draft',{exact:true}).selectOption(baselineId);
  await staff.getByLabel('Follow-up draft',{exact:true}).selectOption(followupId);
  await staff.getByLabel('Delayed draft',{exact:true}).selectOption(delayedId);
  await staff.getByLabel('Targeted practice plan').fill('Practice plan');
  await staff.getByLabel('Moderation note (coverage, difficulty and supervision checked)',{exact:true}).fill('Comparable independent forms');
  await staff.getByRole('button',{name:'Register cycle'}).click();
  await staff.getByRole('button',{name:'Baseline',exact:true}).waitFor();
  const cycles=(await post(teacher,{action:'cycles',classId:klass.id})).body;
  assert.equal(cycles.length,1);
  const cycleId=cycles[0].id;
  assert.equal((await post(outsider,{action:'cycle-report',classId:klass.id,cycleId})).status,403);
  assert.equal((await post(learner,{action:'cycle-report',classId:klass.id,cycleId})).status,403);
  for(const sessionId of ids){
   for(const transition of ['ready','live'])assert.equal((await post(teacher,{action:'manage',sessionId,transition})).status,200);
   const started=await post(learner,{action:'start',sessionId});assert.equal(started.status,200);assert.equal(JSON.stringify(started.body).includes('"answer"'),false);
   assert.equal((await post(learner,{action:'save',sessionId,itemId:started.body.questions[0].id,answer:sessionId===baselineId?'incorrect':'answer',revision:1})).status,200);
   const submit={action:'submit',sessionId,requestId:crypto.randomUUID()};
   const first=await post(learner,submit),retry=await post(learner,submit);assert.equal(first.status,200);assert.deepEqual(first.body,retry.body);
   for(const transition of ['closed','released'])assert.equal((await post(teacher,{action:'manage',sessionId,transition})).status,200);
  }
  // Only disposable runner-local fixtures use artificial timestamps for the delay.
  sql(`update assessment_candidate.evidence_cycles set moderated_at=now()-interval '20 days' where id='${cycleId}'`);
  sql(`update assessment_candidate.sessions set opened_at=now()-interval '19 days',closed_at=now()-interval '19 days'+interval '5 minutes' where id='${baselineId}'`);
  sql(`update assessment_candidate.sessions set opened_at=now()-interval '10 days',closed_at=now()-interval '10 days'+interval '5 minutes' where id='${followupId}'`);
  const impact=await post(teacher,{action:'impact',classId:klass.id});assert.equal(impact.status,200);
  assert.ok(impact.body.comparisons.some(x=>x.baselineId===baselineId&&x.followupId===followupId&&x.moderatedComparable===true&&x.distribution.improved===1));
  assert.ok(impact.body.comparisons.some(x=>x.baselineId===followupId&&x.followupId===delayedId&&x.moderatedComparable===true));
  await staff.getByRole('button',{name:'Baseline',exact:true}).click();
  await staff.getByText('Matched descriptive comparison').waitFor();
  assert.equal(await staff.getByText('SYNTHETIC EVIDENCE',{exact:false}).count(),0);
 }finally{await browser.close();}
});
