import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHmac,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Client} from 'pg';
import {chromium} from 'playwright';
import {build} from 'esbuild';

const dbUrl = new URL(process.env.WRITING_PILOT_TEST_DATABASE_URL);
assert.equal(dbUrl.hostname,'127.0.0.1');
assert.equal(dbUrl.pathname,'/writing_structure_pilot_test');
const restPort=56542;
const sitePort=8768;
const restOrigin='http://127.0.0.1:'+restPort;
const siteOrigin='http://127.0.0.1:'+sitePort;
const secret=randomBytes(40).toString('hex');
const [student, other, unenrolled, teacher, otherTeacher, inactive, pending, classId] = Array.from({length:8},(_,n)=>
  '00000000-0000-4000-8000-'+String(n+1).padStart(12,'0'));
const database=new Client({connectionString:dbUrl.href});
let rest,site,browser;

const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
function token(user) {
  const body=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:'authenticated',sub:user,exp:Math.floor(Date.now()/1000)+900});
  return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');
}
async function request(path,{user,payload}={}) {
  const response=await fetch(restOrigin+'/'+path,{
    method:payload?'POST':'GET',
    headers:{'Content-Type':'application/json','Connection':'close',...(user?{Authorization:'Bearer '+token(user)}:{})},
    body:payload?JSON.stringify(payload):undefined
  });
  return {status:response.status,data:await response.json()};
}
async function waitFor(url) {
  for(let n=0;n<60;n++){
    try { if ((await fetch(url)).ok) return; } catch { /* service still starting */ }
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw Error('Test service did not become ready '+url);
}

try {
  await database.connect();
  assert.equal((await database.query("select count(*)::int n from information_schema.tables where table_schema='public'")).rows[0].n,0);
  for(const file of [
    'supabase/tests/writing_persistence_baseline.sql',
    'supabase/migrations/20261013101928_self_study_foundation.sql',
    'supabase/migrations/20261124130000_student_writing_submissions.sql',
    'supabase/migrations/20261126090000_writing_academy_persistence.sql',
    'supabase/migrations/20261126150000_writing_structure_progress_pilot.sql',
    'supabase/migrations/20261230082310_writing_formative_feedback.sql',
    'supabase/migrations/20261230120000_writing_formative_annotations.sql',
    'supabase/migrations/20261230143000_pending_writing_for_staff.sql'
  ]) await database.query(await readFile(file,'utf8'));
  await database.query(`
    create role authenticator login noinherit;
    grant anon,authenticated to authenticator;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    insert into public.apps(app_key,display_name,launch_url) values ('review_writing','Review Writing','review-writing.html');
    insert into auth.users(id) values ${[student,other,unenrolled,teacher,otherTeacher,inactive,pending].map(id=>"('"+id+"')").join(',')};
    insert into public.profiles(id,role,active,must_change_password,display_name,school_email) values
      ('${student}','student',true,false,'Pilot Student','student@example.invalid'),
      ('${other}','student',true,false,'Other Student','other@example.invalid'),
      ('${unenrolled}','student',true,false,'Unenrolled','unenrolled@example.invalid'),
      ('${teacher}','teacher',true,false,'Class Teacher','teacher@example.invalid'),
      ('${otherTeacher}','teacher',true,false,'Other Teacher','other-teacher@example.invalid'),
      ('${inactive}','student',false,false,'Inactive','inactive@example.invalid'),
      ('${pending}','student',true,true,'Pending Setup','pending@example.invalid');
    insert into public.classes(id,class_name) values ('${classId}','Pilot Class');
    insert into public.teacher_classes(teacher_id,class_id) values ('${teacher}','${classId}');
    insert into public.student_class_memberships(student_id,class_id) values ('${student}','${classId}');
    insert into private.writing_structure_progress_pilot values ('${student}'),('${other}'),('${inactive}'),('${pending}');
  `);
  const restUrl=new URL(dbUrl);
  restUrl.username='authenticator';
  rest=spawn(process.env.WRITING_PILOT_POSTGREST_BIN,{
    env:{...process.env,PGRST_DB_URI:restUrl.href,PGRST_DB_ANON_ROLE:'anon',PGRST_DB_CHANNEL_ENABLED:'false',
      PGRST_JWT_SECRET:secret,PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:String(restPort)}
  });
  rest.stderr.pipe(process.stderr);
  site=spawn('python3',['-m','http.server',String(sitePort),'--bind','127.0.0.1']);
  await Promise.all([waitFor(restOrigin),waitFor(siteOrigin)]);
  const rpc='rpc/save_writing_structure_pilot_stage';
  const payload={p_stage:'apply',p_expected_revision:0};
  assert.equal((await request(rpc,{payload})).status,401);
  for (const user of [unenrolled,inactive,pending,teacher,otherTeacher]) {
    assert.equal((await request(rpc,{user,payload})).status,403);
  }

  const bundle=(await build({stdin:{resolveDir:process.cwd(),contents:"export {createClient} from '@supabase/supabase-js'"},
    write:false,bundle:true,format:'esm',platform:'browser'})).outputFiles[0].text;
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  async function device(user,path='/review-structure-pilot.html') {
    const context=await browser.newContext();
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>console.error(error));
    await page.route('**/test-supabase-client.js',route=>route.fulfill({contentType:'application/javascript',body:bundle}));
    await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'application/javascript',body:`
      import {createClient} from '/test-supabase-client.js';
      export async function getSupabaseClient(){
        const client=createClient(location.origin,'local-test-key',{
          accessToken:async()=>${JSON.stringify(token(user))}
        });
        client.auth={
          getUser:async()=>({data:{user:{id:${JSON.stringify(user)}}}}),
          onAuthStateChange(){}
        };
        return client;
      }
    `}));
    // Same-origin proxy serves only the local PostgREST API. Auth identity is synthetic.
    await page.route('**/rest/v1/**',async route=>{
      const original=route.request();
      const headers=await original.allHeaders();
      const upstream=await fetch(original.url().replace(siteOrigin+'/rest/v1',restOrigin),{
        method:original.method(),
        headers:{connection:'close',...Object.fromEntries(['accept','authorization','content-type','content-profile','accept-profile','prefer','range','range-unit'].filter(key=>headers[key]).map(key=>[key,headers[key]]))},
        body:original.postData()??undefined
      });
      const body=await upstream.text();

      await route.fulfill({status:upstream.status,headers:Object.fromEntries(upstream.headers),body});
    });
    await page.goto(siteOrigin+path);
    if(path==='/review-structure-pilot.html'){
      await page.locator('#writingAcademy[aria-busy=false]').waitFor();
      if(user!==unenrolled) assert.equal(await page.getByRole('alert').count(),0,await page.locator('#writingAcademy').innerText());
    }
    return {context,page};
  }
  const first=await device(student);
  assert.equal(await first.page.locator('.wa-discovery textarea').count(),1);
  assert.equal(await first.page.locator('.wa-recognition-feedback').count(),0);
  await first.page.locator('.wa-stage-tab[data-stage=apply]').click();
  await first.page.getByText('Your place is saved.',{exact:true}).waitFor();
  const second=await device(student);
  assert.equal(await second.page.locator('.wa-stage-tab[aria-current=step]').getAttribute('data-stage'),'apply');
  assert.equal(await second.page.locator('.wa-apply-desk textarea').inputValue(),'');
  const isolated=await device(other);
  assert.equal(await isolated.page.locator('.wa-stage-tab[aria-current=step]').getAttribute('data-stage'),'discover');
  const locked=await device(unenrolled);
  await locked.page.getByText('This account is not enrolled in the Structure pilot.',{exact:false}).waitFor();
  assert.equal(await locked.page.locator('.wa-stage-tab').count(),0);

  const progress='writing_pathway_progress?student_id=eq.'+student;
  assert.deepEqual((await request(progress,{user:other})).data,[]);
  assert.deepEqual((await request(progress,{user:otherTeacher})).data,[]);
  const teacherRows=(await request(progress,{user:teacher})).data;
  assert.equal(teacherRows.length,1);
  assert.equal(teacherRows[0].current_stage,'apply');
  assert.deepEqual(teacherRows[0].completed_stages,[]);
  assert.equal(teacherRows[0].completed_at,null);
  assert.equal((await request(rpc,{user:student,payload})).data[0].revision_number,1);
  await second.page.locator('.wa-stage-tab[data-stage=master]').click();
  await second.page.getByText('Your place is saved.',{exact:true}).waitFor();
  await first.page.locator('.wa-stage-tab[data-stage=explore]').click();
  await first.page.getByText('Your place changed in another window.',{exact:false}).waitFor();
  await first.page.reload();
  assert.equal(await first.page.locator('.wa-stage-tab[aria-current=step]').getAttribute('data-stage'),'master');
  console.log('Structure pilot passed with real PostgreSQL and PostgREST and isolated Chromium contexts with synthetic identities.');
  // Actual student submission, teacher workspace and student feedback via real PostgREST.
  const studentPath='/tests/fixtures/writing-p0-preview.html?mode=postgrest-formative&role=student';
  const teacherPath='/tests/fixtures/pending-writing-home.html?mode=postgrest';
  const queuePath='rpc/pending_writing_for_staff';
  const emptyTeacher=await device(teacher,teacherPath);
  await emptyTeacher.page.waitForFunction(()=>window.fixture&&document.querySelector('[data-pending-writing]').hidden);
  assert.deepEqual((await request(queuePath,{user:teacher,payload:{p_submission_id:null}})).data,[]);
  const writer=await device(student,studentPath);
  await writer.page.getByRole('button',{name:'Submit Writing',exact:true}).click();
  await writer.page.getByText('Submitted successfully. Your teacher can now see this version.',{exact:true}).waitFor();
  const original=(await database.query("select id,response from public.student_writing_submissions where student_id=$1 and app_key='email_writing'",[student])).rows;
  assert.equal(original.length,1);
  const marker=await device(teacher,teacherPath);
  const pendingPanel=marker.page.locator('[data-pending-writing]');
  await pendingPanel.getByRole('button',{name:'Mark writing'}).waitFor();
  assert.equal(await pendingPanel.locator('.hw-pending-row').count(),1);
  assert.equal(await pendingPanel.locator('[data-submission-id]').getAttribute('data-submission-id'),original[0].id);
  assert.equal(await marker.page.locator('[data-pending-writing-tile]').innerText(),'1 awaiting marking');
  const queueResult=await request(queuePath,{user:teacher,payload:{p_submission_id:original[0].id}});
  assert.equal(queueResult.status,200);assert.equal(queueResult.data[0].submission_id,original[0].id);assert.ok(!Object.hasOwn(queueResult.data[0],'response'));assert.equal(queueResult.data[0].draft_saved,false);
  for(const user of [otherTeacher,student,other,inactive,pending]){const denied=await request(queuePath,{user,payload:{p_submission_id:original[0].id}});assert.equal(denied.status,200);assert.deepEqual(denied.data,[]);}
  const anonymous=await request(queuePath,{payload:{p_submission_id:original[0].id}});assert.ok([401,403].includes(anonymous.status));
  await marker.page.locator('[data-merit-bell]').click();await marker.page.locator('[data-pending-writing-notifications]').getByRole('button',{name:'Mark writing'}).click();
  await marker.page.getByRole('button',{name:'Annotate selection or insertion point'}).waitFor();
  await marker.page.evaluate(()=>{const node=document.querySelector('.wa-annotation-text').firstChild,r=new Range();r.setStart(node,0);r.setEnd(node,2);getSelection().removeAllRanges();getSelection().addRange(r);document.querySelector('.wa-annotation-text').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));});
  await marker.page.getByRole('button',{name:'Red',exact:true}).click();
  await marker.page.getByRole('button',{name:'Cap — Capitalisation'}).click();
  await marker.page.getByRole('button',{name:'Dismiss annotation toolbar'}).click();
  await marker.page.getByText('Annotations saved. Private draft.').waitFor();
  await marker.page.locator('input[name=content][value="5"]').check();await marker.page.locator('input[name=language][value="7"]').check();
  await marker.page.locator('textarea[name=strengths]').fill('Clear purpose.');await marker.page.locator('textarea[name=priorities]').fill('Add detail.');await marker.page.locator('textarea[name=nextSteps]').fill('Give an example.');
  await marker.page.getByRole('button',{name:'Save draft'}).click();await marker.page.getByText('Draft saved. Not yet visible to the student.').waitFor();
  await writer.page.getByRole('button',{name:'My teacher feedback'}).click();await writer.page.getByText('No returned teacher feedback for this writing category.').waitFor();
  const otherWriter=await device(other,studentPath);
  await otherWriter.page.getByRole('button',{name:'My teacher feedback'}).click();await otherWriter.page.getByText('No returned teacher feedback for this writing category.').waitFor();
  const wrongTeacher=await request('writing_formative_feedback?select=submission_id,content,language,released',{user:otherTeacher});assert.equal(wrongTeacher.status,200);assert.deepEqual(wrongTeacher.data,[]);
  await marker.page.reload();await pendingPanel.getByText('Draft saved',{exact:true}).waitFor();await pendingPanel.getByRole('button',{name:'Mark writing'}).click();await marker.page.getByText('Draft',{exact:true}).waitFor();
  await marker.page.locator('.wa-code-label').filter({hasText:'Cap'}).waitFor();
  assert.equal(await marker.page.locator('[data-total]').innerText(),'12 / 15');assert.equal(await marker.page.locator('textarea[name=strengths]').inputValue(),'Clear purpose.');
  marker.page.once('dialog',d=>d.accept());await marker.page.getByRole('button',{name:'Return marked work'}).click();await marker.page.getByText('Marked work returned successfully.').waitFor();
  await marker.page.getByRole('button',{name:'Submissions'}).click();
  await marker.page.waitForFunction(()=>document.querySelector('[data-pending-writing]')?.hidden===true);
  assert.deepEqual((await request(queuePath,{user:teacher,payload:{p_submission_id:null}})).data,[]);
  assert.equal(await marker.page.locator('[data-pending-writing-tile]').isVisible(),false);
  console.log('PASS: real authenticated pending-writing queue, exact notification navigation, draft reload, release/return and scoped access.');
  await writer.page.getByRole('button',{name:'Hide teacher feedback'}).click();await writer.page.getByRole('button',{name:'My teacher feedback'}).click();await writer.page.getByText('Content 5/6 · Language 7/9 · Total 12/15').waitFor();
  await writer.page.locator('.wa-code-label').filter({hasText:'Cap'}).waitFor();
  assert.equal(await writer.page.locator('.wa-annotation-text').textContent(),original[0].response);
  await otherWriter.page.getByRole('button',{name:'Hide teacher feedback'}).click();await otherWriter.page.getByRole('button',{name:'My teacher feedback'}).click();await otherWriter.page.getByText('No returned teacher feedback for this writing category.').waitFor();
  const persisted=(await database.query('select submission_id,total,released,created_by,updated_by from public.writing_formative_feedback')).rows;assert.deepEqual(persisted,[{submission_id:original[0].id,total:12,released:true,created_by:teacher,updated_by:teacher}]);
  assert.equal((await database.query('select response from public.student_writing_submissions where id=$1',[original[0].id])).rows[0].response,original[0].response);
  console.log('PASS: full formative workflow in actual browser, Supabase client, PostgREST and isolated PostgreSQL with synthetic student/teacher accounts.');

} finally {
  await browser?.close();
  site?.kill();
  rest?.kill();
  await database.end();
}

