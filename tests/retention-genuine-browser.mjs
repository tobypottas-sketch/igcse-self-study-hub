import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {createRetentionHttpHandler} from '../supabase/functions/_shared/vocabulary-retention-http.js';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const id=n=>'00000000-0000-4000-8000-0000000000'+n;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
const lit=v=>v==null?'null':"'"+String(v).replaceAll("'","''")+"'";
let db;
if(process.env.PGLITE_MODULE){
 const {PGlite}=await import(process.env.PGLITE_MODULE);db=new PGlite();
 const fixture=await readFile('tests/db/retention-genuine.scenario.sql','utf8');
 const migration=await readFile('supabase/migrations/20270101142614_vocabulary_retention_genuine_pilot_reconciled.sql','utf8');
 await db.exec(fixture.replace(/^\\ir .*$/m,()=>migration));
}
const sql=async(q,role,actor)=>{
 if(db){await db.exec("reset role; select set_config('app.test_actor',"+lit(actor||'')+",false); set role "+role);try{return (await db.query(q)).rows[0]?.value;}finally{await db.exec('reset role');}}
 const str=execFileSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',"select set_config('app.test_actor',"+lit(actor||'')+",false); set role "+role+'; '+q],{encoding:'utf8'}).trim().split('\n').at(-1);return JSON.parse(str);
};
const adminClient={rpc:async(name,args)=>{try{
 const keys={retention_genuine_queue:['p_student'],retention_genuine_respond:['p_student','p_review','p_attempt','p_answer']}[name];if(!keys)throw Error('Unexpected RPC');
 return {data:await sql('select public.'+name+'('+keys.map(k=>lit(args[k])).join(',')+') as value','service_role')};
 }catch(e){return {error:{code:e.code}};}}};
let handler;
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api'||url.pathname==='/rpc'){
  const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks);
  if(url.pathname==='/api'){const r=await handler(new Request('http://localhost/api',{method:'POST',headers:req.headers,body}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));return;}
  const actor=req.headers.authorization?.slice(7);
  if(![id(12),id(21)].includes(actor))throw Error('Unknown test identity');
  const {name,args}=JSON.parse(body);
  const q=name==='retention_genuine_access'?'select public.retention_genuine_access() as value':name==='retention_genuine_cohort_report'?'select public.retention_genuine_cohort_report() as value':name==='retention_genuine_class_report'?'select public.retention_genuine_class_report('+lit(args.p_class)+') as value':null;
  if(!q)throw Error('Unexpected RPC');res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(await sql(q,'authenticated',actor)));return;
 }
 const path=resolve('.','.'+url.pathname);if(!path.startsWith(process.cwd()+'/'))throw Error('Path');
 res.writeHead(200,{'content-type':types[extname(path)]||'application/octet-stream'}).end(await readFile(path));
}catch(e){if(!res.headersSent)res.writeHead(500);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
handler=createRetentionHttpHandler({enabled:true,genuine:true,allowedOrigin:origin,adminClient,authClient:{auth:{getUser:async token=>token===id(12)?{data:{user:{id:token}}}:{error:true}}}});
let browser;
try{
 browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,args:['--no-sandbox']}:{});await mkdir('test-results/daily-review/genuine',{recursive:true});
 const page=await browser.newPage({viewport:{width:1440,height:900}});page.on('pageerror',e=>console.error('Page error',e.message));const url=origin+'/tests/fixtures/retention-genuine.html';
 const shot=name=>page.screenshot({path:'test-results/daily-review/genuine/'+name+'.png',fullPage:true});
 await page.goto(url+'?before');await page.getByRole('heading',{name:/Welcome/i}).waitFor();assert.equal(await page.getByRole('button',{name:/Daily Review/}).count(),0);await shot('01-student-before');
 await page.goto(url);await page.getByRole('button',{name:/Daily Review/}).waitFor();await shot('02-student-after');await page.getByRole('button',{name:/Daily Review/}).click();await page.getByRole('button',{name:'Start Daily Review'}).click();
 await page.getByLabel('Type the word').waitFor();await shot('03-review-question');
 await page.getByLabel('Type the word').fill('wrong answer');await page.getByRole('button',{name:'Check answer'}).click();await page.getByText(/Not quite/).waitFor();await shot('04-review-feedback');
 await page.getByRole('button',{name:'Continue'}).click();await page.reload();await page.getByRole('button',{name:/Daily Review/}).click();await page.getByRole('button',{name:'Start Daily Review'}).click();await page.getByText('Question 2 of 10').waitFor();
 await page.goto(url+'?teacher&before');await page.getByRole('heading',{name:/Welcome/i}).waitFor();assert.equal(await page.getByRole('button',{name:'Vocabulary retention'}).count(),0);await shot('05-teacher-before');
 await page.goto(url+'?teacher');await page.getByRole('button',{name:'Vocabulary retention'}).click();await page.getByRole('combobox',{name:'Class'}).selectOption('00000000-0000-4000-8000-000000000101');await page.getByText(/1 \/ 3 correct first recalls/).waitFor();await shot('06-teacher-dashboard');
 await page.getByRole('button',{name:'Student evidence'}).click();await page.getByRole('combobox',{name:'Student'}).waitFor();await shot('07-learner-evidence');
 await page.getByRole('button',{name:'Vocabulary evidence'}).click();await page.getByRole('combobox',{name:'Vocabulary'}).waitFor();await shot('08-vocabulary-evidence');
 await page.getByRole('combobox',{name:'Class'}).selectOption('cohort');await page.getByText(/1 \/ 6 correct first recalls/).waitFor();await shot('09-four-class-cohort');
 console.log('Isolated genuine student and teacher browser journey passed');
}finally{await browser?.close();await new Promise(r=>server.close(r));await db?.close();}
