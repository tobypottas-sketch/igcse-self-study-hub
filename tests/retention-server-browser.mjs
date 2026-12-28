// Disposable PostgreSQL + actual HTTP handler/service/store/marker/client/view.
// Authentication is a synthetic test identity, NOT a live Supabase login.
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {reconcileChronology,retentionIntelligence,statuses} from '../src/reporting/retention-intelligence.js';
import {createRetentionHttpHandler} from '../supabase/functions/_shared/vocabulary-retention-http.js';
const student='00000000-0000-4000-8000-000000000099';
const admin='00000000-0000-4000-8000-000000000098';
const sql=q=>execFileSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const lit=v=>v===null?'null':typeof v==='boolean'||typeof v==='number'?String(v):"'"+String(v).replaceAll("'","''")+"'";
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
const rpcArgs={
 retention_pilot_eligible:['p_student'],
 retention_rate_allow:['p_student'],
 retention_seed_live:['p_student'],
 retention_due_candidates:['p_student'],
 retention_catalogue:['p_student','p_occurrence'],
 retention_issue:['p_student','p_occurrence','p_due','p_content_id','p_content_version','p_prompt','p_answer'],
 retention_assignment:['p_student','p_review'],
 retention_settle:['p_student','p_review','p_attempt','p_fingerprint','p_content_id','p_content_version','p_correct','p_independent','p_productive']
};
for(const [name,args] of Object.entries(rpcArgs))rpcArgs[name.replace(/^retention_/,'retention_sandbox_')]=args;
const adminClient={async rpc(name,args){
 try{
  if(!Object.hasOwn(rpcArgs,name))throw Error('Unexpected RPC');
  const raw=sql('set role service_role; select to_jsonb(public.'+name+'('+rpcArgs[name].map(k=>lit(args[k])).join(',')+'))');
  const value=raw.split('\n').at(-1);return {data:value&&value!=='SET'?JSON.parse(value):null,error:null};
 }catch{return {error:true};}
}};
let handler,sandboxHandler;
const root=process.cwd();
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/sandbox-report'){
   if(req.headers.authorization!=='Bearer sandbox-test-token'){res.writeHead(403).end();return;}
   const result=sql("select set_config('app.test_actor','"+admin+"',false); set role authenticated; select public.retention_sandbox_dashboard()");
   res.writeHead(200,{'content-type':'application/json'}).end(result.split('\n').at(-1));return;
  }
  if(url.pathname==='/api'||url.pathname==='/sandbox-api'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const result=await (url.pathname==='/api'?handler:sandboxHandler)(new Request('http://localhost/api',{method:req.method,headers:req.headers,body:Buffer.concat(chunks)}));
   res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));return;
  }
  const path=resolve(root,'.'+url.pathname);
  if(!path.startsWith(root+'/')){res.writeHead(403).end();return;}
  res.writeHead(200,{'content-type':types[extname(path)]??'application/octet-stream'});res.end(await readFile(path));
 }catch{res.writeHead(500).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
handler=createRetentionHttpHandler({enabled:true,allowedOrigin:origin,adminClient,authClient:{auth:{getUser:async token=>token==='isolated-test-token'?{data:{user:{id:student}}}:{error:true}}}});
sandboxHandler=createRetentionHttpHandler({enabled:true,sandbox:true,allowedOrigin:origin,adminClient,authClient:{auth:{getUser:async token=>token==='sandbox-test-token'?{data:{user:{id:admin}}}:token==='isolated-test-token'?{data:{user:{id:student}}}:{error:true}}}});
const reset=()=>{
 sql(`delete from public.profiles where id='${student}';
 insert into public.profiles values('${student}','student',true);
 delete from public.student_class_memberships where student_id='${student}';
 insert into public.student_class_memberships values('${student}','00000000-0000-4000-8000-000000000003',null);
 insert into private.vocabulary_retention_pilot values('${student}',true);
 insert into public.vocabulary_items values('browser-v','reliable','[{"senseId":"s","meaning":"Able to be trusted to work consistently."}]','live') on conflict do nothing;
 insert into public.vocabulary_unit_occurrences values('browser-o','browser-v','s',true,'live') on conflict do nothing;
 insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source)
 values('${student}','browser-o',clock_timestamp()-interval '1 day',clock_timestamp()-interval '2 days',gen_random_uuid(),'historical');`);
};
let browser;
try{
 browser=await chromium.launch();
 await mkdir('test-results/daily-review',{recursive:true});
 const unauth=await fetch(origin+'/api',{method:'POST',body:'{"action":"queue"}',headers:{Authorization:'Bearer wrong'}});
 assert.equal(unauth.status,401);
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  reset();
  const page=await browser.newPage({viewport});
  await page.goto(origin+'/tests/fixtures/retention-server.html');
  await page.getByRole('button',{name:'Daily Review'}).click();
  const queue=page.waitForResponse(r=>r.url().endsWith('/api')&&r.request().postDataJSON().action==='queue');
  await page.getByRole('button',{name:'Start Daily Review'}).click();
  const payload=await (await queue).json();
  assert.deepEqual(Object.keys(payload.questions[0]).sort(),['prompt','questionType','reviewId']);
  assert.equal(payload.questions.length,1);
  // Drop the first response AFTER the real server has committed it.
  let lost=false;
  await page.route('**/api',async route=>{
   if(!lost&&route.request().postDataJSON().action==='respond'){
    lost=true;await route.fetch();await route.abort();return;
   }
   await route.continue();
  });
  await page.getByLabel('Type the word').fill('reliable');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByRole('button',{name:'Retry submission'}).click();
  await page.getByText('Correct — well recalled.').waitFor();
  const review=payload.questions[0].reviewId;
  assert.equal(sql(`select count(*) from private.vocabulary_retention_evidence where review_id='${review}' and correct and independent and productive and next_stage=1 and next_due_at=reviewed_at+interval '48 hours'`),'1');
  await page.screenshot({path:'test-results/daily-review/server-feedback-'+viewport.width+'.png'});
  await page.getByRole('button',{name:'Continue'}).click();
  await page.getByRole('heading',{name:'Review complete'}).waitFor();
  assert.match(await page.getByRole('status').textContent(),/1 \/ 1/);
  await page.screenshot({path:'test-results/daily-review/server-summary-'+viewport.width+'.png'});
  await page.getByRole('button',{name:'Back'}).click();
  await page.getByRole('button',{name:'Daily Review'}).click();
  await page.getByRole('button',{name:'Start Daily Review'}).click();
  await page.getByRole('heading',{name:'You are up to date'}).waitFor();
  await page.close();
 }
 // Full mounted administrator Sandbox, using the isolated server endpoint.
 sql(`insert into public.profiles values('${admin}','admin',true,false);`);
 const denied=await fetch(origin+'/sandbox-api',{method:'POST',body:'{"action":"queue"}',headers:{Authorization:'Bearer isolated-test-token'}});
 assert.equal(denied.status,403);
 const before=sql('select count(*) from private.vocabulary_retention_evidence');
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
  sql(`delete from private.vocabulary_retention_sandbox_reviews where admin_id='${admin}'; delete from private.vocabulary_retention_sandbox_rate where admin_id='${admin}';`);
  const page=await browser.newPage({viewport});
  await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`
   const profile={id:'${admin}',role:'admin',active:true,must_change_password:false,display_name:'Synthetic administrator'};
   export const getSupabaseClient=async()=>({auth:{getUser:async()=>({data:{user:profile}})},from(){const q=new Proxy({}, {get(_,k){if(k==='single'||k==='maybeSingle')return async()=>({data:profile});return ()=>q;}});return q;},rpc:async name=>{if(name!=='retention_sandbox_dashboard')return {error:true};const r=await fetch('/sandbox-report',{headers:{Authorization:'Bearer sandbox-test-token'}});return r.ok?{data:await r.json()}:{error:true};},functions:{invoke:async(name,{body})=>{if(name!=='vocabulary-retention-sandbox')return {error:true};const r=await fetch('/sandbox-api',{method:'POST',headers:{Authorization:'Bearer sandbox-test-token','Content-Type':'application/json'},body:JSON.stringify(body)});return r.ok?{data:await r.json()}:{error:true};}}});
  `}));
  await page.goto(origin+'/admin-sandbox.html');
  await page.getByRole('button',{name:/Daily Review/}).click();
  await page.getByRole('button',{name:'Start Daily Review'}).click();
  await page.getByText('Question 1 of 10').waitFor();
  await page.screenshot({path:'test-results/daily-review/admin-question-'+viewport.width+'.png'});
  let lost=false;
  await page.route('**/sandbox-api',async route=>{
   if(!lost&&route.request().postDataJSON().action==='respond'){lost=true;await route.fetch();await route.abort();return;}
   await route.continue();
  });
  await page.getByLabel('Type the word').fill('congestion');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByRole('button',{name:'Retry submission'}).waitFor();
  await page.reload();
  await page.getByRole('button',{name:/Daily Review/}).click();
  await page.getByRole('button',{name:'Retry submission'}).click();
  await page.getByText('Correct — well recalled.').waitFor();
  await page.screenshot({path:'test-results/daily-review/admin-feedback-'+viewport.width+'.png'});
  await page.getByRole('button',{name:'Continue'}).click();
  for(let i=1;i<10;i++){
   await page.getByLabel('Type the word').fill('wrong');
   await page.getByRole('button',{name:'Check answer'}).click();
   await page.getByText('Not quite.',{exact:false}).waitFor();
   await page.getByRole('button',{name:'Continue'}).click();
  }
  await page.getByRole('heading',{name:'Review complete'}).waitFor();
  assert.match(await page.getByRole('status').textContent(),/1 \/ 10/);
  assert.equal(sql(`select count(*) from private.vocabulary_retention_sandbox_reviews where admin_id='${admin}' and attempt_id is not null`),'10');
  assert.equal(sql('select count(*) from private.vocabulary_retention_evidence'),before);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'test-results/daily-review/admin-summary-'+viewport.width+'.png'});
  await page.getByRole('button',{name:'Back'}).click();
  await page.getByRole('button',{name:'Vocabulary retention report'}).click();
  await page.getByRole('heading',{name:'Vocabulary retention',exact:true}).waitFor();
  const reportStart=Date.now();
  await page.getByRole('heading',{name:'Retention over time'}).waitFor();
  await page.getByRole('heading',{name:'What to teach next'}).waitFor();
  assert.match(await page.locator('.retention-dashboard > .retention-metrics').innerText(),/Independent recall accuracy/);
  assert.match(await page.locator('.retention-header').innerText(),/20 students/);
  const report=JSON.parse(sql("select set_config('app.test_actor','"+admin+"',false); set role authenticated; select public.retention_sandbox_dashboard()").split('\n').at(-1));
  assert.ok(report.chronology.length>=1000);
  const fits=async()=>assert.ok(await page.locator('.retention-dashboard').evaluate(el=>{
   const root=el.getBoundingClientRect();
   return root.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1 &&
    [...el.querySelectorAll('.ri-top,.ri-bottom,.retention-metrics,.retention-surface,.ri-nav')].every(x=>{const r=x.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=-1;});
  }), 'Dashboard content exceeds viewport');
  const model=retentionIntelligence(report,reconcileChronology(report),90);
  const values=await page.locator('.retention-dashboard > .retention-metrics .retention-metric > strong').allTextContents();
  assert.deepEqual(values,[Math.round(100*model.accuracy.correct/model.accuracy.n)+'%',(model.comparison.change>0?'+':'')+model.comparison.change.toFixed(1)+' pp',String(model.secure.length),String(new Set([...model.recurring,...model.declining].map(s=>s.id)).size)]);
  assert.deepEqual(await page.locator('.ri-status strong').allTextContents(),statuses.map(status=>String(model.targets.filter(t=>t.status===status).length)));
  assert.ok(await page.locator('.ri-word-bar').count()<=5);
  assert.equal(await page.locator('table:visible').count(),0);
  await fits();
  await page.screenshot({path:'test-results/daily-review/admin-retention-report-'+viewport.width+'.png',fullPage:true});
  if(viewport.width===1440){
   await page.screenshot({path:'test-results/daily-review/admin-retention-class-viewport.png'});
   await page.locator('[data-status="Persistent difficulty"][data-kind="words"]').click();
   assert.equal(await page.locator('[data-filter]').inputValue(),'Persistent difficulty');
   assert.equal(await page.locator('.ri-record').count(),model.targets.filter(t=>t.status==='Persistent difficulty').length);
   await page.screenshot({path:'test-results/daily-review/admin-retention-filtered-vocabulary.png'});
   await page.getByRole('searchbox',{name:'Search evidence'}).fill('zzzzmissing');
   assert.equal(await page.locator('.ri-record').count(),0);
   await page.getByRole('button',{name:'Back to summary',exact:false}).click();
   await page.locator('.ri-group[data-group="declining"]').click();
   assert.equal(await page.locator('.ri-record').count(),model.declining.length);
   await page.screenshot({path:'test-results/daily-review/admin-retention-filtered-students.png'});
   await page.getByRole('button',{name:'Back to summary',exact:false}).click();
  }
  if(viewport.width===1440){
   await page.setViewportSize({width:768,height:1024});
   await fits();
   await page.screenshot({path:'test-results/daily-review/admin-retention-report-768.png',fullPage:true});
   await page.setViewportSize(viewport);
  }
  await page.getByRole('combobox',{name:'Report period'}).selectOption('30');
  await page.getByRole('combobox',{name:'Report period'}).selectOption('60');
  await page.getByRole('combobox',{name:'Report period'}).selectOption('90');
  await page.getByText('Recall by elapsed interval · secondary evidence').click();
  assert.equal(await page.locator('.retention-bar-row').count(),7);
  await page.getByText('Recall by elapsed interval · secondary evidence').click();
  await page.getByRole('button',{name:'Student evidence',exact:true}).click();
  await page.getByRole('combobox',{name:'Student',exact:true}).selectOption('20');
  assert.match(await page.locator('.retention-intelligence').innerText(),/Insufficient|Not enough comparable evidence/);
  await page.getByRole('combobox',{name:'Report period'}).selectOption('30');
  await page.getByText('Insufficient evidence: no completed independent recall in this period.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Student vocabulary evidence'}).count(),0);
  await page.getByRole('combobox',{name:'Report period'}).selectOption('90');

  await page.getByRole('combobox',{name:'Student',exact:true}).selectOption('1');
  await fits();
  assert.ok(await page.locator('.ri-preview-list .ri-record').count()<=5);
  assert.equal(await page.locator('table:visible').count(),0);
  await page.screenshot({path:'test-results/daily-review/admin-retention-student-'+viewport.width+'.png',fullPage:true});
  await page.getByRole('button',{name:'Vocabulary evidence',exact:true}).click();
  await page.getByRole('combobox',{name:'Vocabulary',exact:true}).selectOption('1');
  await page.getByRole('heading',{name:'congestion · Unit 4'}).waitFor();
  await fits();
  await page.screenshot({path:'test-results/daily-review/admin-retention-vocabulary-'+viewport.width+'.png',fullPage:true});
  assert.ok(await page.locator('.ri-preview-list .ri-record').count()<=5);
  await page.locator('[data-browse="wordStudents"]').click();
  assert.equal(await page.locator('.ri-record').count(),model.targets.find(t=>t.target===1).pairs.length);
  await page.locator('[data-student]').first().click();
  await page.getByRole('combobox',{name:'Student',exact:true}).waitFor();
  await page.getByRole('button',{name:'Daily Review preview',exact:true}).click();
  assert.match(await page.locator('.retention-preview').innerText(),/10 review opportunities.*9 failed.*10 unknown intervals/s);
  await page.locator('.retention-preview').getByRole('heading',{name:'Observed recall intervals'}).waitFor();
  await page.locator('.retention-preview').getByRole('heading',{name:'Vocabulary requiring reinforcement'}).waitFor();
  console.log('Isolated dashboard render viewport '+viewport.width+' ms: '+(Date.now()-reportStart));
  await page.getByRole('button',{name:'Back to Student Sandbox'}).click();
  await page.getByRole('button',{name:/Daily Review/}).click();
  await page.getByRole('button',{name:'Start Daily Review'}).click();
  await page.getByRole('heading',{name:'You are up to date'}).waitFor();
  await page.close();
 }
 console.log('Mounted administrator Sandbox: desktop and mobile, ten questions, reload and exact retry, isolated evidence passed');
 console.log('Server-backed synthetic authenticated journey: 2 viewports, lost-response replay, database evidence and empty queue passed');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
