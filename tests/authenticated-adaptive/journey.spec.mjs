import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {chromium} from 'playwright';
import {createClient} from '../../src/vendor/supabase-2.117.3.js';

const api=process.env.SUPABASE_URL;
const anon=process.env.SUPABASE_ANON_KEY;
const service=process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.equal(api,'http://127.0.0.1:54321');
const root=resolve(import.meta.dirname,'../..');
const ports=JSON.parse(process.env.EDGE_PORTS);
const admin=createClient(api,service,{auth:{persistSession:false,autoRefreshToken:false}});
async function checked(p,label) {
  const result=await p;
  assert.ifError(result.error ? new Error(label+': '+result.error.message) : null);
  return result.data;
}
const db=(table,rows)=>checked(admin.from(table).insert(rows),table);

test('real authenticated adaptive pilot',async t=>{
  const password='Synthetic-runner-only-5!';
  const profiles={};
  for(const [name,role] of Object.entries({
    strong:'student',developing:'student',inconsistent:'student',incorrect:'student',interrupted:'student',
    revoked:'student',unenrolled:'student',teacher:'teacher',administrator:'admin',outside:'student'
  })){
    const email=name+'@synthetic.invalid';
    const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true}),'create '+name);
    profiles[name]={id:user.id,email,role};
  }
  await checked(admin.from('profiles').upsert(Object.entries(profiles).map(([name,p])=>({
    id:p.id,school_email:p.email,display_name:name,role:p.role,active:true,must_change_password:false
  }))), 'profiles');
  const classes=await checked(admin.from('classes').insert([{class_name:'Pilot class'},{class_name:'Outside class'}]).select('id,class_name'),'classes');
  const inClass=classes.find(c=>c.class_name==='Pilot class').id;
  const outside=classes.find(c=>c.class_name==='Outside class').id;
  await db('teacher_classes',{teacher_id:profiles.teacher.id,class_id:inClass});
  await db('student_class_memberships',Object.entries(profiles).filter(([,p])=>p.role==='student').map(([name,p])=>({
    student_id:p.id,class_id:name==='outside'?outside:inClass
  })));
  const eligible=['strong','developing','inconsistent','incorrect','interrupted','revoked'];
  await db('vocabulary_adaptive_pilot_enrollment',eligible.flatMap(name=>['meaning','context'].map(pathway_id=>({
    student_id:profiles[name].id,unit_number:4,pathway_id,route_version:1
  }))));
  await checked(admin.from('vocabulary_adaptive_pilot').update({enabled:true}).eq('unit_number',4),'enable isolated routes');
  const terms=await checked(admin.from('vocabulary_unit_occurrences').select('occurrence_id,vocabulary_items(term)').eq('unit_number',4),'catalogue');
  const answers=Object.fromEntries(terms.map(r=>[r.occurrence_id,r.vocabulary_items.term]));

  // The proxy forwards to real Auth, PostgREST and the unchanged Deno handlers.
  // The browser never receives the service-role credential.
  const server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      const route=url.pathname.match(/^\/functions\/v1\/([a-z-]+)$/)?.[1];
      if(route||/^\/(auth|rest)\/v1\//.test(url.pathname)){
        const target=route ? 'http://127.0.0.1:'+ports[route] : api+url.pathname+url.search;
        const headers=new Headers(req.headers);headers.delete('host');
        const payload=[];
        for await(const chunk of req)payload.push(chunk);
        const response=await fetch(target,{method:req.method,headers,body:payload.length?Buffer.concat(payload):undefined});
        const type=response.headers.get('content-type');
        res.writeHead(response.status,type?{'content-type':type}:{});
        return res.end(Buffer.from(await response.arrayBuffer()));
      }
      if(url.pathname==='/fixture.html')return res.writeHead(200,{'content-type':'text/html'}).end('<meta charset="utf-8"><main id="fixture"></main>');
      const file=resolve(root,'.'+url.pathname);
      if(!file.startsWith(root+sep)||!file.endsWith('.js'))return res.writeHead(404).end();
      res.writeHead(200,{'content-type':'text/javascript'});
      res.end(await readFile(file));
    }catch(error){if(!res.headersSent)res.writeHead(502);res.end(String(error));}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  async function session(name,pathway='meaning'){
    const page=await browser.newPage();
    page.on('console', msg=>{if(msg.type()==='error')console.error(name,msg.text());});
    await page.goto(origin+'/fixture.html');
    await page.evaluate(async ({anon,email,password,pathway})=>{
      const {createClient}=await import('/src/vendor/supabase-2.117.3.js');
      const {createAdaptiveJourney}=await import('/src/vocabulary/adaptive-journey.js');
      const {submitVocabularyAttempt}=await import('/src/vocabulary/data.js');
      const client=createClient(location.origin,anon);
      const {data,error}=await client.auth.signInWithPassword({email,password});
      if(error)throw error;
      window.startJourney=async(setNumber=1)=>{
        window.outcome=null;
        const journey=createAdaptiveJourney({root:document.querySelector('#fixture'),client,
          pathway,setNumber,userId:data.user.id,storage:localStorage,
          submit:payload=>submitVocabularyAttempt(client,payload),
          onExit(){},onComplete(outcome){window.outcome=outcome;}});
        await journey.start();
      };
    },{anon,email:profiles[name].email,password,pathway});
    return page;
  }
  async function invoke(name,fn,body){
    const client=createClient(origin,anon,{auth:{persistSession:false,autoRefreshToken:false}});
    await checked(client.auth.signInWithPassword({email:profiles[name].email,password}),'sign in '+name);
    return client.functions.invoke(fn,{body});
  }
  async function submit(page,name,pathway,stage,position,value){
    const selector=page.locator('[data-challenge-progress]');
    await selector.waitFor();
    await page.getByText(new RegExp('^'+(stage==='recall'?'Recall':'Mastery')+' · '+position+' of 10')).waitFor({timeout:10000});
    const assignments=await checked(admin.from('vocabulary_adaptive_assignments').select('occurrence_id,vocabulary_adaptive_challenges!inner(student_id,pathway_id,set_number)').eq('stage',stage).eq('position',position).eq('vocabulary_adaptive_challenges.student_id',profiles[name].id).eq('vocabulary_adaptive_challenges.pathway_id',pathway).eq('vocabulary_adaptive_challenges.set_number',1).single(),'issued control');
    await page.getByRole('textbox',{name:'Type your answer'}).fill(value??answers[assignments.occurrence_id]);
    await page.getByRole('button',{name:'Check answer'}).click();
  }
  for(const [name,pathway,wrongStage,wrongAt] of [
    ['strong','meaning'],['interrupted','context'],['developing','meaning','recall',1],
    ['inconsistent','context','mastery',3],['incorrect','context','recall',1]
  ]){
    const page=await session(name,pathway);
    await page.evaluate(()=>window.startJourney());
    let sent=0;
    for(const stage of ['recall','mastery']){
      for(let pos=1;pos<=10;pos++){
        await submit(page,name,pathway,stage,pos,stage===wrongStage&&pos===wrongAt?'definitely incorrect':undefined);
        sent++;
        if(stage===wrongStage&&pos===wrongAt)break;
        if(name==='interrupted'&&stage==='recall'&&pos===4){
          await page.getByText(/^Recall · 5 of 10/).waitFor({timeout:10000});
          await page.evaluate(()=>window.startJourney());
        }
      }
      if(stage===wrongStage)break;
    }
    const expected=wrongStage?'standard':'mastered';
    await page.waitForFunction(x=>window.outcome===x,expected,{timeout:10000});
    const completion=await checked(admin.from('vocabulary_adaptive_completions').select('set_number').eq('student_id',profiles[name].id),'completion '+name);
    assert.equal(completion.length,wrongStage?0:1,name);
    if(!wrongStage){
      assert.equal(sent,20);
      await page.evaluate(()=>window.startJourney(2));
      await page.getByText(/^Recall · 1 of 10 · Set 2/).waitFor({timeout:10000});
    }
    console.log(name,pathway,expected,sent+' submitted prompts');
    await page.close();
  }
  for(const name of ['revoked','unenrolled']){
    const page=await session(name);
    await page.evaluate(()=>window.startJourney());
    if(name==='revoked'){
      await checked(admin.from('vocabulary_adaptive_pilot_enrollment').delete().eq('student_id',profiles[name].id).eq('pathway_id','meaning'),'revoke synthetic enrollment');
      await page.evaluate(()=>window.startJourney());
    }
    await page.waitForFunction(()=>window.outcome==='standard',null,{timeout:10000});
    console.log(name,'standard route');
    await page.close();
  }
  const denied=await invoke('teacher','vocabulary-adaptive-action',{action:'start',pathway:'meaning',setNumber:1});
  assert.equal(denied.error?.context?.status,403);
  const deniedMerit=await invoke('teacher','vocabulary-merit-atomic',{
    expectedActorId:profiles.teacher.id,entries:[{studentId:profiles.outside.id,number:1}]
  });
  assert.equal(deniedMerit.error?.context?.status,403);
  const adminMerit=await invoke('administrator','vocabulary-merit-atomic',{
    expectedActorId:profiles.administrator.id,entries:[{studentId:profiles.outside.id,number:1}]
  });
  assert.equal(adminMerit.error?.context?.status,409,'Administrator passes scope check but cannot award an unearned merit');
});
