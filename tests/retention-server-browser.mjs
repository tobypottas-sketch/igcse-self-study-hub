// Disposable PostgreSQL + actual HTTP handler/service/store/marker/client/view.
// Authentication is a synthetic test identity, NOT a live Supabase login.
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createRetentionHttpHandler} from '../supabase/functions/_shared/vocabulary-retention-http.js';
const student='00000000-0000-4000-8000-000000000099';
const sql=q=>execFileSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const lit=v=>v===null?'null':typeof v==='boolean'||typeof v==='number'?String(v):"'"+String(v).replaceAll("'","''")+"'";
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
const rpcArgs={
 retention_pilot_eligible:['p_student'],
 retention_due_candidates:['p_student'],
 retention_catalogue:['p_student','p_occurrence'],
 retention_issue:['p_student','p_occurrence','p_due','p_content_id','p_content_version','p_prompt','p_answer'],
 retention_assignment:['p_student','p_review'],
 retention_settle:['p_student','p_review','p_attempt','p_fingerprint','p_content_id','p_content_version','p_correct','p_independent','p_productive']
};
const adminClient={async rpc(name,args){
 try{
  if(!Object.hasOwn(rpcArgs,name))throw Error('Unexpected RPC');
  const raw=sql('set role service_role; select to_jsonb(public.'+name+'('+rpcArgs[name].map(k=>lit(args[k])).join(',')+'))');
  const value=raw.split('\n').at(-1);return {data:value&&value!=='SET'?JSON.parse(value):null,error:null};
 }catch{return {error:true};}
}};
let handler;
const root=process.cwd();
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const result=await handler(new Request('http://localhost/api',{method:req.method,headers:req.headers,body:Buffer.concat(chunks)}));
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
 // Fixture-only grants: production candidate continues to deny all RPC grants.
 sql(`alter role service_role bypassrls;
 grant usage on schema private to service_role;
 grant select on public.profiles,public.classes,public.student_class_memberships,public.vocabulary_items,public.vocabulary_unit_occurrences to service_role;
 grant select on private.vocabulary_retention_pilot to service_role;
 grant update on private.vocabulary_retention_pilot to service_role;
 grant select,update on private.vocabulary_retention_state to service_role;
 grant select,insert on private.vocabulary_retention_assignments,private.vocabulary_retention_evidence,private.vocabulary_retention_daily_slots to service_role;
 grant execute on function public.retention_pilot_eligible(uuid),public.retention_due_candidates(uuid),public.retention_catalogue(uuid,text),public.retention_issue(uuid,text,timestamptz,text,integer,text,text),public.retention_assignment(uuid,uuid),public.retention_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean),private.settle_vocabulary_retention(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean) to service_role;`);

 browser=await chromium.launch();
 await mkdir('test-results/daily-review',{recursive:true});
 const unauth=await fetch(origin+'/api',{method:'POST',body:'{"action":"queue"}',headers:{Authorization:'Bearer wrong'}});
 assert.equal(unauth.status,401);
 for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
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
 console.log('Server-backed synthetic authenticated journey: 2 viewports, lost-response replay, database evidence and empty queue passed');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
