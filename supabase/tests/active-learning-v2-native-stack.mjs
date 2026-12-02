import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import unit from '../../content/vocabulary/releases/unit-02.js';
import { releasePlannerContent } from '../../content/vocabulary/readiness-report.js';
import { buildPathwayCoverage } from '../../src/vocabulary/pathway-coverage.js';
import { setsFromCoverage } from '../../src/vocabulary/pathway-sets.js';
import { serve } from '../../tests/helpers/pathway-geometry-harness.mjs';
import { FAKE_SUPABASE } from '../../tests/helpers/question-latency-harness.mjs';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { createActiveLearningTransport } from '../../src/tracking/active-learning-transport.js';
import { createDurableTimingOutbox } from '../../src/tracking/durable-timing-outbox.js';

// Disposable loopback cluster only. Secrets below are generated per test.
const {ACTIVE_TIME_QA_PGUSER:user, ACTIVE_TIME_QA_AUTH:authBin,
  ACTIVE_TIME_QA_POSTGREST:restBin, ACTIVE_TIME_QA_DENO:deno} = process.env;
assert(user && authBin && restBin && deno, 'Provide disposable PostgreSQL, Auth, PostgREST and Deno executables');
const db = `postgresql://${encodeURIComponent(user)}@127.0.0.1:55432/postgres?sslmode=disable`;
const pool = new pg.Pool({connectionString:db});
const q = (sql, values) => pool.query(sql,values);
const migration = file => readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8');
const secret = randomBytes(48).toString('hex');
const token = (role, extra={}) => {
  const payload = Buffer.from(JSON.stringify({role,exp:Math.floor(Date.now()/1000)+3600,...extra})).toString('base64url');
  const unsigned = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.'+payload;
  return unsigned+'.'+createHmac('sha256',secret).update(unsigned).digest('base64url');
};
const anon = token('anon'), service = token('service_role');
const children=[];
const origins = {auth:'http://127.0.0.1:55434',rest:'http://127.0.0.1:55435',edge:'http://127.0.0.1:8000',attempt:'http://127.0.0.1:8001'};
let gateway, web, browser;
function launch(label, command, args, env){
  const child=spawn(command,args,{env:{...process.env,...env},stdio:'ignore'});
  child.on('error',error=>{child.startupError=error;});
  children.push(child);
  return {child,label};
}
async function waitHTTP({child,label},url,init){
  for(let i=0;i<100;i++){
    if(child.startupError||child.exitCode!==null)throw Error(label+' stopped before readiness');
    const response=await fetch(url,init).catch(()=>null);
    if(response?.ok)return;
    await delay(100);
  }
  throw Error(label+' startup timed out');
}
try {
  await q(`do $$ begin
    if not exists (select 1 from pg_roles where rolname='postgres') then create role postgres nologin; end if;
  end $$;
    create role supabase_auth_admin nologin; create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; grant usage on schema auth to authenticated;`);
  const authEnv={
    GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:db+'&search_path=auth,public',GOTRUE_DB_NAMESPACE:'auth',
    GOTRUE_DB_MIGRATIONS_PATH:new URL('.',`file://${authBin}`).pathname+'migrations',
    GOTRUE_SITE_URL:'http://127.0.0.1:55434',API_EXTERNAL_URL:origins.auth,
    GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:'55434',
    GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',
    GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'true'
  };
  const migrate=launch('Auth migrations',authBin,['migrate'],authEnv);
  assert.equal((await once(migrate.child,'exit'))[0],0,'Auth migrations failed');
  const auth=launch('Supabase Auth',authBin,['serve'],authEnv);
  await waitHTTP(auth,origins.auth+'/health');
  for(const name of ['20261013101928_self_study_foundation.sql','20261013102345_atomic_student_transfer.sql',
    '20261013111500_activity_events_foundation.sql','20261014173500_essay_controlled_tasks.sql',
    '20261016090000_ninth_audit_privacy_hardening.sql','20261017051500_vocabulary_builder_foundation.sql',
    '20261017095000_vocabulary_unit_activities.sql','20261017103000_vocabulary_mastery_evidence_strength.sql',
    '20261018121500_atomic_vocabulary_attempt_commit.sql','20261018124000_vocabulary_mastery_concurrency_guard.sql',
    '20261020002918_vocabulary_attempt_metadata_contract.sql','20261023120000_vocabulary_missions.sql',
    '20261024120000_vocabulary_mission_identity.sql','20261024140000_vocabulary_mission_enforcement.sql',
    '20261024160000_vocabulary_pathway_sets.sql','20261025120000_vocabulary_stage_contract_v2_types.sql',
    '20261029125353_vocabulary_mission_settlement_response.sql']){
    await q(migration(name));
  }
  await q(migration('20261024170000_vocabulary_set_membership.sql').split('-- BEGIN GENERATED MEMBERS')[0]);
  await q(migration('20261128090000_active_learning_time_v2.sql'));
  await q(`grant select,update on profiles to service_role;
    grant select on activity_events,vocabulary_mission_starts,vocabulary_global_mastery,vocabulary_unit_mastery,
    student_class_memberships,vocabulary_set_members,vocabulary_items,
    vocabulary_unit_occurrences,vocabulary_contexts,vocabulary_unit_activities to service_role;
    insert into vocabulary_items(vocabulary_id,term,part_of_speech,core_meaning,senses,status)
    values ('synthetic','synthetic','adjective','fixture','[{"senseId":"s"}]','live');
    insert into vocabulary_unit_occurrences(occurrence_id,vocabulary_id,unit_number,unit_title,set_number,position_in_unit,sense_id,status)
    values ('u1_synthetic','synthetic',1,'Synthetic',1,1,'s','live');
    insert into vocabulary_set_members(unit_number,pathway_id,set_number,position,occurrence_id)
    values (1,'meaning',1,1,'u1_synthetic');`);
  const rest=launch('PostgREST',restBin,[],{PGRST_DB_URI:db,PGRST_DB_SCHEMAS:'public',
    PGRST_DB_ANON_ROLE:'anon',PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:'55435',PGRST_JWT_SECRET:secret});
  await waitHTTP(rest,origins.rest+'/',{headers:{Authorization:`Bearer ${service}`}});

  // Lightweight loopback router. Auth and PostgREST validate real JWTs.
  gateway=createServer(async(req,res)=>{
    try {
      const match=/^\/(auth|rest|functions)\/v1(\/.*)$/.exec(req.url);
      if(!match){ res.writeHead(404).end(); return; }
      const [,part,path]=match;
      const upstreamOrigin=part==='functions'?(path==='/vocabulary-attempt-action'?origins.attempt:origins.edge):origins[part];
      const upstream=await fetch(upstreamOrigin+(part==='functions'?'/':path),{
        method:req.method,headers:Object.fromEntries(Object.entries(req.headers).filter(([key])=>key!=='host')),
        ...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})
      });
      const headers=Object.fromEntries(upstream.headers);
      delete headers['content-encoding']; delete headers['content-length'];
      res.writeHead(upstream.status,headers).end(Buffer.from(await upstream.arrayBuffer()));
    } catch { res.writeHead(502).end(); }
  });
  gateway.listen(0,'127.0.0.1');
  await once(gateway,'listening');
  const url=`http://127.0.0.1:${gateway.address().port}`;
  const edgeEnv={ACTIVE_LEARNING_V2_ENABLED:'true',SUPABASE_URL:url,
    SUPABASE_PUBLISHABLE_KEYS:JSON.stringify({default:anon}),SUPABASE_SECRET_KEYS:JSON.stringify({default:service})};
  const startIngest=enabled=>launch('Deno timing Edge',deno,['run','--allow-net=127.0.0.1,0.0.0.0:8000','--allow-env',
    'supabase/functions/active-learning-ingest/index.ts'],{...edgeEnv,ACTIVE_LEARNING_V2_ENABLED:String(enabled)});
  const edge=startIngest(true);
  await waitHTTP(edge,origins.edge+'/',{method:'OPTIONS'});
  // Import the actual handler with only its listening address changed.
  const attemptEntrypoint=new URL('../functions/vocabulary-attempt-action/index.ts',import.meta.url).href;
  const attempt=launch('Deno attempt Edge',deno,['eval',
    `const serve = Deno.serve; Deno.serve = handler => serve({hostname:'127.0.0.1',port:8001},handler); await import(${JSON.stringify(attemptEntrypoint)});`],edgeEnv);
  await waitHTTP(attempt,origins.attempt+'/',{method:'OPTIONS'});

  const options={auth:{persistSession:false,autoRefreshToken:false}};
  const admin=createClient(url,service,options);
  async function createAccount(role='student',eligible=true,active=true,passwordRequired=false){
    const email=randomUUID()+'@example.test', password=randomBytes(24).toString('hex');
    const created=await admin.auth.admin.createUser({email,password,email_confirm:true});
    assert(created.data.user && !created.error,'Synthetic user creation failed');
    const id=created.data.user.id;
    await q('insert into profiles(id,role,active,must_change_password,school_email,display_name) values($1,$2,$3,$4,$5,$2::public.user_role::text)',
      [id,role,active,passwordRequired,email]);
    if(eligible)await q("insert into active_learning_v2_pilot_windows(student_id,starts_at) values($1,now()-interval '1 minute')",[id]);
    const client=createClient(url,anon,options);
    const signed=await client.auth.signInWithPassword({email,password});
    assert(signed.data.session&&!signed.error,'Synthetic password sign-in failed');
    return {client,id,token:signed.data.session.access_token,refresh:signed.data.session.refresh_token};
  }
  function timingBatch(startMs=Date.now()-3000,count=1,intervalMs=1000){
    const context={module:'vocabulary_paraphrase',mode:'practice',unit:1,pathway:'meaning',
      occurrence:'u1_synthetic',questionType:'definition_to_word',source:'item',activity:'item:synthetic:s'};
    return {id:randomUUID(),createdAt:Date.now(),intervals:Array.from({length:count},(_,index)=>({
      startMs:startMs+index*intervalMs,endMs:startMs+(index+1)*intervalMs,context
    }))};
  }
  function request(account,bearer=account.token,batch=timingBatch(),expectedUserId=account.id){
    return fetch(url+'/functions/v1/active-learning-ingest',{
      method:'POST',headers:{Authorization:`Bearer ${bearer}`,'Content-Type':'application/json'},
      body:JSON.stringify({expectedUserId,batch})
    });
  }
  const submit=(account,batch)=>request(account,account.token,batch);
  const budget='consume_active_learning_v2_request';
  const [student,uncovered,staff,adminAccount,disabled,reset]=await Promise.all([
    createAccount(),createAccount('student',false),createAccount('teacher'),
    createAccount('admin'),createAccount('student',true,false),createAccount('student',true,true,true)
  ]);
  assert.equal((await student.client.rpc('active_learning_v2_pilot_enabled',{p_student:student.id})).data,true);
  assert.equal((await uncovered.client.rpc('active_learning_v2_pilot_enabled',{p_student:student.id})).data,false);
  for(const account of [uncovered,staff,adminAccount,disabled,reset])assert.equal((await request(account)).status,403);
  assert.equal((await request(student,token('authenticated',{sub:student.id,exp:1}))).status,401);
  assert.equal((await request(student)).status,200);
  await q('update active_learning_v2_pilot_windows set ends_at=statement_timestamp() where student_id=$1',[student.id]);
  const revoked=await request(student);
  assert.equal(revoked.status,403);
  assert.equal((await revoked.json()).code,'pilot_access_required');
  const report=await student.client.rpc('active_learning_v2_segments',{
    p_from:new Date(Date.now()-60000).toISOString(),p_to:new Date().toISOString(),p_student:student.id
  });
  assert.equal(report.error,null);
  assert.equal(report.data.length,1);
  assert.equal(Date.parse(report.data[0].ended_at)-Date.parse(report.data[0].started_at),1000);
  console.log('Native Auth, PostgREST, Deno and PostgreSQL passed password, pilot, role, expiry and reporting checks.');
  const [limited,independent]=await Promise.all([createAccount(),createAccount()]);
  assert.ok((await limited.client.rpc(budget,{p_student:limited.id})).error);
  assert.ok((await limited.client.rpc(budget,{p_student:independent.id})).error);
  assert.ok((await limited.client.schema('private').from('active_learning_v2_request_budgets').select('*')).error);

  const shared=timingBatch();
  const duplicates=await Promise.all(Array.from({length:4},async()=>{
    const response=await submit(limited,shared);
    assert.equal(response.status,200);
    return (await response.json()).inserted;
  }));
  assert.deepEqual(duplicates.sort(),[0,0,0,1]);
  const conflicting={...shared,intervals:[{...shared.intervals[0],endMs:shared.intervals[0].endMs+100}]};
  assert.equal((await submit(limited,conflicting)).status,422);
  assert.equal((await request(independent,independent.token,timingBatch(),limited.id)).status,403);
  const overlap={...shared,id:randomUUID()};
  const overlapped=await submit(limited,overlap);
  assert.equal(overlapped.status,200);
  assert.equal((await overlapped.json()).inserted,1);
  const replay=await submit(limited,shared);
  assert.equal(replay.status,200);
  assert.equal((await replay.json()).inserted,0);
  const sandbox=timingBatch();
  sandbox.intervals[0].context={...sandbox.intervals[0].context,module:'sandbox'};
  assert.equal((await submit(limited,sandbox)).status,422);
  const throttled=await submit(limited,shared);
  assert.equal(throttled.status,429);
  const retryAfter=Number(throttled.headers.get('Retry-After'));
  assert.ok(Number.isInteger(retryAfter)&&retryAfter>=1&&retryAfter<=5);
  assert.equal(throttled.headers.get('Access-Control-Expose-Headers'),'Retry-After');
  assert.equal((await throttled.json()).code,'rate_limited');
  assert.equal((await request(independent)).status,200);
  const queue=new Map();
  const storage={get length(){return queue.size;},key:index=>[...queue.keys()][index],
    getItem:key=>queue.get(key)??null,setItem:(key,value)=>queue.set(key,value),removeItem:key=>queue.delete(key)};
  const sendTiming=createActiveLearningTransport({client:limited.client,onTrackingDisabled:()=>assert.fail('Throttle disabled tracking')});
  const delivered=[];
  const createOutbox=()=>createDurableTimingOutbox({storage,userId:limited.id,currentUserId:()=>limited.id,id:()=>shared.id,
    send:async(batch,userId)=>{
      const result=await sendTiming(batch,userId);
      delivered.push(result);
    }});
  const outbox=createOutbox();
  outbox.enqueue(shared.intervals);
  await outbox.flush();
  await createOutbox().flush();
  assert.deepEqual(delivered,[]);
  const until=Number(storage.getItem('hub-active-v2-retry:'+encodeURIComponent(limited.id)));
  assert.ok(until>Date.now());
  await delay(until-Date.now());
  await createOutbox().flush();
  assert.deepEqual(delivered,[{batchId:shared.id,accepted:1,inserted:0}]);
  const credit=await limited.client.rpc('active_learning_v2_segments',{
    p_from:new Date(Date.now()-60000).toISOString(),p_to:new Date().toISOString(),p_student:limited.id
  });
  assert.equal(credit.error,null);
  assert.equal(credit.data.reduce((ms,row)=>ms+Date.parse(row.ended_at)-Date.parse(row.started_at),0),1000);
  assert.equal((await q('select count(*) from active_learning_intervals_v2 where student_id=$1',[limited.id])).rows[0].count,'2');
  const queuedOnRevocation=timingBatch();
  const revocationTransport=createActiveLearningTransport({client:independent.client,
    onTrackingDisabled:()=>{revocationSignals++;}});
  let revocationSignals=0;
  const revocationOutbox=createDurableTimingOutbox({storage,userId:independent.id,
    currentUserId:()=>independent.id,id:()=>queuedOnRevocation.id,send:revocationTransport});
  revocationOutbox.enqueue(queuedOnRevocation.intervals);
  await q('update active_learning_v2_pilot_windows set ends_at=statement_timestamp() where student_id=$1',[independent.id]);
  await assert.rejects(revocationOutbox.flush(),/not acknowledged/);
  assert.equal(revocationSignals,1);
  assert.ok(storage.getItem('hub-active-v2:'+independent.id+':'+queuedOnRevocation.id));
  assert.equal((await q('select count(*) from active_learning_batches_v2 where batch_id=$1',[queuedOnRevocation.id])).rows[0].count,'0');
  console.log('Native limiter: concurrent immutable replay, conflicting replay, overlap, independent budgets, role denial, HTTP 429 and timed replenishment passed.');

  if(process.env.ACTIVE_TIME_QA_CHROME){
    const coverage=buildPathwayCoverage({content:releasePlannerContent(unit)});
    const members=Object.entries(coverage).flatMap(([pathway,row])=>
      setsFromCoverage(pathway,row,unit.occurrences.map(o=>o.occurrenceId)).setList.flatMap(set=>
        set.members.map((occurrence,index)=>({unit_number:2,pathway_id:pathway,set_number:set.setNumber,
          position:index+1,occurrence_id:occurrence}))
      )
    );
    const catalogue=execFileSync(process.execPath,
      ['scripts/export-vocabulary-sql.mjs','content/vocabulary/releases/unit-02.js'],{encoding:'utf8'});
    await q(catalogue.replace(/^---(?:BEGIN|END) VOCAB SQL CHUNK [0-9]+---$/gm,''));
    await q('insert into vocabulary_set_members select * from jsonb_populate_recordset(null::vocabulary_set_members,$1::jsonb)',
      [JSON.stringify(members)]);
    web=await serve(fileURLToPath(new URL('../../',import.meta.url)));
    browser=await chromium.launch({executablePath:process.env.ACTIVE_TIME_QA_CHROME,headless:true});
    const sdk=readFileSync(new URL('../../node_modules/@supabase/supabase-js/dist/umd/supabase.js',import.meta.url),'utf8');
    const entrypoint=readFileSync(new URL('../../src/vocabulary/active-learning-browser.js',import.meta.url),'utf8');
    const legacy=FAKE_SUPABASE.replace('unit-01.js','unit-02.js').replace('unit_number:1, set_number:1, stage:', 'unit_number:2, set_number:1, stage:')
      .replace("phase:'stage', status:'active'", "phase:placement.phase ?? 'stage', status:'active'")
      .replace('export async function getSupabaseClient','async function fakeClient');
    const exercises=[['meaning','recognise','stage',true],...Object.keys(coverage).map(pathway=>[pathway,'recognise']),
      ['context','match'],['spelling_recall','recall'],['meaning','match'],['meaning','recognise','recovery']];
    for(const [index,[pathway,stage,phase='stage',realMission=false]] of exercises.entries()){
      const width=pathway==='meaning'&&stage==='match'?1280:[1280,820,390][index%3];
      const account=await createAccount();
      const browserContext=await browser.newContext({viewport:{width,height:900}});
      const page=await browserContext.newPage();
      page.setDefaultTimeout(9000);
      try {
        // Real Hub router and app. Only unrelated legacy mission/attempt/reward
        // APIs use fixtures. Auth, catalogue, membership and timing are native.
        if(stage!=='recognise'||phase!=='stage')await page.addInitScript(value=>{window.__fakeStage=value;},{pathway,stage,phase});
        await page.addInitScript({content:sdk+';globalThis.__qaSdk=supabase;'});
        await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:legacy+
          `let pending;
          export function getSupabaseClient(){
            return pending??=(async()=>{
              const actual=globalThis.__qaSdk.createClient(location.origin,${JSON.stringify(anon)},{auth:{persistSession:false,autoRefreshToken:false}});
              const {error}=await actual.auth.setSession(${JSON.stringify({access_token:account.token,refresh_token:account.refresh})});
              if(error)throw error;
              const fallback=await fakeClient();
              return {auth:actual.auth,
                from:table=>(${realMission}&&table==='vocabulary_pathway_sets')||table==='profiles'||table==='vocabulary_set_members'||['vocabulary_unit_occurrences','vocabulary_items','vocabulary_contexts','vocabulary_unit_activities'].includes(table)
                  ? actual.from(table):fallback.from(table),
                rpc:(name,args)=>name==='active_learning_v2_pilot_enabled'||(${realMission}&&
                  ['start_vocabulary_mission','record_vocabulary_mission_with_sets','record_vocabulary_mission'].includes(name))?actual.rpc(name,args)
                  : name==='start_vocabulary_mission'
                    ? Promise.resolve({data:{mission_id:'synthetic-mission',mission_seed:'synthetic-seed',pathway_stage:${JSON.stringify(stage)},set_number:1,set_phase:${JSON.stringify(phase)},weak_target_ids:[]},error:null})
                    : Promise.resolve({data:null,error:{message:'Unsupported fixture RPC'}}),
                functions:{invoke:(name,opts)=>name==='active-learning-ingest'||(${realMission}&&name==='vocabulary-attempt-action')?actual.functions.invoke(name,opts)
                  : name==='vocabulary-diagnostic'?Promise.resolve({data:{completed:true},error:null}):fallback.functions.invoke(name,opts)}};
            })();
          }`}));
        await page.route(/\/src\/vocabulary\/active-learning-browser\.js(?:\?|$)/,route=>route.fulfill({
          contentType:'text/javascript',body:entrypoint.replace('VOCABULARY_ACTIVE_TIME_V2_ENABLED=false','VOCABULARY_ACTIVE_TIME_V2_ENABLED=true')
        }));
        if(realMission)await page.route(/\/src\/vocabulary\/views\.js(?:\?|$)/,async route=>{
          const response=await route.fetch();
          const source=await response.text();
          // Capture the fixture learner's answer key without substituting UI,
          // mission or attempt behavior. Submit only via real browser input.
          const marker='  const matchView = matchSet && matchState';
          assert.ok(source.includes(marker));
          await route.fulfill({response,body:source.replace(marker,
            '  globalThis.__qaAnswer = question?.markingReference?.acceptedAnswers?.[0];\n'+marker)});
        });
        await page.route(/\/(auth|rest|functions)\/v1\//,async route=>{
          const request=new URL(route.request().url());
          const response=await route.fetch({url:url+request.pathname+request.search});
          await route.fulfill({response});
        });
        await page.goto(web.origin+'/vocabulary.html');
        await page.locator('.vocab-unit-card[data-unit="2"]').click();
        await page.locator(`.vocab-pathway-card[data-pathway="${pathway}"]`).click();
        await page.locator(`[data-action="start-recommended"][data-pathway="${pathway}"]`).click();
        const question=page.locator('[data-study-question]');
        await question.waitFor();
        // Headless Chromium does not model OS focus reliably. Exercise the
        // actual browser listeners with controlled document state and check
        // the resulting intervals in PostgreSQL.
        const hiddenWindow=pathway==='context'&&stage==='recognise'?await page.evaluate(async()=>{
          Object.defineProperties(document,{
            hasFocus:{configurable:true,value:()=>false},
            hidden:{configurable:true,value:true},
            visibilityState:{configurable:true,value:'hidden'}
          });
          window.dispatchEvent(new Event('blur'));
          document.dispatchEvent(new Event('visibilitychange'));
          const start=Date.now();
          await new Promise(resolve=>setTimeout(resolve,650));
          const end=Date.now();
          delete document.hasFocus;
          delete document.hidden;
          delete document.visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event('focus'));
          return {start,end};
        }):null;
        if(realMission){
          for(let step=0;step<10;step++){
            const answer=await page.evaluate(()=>globalThis.__qaAnswer);
            const options=question.locator('[data-choice-answer]');
            const answerIndex=await options.evaluateAll((nodes,answer)=>nodes.findIndex(node=>
              node.dataset.choiceAnswer===String(answer)),answer);
            assert.ok(answerIndex>=0,'The visible options include the fixture answer');
            const saved=page.waitForResponse(response=>response.url().includes('/functions/v1/vocabulary-attempt-action'));
            await options.nth(answerIndex).click();
            const response=await saved;
            assert.equal(response.status(),200,JSON.stringify(await response.json()));
            assert.equal((await response.json()).correct,true);
            await question.locator('[data-study-feedback="correct"]').waitFor();
            if(step===9){
              const settling=page.waitForResponse(response=>response.url().includes('/rpc/record_vocabulary_mission_with_sets'));
              await question.locator('[data-action="next-question"]').click();
              const settlement=await settling;
              assert.equal(settlement.status(),200,JSON.stringify(await settlement.json()));
            }else await question.locator('[data-action="next-question"]').click();
          }
          await page.locator('[data-study-completion]').waitFor();
          const mission=await q('select count(*) from vocabulary_missions where student_id=$1',[account.id]);
          assert.equal(mission.rows[0].count,'1');
          await page.locator('[data-action="back-unit"]').click();
          await page.locator('[data-unit-number="2"]').waitFor();
          await page.locator('[data-action="back-units"]').click();
          await page.locator('.vocab-unit-card[data-unit="2"]').waitFor();
          assert.equal(await page.locator('[data-study-question]').count(),0);
        } else if(stage==='match'&&pathway==='meaning'){
          const words=await question.locator('[data-match-word]').evaluateAll(nodes=>nodes.map(node=>node.dataset.matchWord));
          assert.ok(words.length>1);
          for(const word of words){
            const from=question.locator(`[data-match-word="${word}"]`);
            const term=await from.locator('.vocab-matchset__text').innerText();
            const item=unit.items.find(item=>item.term===term);
            assert.ok(item,`Match Unit 2 term to its definition: ${term}`);
            const definitions=[item.coreMeaning,...item.senses.map(sense=>sense.meaning)].filter(Boolean);
            const match=await question.locator('[data-match-definition]').evaluateAll((nodes,definitions)=>
              nodes.find(node=>definitions.includes(node.querySelector('.vocab-matchset__text')?.textContent.trim()))?.dataset.matchDefinition,
              definitions);
            assert.ok(match,`Find the definition for ${term}`);
            const to=question.locator(`[data-match-definition="${match}"]`);
            await from.scrollIntoViewIfNeeded();
            await to.scrollIntoViewIfNeeded();
            const source=await from.boundingBox(), target=await to.boundingBox();
            await page.mouse.move(source.x+source.width/2,source.y+source.height/2);
            await page.mouse.down();
            await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:12});
            await page.mouse.up();
          }
          await question.locator('[data-match-check][aria-disabled="false"]').click();
        } else if(stage==='match'){
          await question.locator('[data-match-card]').first().click();
          await question.locator('button[type="submit"]').click();
        } else if(stage==='recall'){
          await question.locator('input[name="answer"]').fill('synthetic');
          await page.keyboard.press('Enter');
        } else {
          const choice=question.locator('button[data-choice-answer]').first();
          if(width===1280){ await choice.focus(); await page.keyboard.press('Enter'); }
          else await choice.click();
        }
        if(!realMission)await question.locator('[data-study-feedback]').waitFor();
        if(phase==='recovery'){
          const next=question.locator('[data-action="next-question"]');
          // A wrong choice can offer scaffolding before move-on.
          if(await next.isVisible()){
            await next.click();
            await question.waitFor();
          }
        }
        if(!realMission)await page.locator('[data-action="leave-session"]').click();
        const rows=await q('select student_id,unit_id,pathway_id from active_learning_intervals_v2 where student_id=$1',[account.id]);
        // Saving runs asynchronously after leave. Poll only the disposable DB.
        const credited=rows.rows.length?rows.rows:await (async()=>{
          for(let i=0;i<35;i++){
            await delay(100);
            const result=await q('select student_id,unit_id,pathway_id from active_learning_intervals_v2 where student_id=$1',[account.id]);
            if(result.rows.length)return result.rows;
          }
          return [];
        })();
        assert(credited.length>0,`No stored timing for ${pathway}`);
        assert(credited.every(row=>row.student_id===account.id&&row.unit_id==='2'&&row.pathway_id===pathway));
        const authoritative=await account.client.rpc('active_learning_v2_segments',{
          p_from:new Date(Date.now()-60000).toISOString(),p_to:new Date().toISOString(),p_student:account.id
        });
        assert.equal(authoritative.error,null);
        assert(authoritative.data.length>0&&authoritative.data.every(row=>row.unit_id==='2'&&row.pathway_id===pathway));
        if(hiddenWindow){
          const hiddenCredit=await q(`select count(*) from active_learning_intervals_v2
            where student_id=$1 and started_at<to_timestamp($2/1000.0) and ended_at>to_timestamp($3/1000.0)`,
            [account.id,hiddenWindow.end-50,hiddenWindow.start+50]);
          assert.equal(hiddenCredit.rows[0].count,'0');
        }
        console.log(`Vocabulary browser ${pathway}/${stage}/${phase} (${width}px) stored attributed timing${realMission?' and completed a real mission':''}.`);
      } finally {
        await page.unrouteAll({behavior:'ignoreErrors'});
        await browserContext.close();
      }
    }
  }
  const accounts=[];
  while(accounts.length<100){
    accounts.push(...await Promise.all(Array.from({length:Math.min(10,100-accounts.length)},()=>createAccount())));
  }
  for(const size of [20,50,100]){
    const start=performance.now();
    const elapsed=await Promise.all(accounts.slice(0,size).map(async account=>{
      const begin=performance.now();
      const result=await request(account);
      assert.equal(result.status,200);
      assert.equal((await result.json()).inserted,1);
      return performance.now()-begin;
    }));
    elapsed.sort((a,b)=>a-b);
    const p95=elapsed[Math.ceil(.95*size)-1];
    console.log(`${size}/${size} students accepted; wall ${Math.round(performance.now()-start)} ms, p95 ${Math.round(p95)} ms`);
  }
  await q('delete from active_learning_batches_v2 where student_id=any($1::uuid[])',[accounts.map(account=>account.id)]);
  // Disjoint cohorts run the same three real 30-second rounds in parallel.
  // The first learner in each cohort misses a round and reconnects with a queue.
  const cohorts=[accounts.slice(0,13),accounts.slice(13,33),accounts.slice(33,73)];
  await q("update active_learning_v2_pilot_windows set starts_at=now()-interval '5 minutes' where student_id=any($1::uuid[])",
    [cohorts.flat().map(account=>account.id)]);
  const begin=Date.now();
  await Promise.all(cohorts.map(async cohort=>{
    const classId=randomUUID();
    await q('insert into classes(id,class_name) values($1,$2)',[classId,`Synthetic ${cohort.length}`]);
    await q(`insert into student_class_memberships(student_id,class_id,started_at)
      select id,$2,now()-interval '5 minutes' from unnest($1::uuid[]) as id`,
      [cohort.map(account=>account.id),classId]);
    const responses=[];
    async function send(account,batch,status=200,inserted=batch.intervals.length){
      const t=performance.now();
      const response=await submit(account,batch);
      responses.push({status:response.status,ms:performance.now()-t});
      assert.equal(response.status,status);
      if(status===200)assert.equal((await response.json()).inserted,inserted);
      return response;
    }
    const offline=cohort[0], maxBatch=cohort[1];
    const backlogged=Array.from({length:9},(_,index)=>timingBatch(begin-25000+index*1000));
    await Promise.all(cohort.map(account=>send(account,timingBatch(begin-2000))));
    await delay(Math.max(0,begin+30000-Date.now()));
    await Promise.all(cohort.slice(1).map(account=>send(account,timingBatch(begin+28000))));
    await delay(Math.max(0,begin+60000-Date.now()));
    await Promise.all(cohort.slice(1).map(async account=>{
      const batch=account===maxBatch?timingBatch(begin+45000,120,100):timingBatch(begin+58000);
      await send(account,batch);
      await send(account,batch,200,0);
    }));
    // Concurrent requests from two clients share one account's burst. Use
    // status rather than dispatch order to identify the queued retry.
    const attempted=await Promise.all(backlogged.map(async batch=>{
      const t=performance.now();
      const result=await submit(offline,batch);
      responses.push({status:result.status,ms:performance.now()-t});
      assert.ok(result.status===200||result.status===429);
      if(result.status===200)assert.equal((await result.json()).inserted,1);
      return {batch,result};
    }));
    const denied=attempted.filter(({result})=>result.status===429);
    assert.equal(denied.length,1);
    await delay(Number(denied[0].result.headers.get('Retry-After'))*1000);
    await send(offline,denied[0].batch);
    // Recover the skipped periodic interval after another refill.
    await delay(5000);
    await send(offline,timingBatch(begin+28000));
    const verified=await Promise.all(cohort.map(async account=>{
      const rows=await account.client.rpc('active_learning_v2_segments',{
        p_from:new Date(begin-30000).toISOString(),p_to:new Date().toISOString(),p_student:account.id
      });
      assert.equal(rows.error,null);
      assert.ok(rows.data.every(row=>row.class_id===classId));
      const actual=rows.data.reduce((ms,row)=>ms+Date.parse(row.ended_at)-Date.parse(row.started_at),0);
      const expected=account===offline?11000:account===maxBatch?14000:3000;
      assert.equal(actual,expected);
      return actual;
    }));
    const persisted=await q('select count(*)::integer as count from active_learning_intervals_v2 where student_id=any($1::uuid[]) and started_at>=to_timestamp($2/1000.0)',
      [cohort.map(account=>account.id),begin-30000]);
    assert.equal(persisted.rows[0].count,11+122+3*(cohort.length-2));
    const sorted=responses.map(r=>r.ms).sort((a,b)=>a-b);
    const percentile=p=>Math.round(sorted[Math.ceil(p*sorted.length)-1]);
    console.log(JSON.stringify({cohort:cohort.length,requests:responses.length,accepted:responses.filter(r=>r.status===200).length,
      limited:denied.length,unexpected:0,p50Ms:percentile(.50),p95Ms:percentile(.95),
      intervalRowsInWindow:persisted.rows[0].count,creditedMs:verified.reduce((sum,value)=>sum+value,0)}));
  }));

  const disabledEntrypoint=new URL('../functions/active-learning-ingest/index.ts',import.meta.url).href;
  const disabledURL='http://127.0.0.1:8002';
  const off=launch('Disabled Deno timing Edge',deno,['eval',
    `const serve = Deno.serve; Deno.serve = handler => serve({hostname:'127.0.0.1',port:8002},handler); await import(${JSON.stringify(disabledEntrypoint)});`],
    {...edgeEnv,ACTIVE_LEARNING_V2_ENABLED:'false'});
  await waitHTTP(off,disabledURL,{method:'OPTIONS'});
  const disabledRequest=timingBatch();
  const denied=await fetch(disabledURL,{
    method:'POST',headers:{Authorization:`Bearer ${limited.token}`,'Content-Type':'application/json'},
    body:JSON.stringify({expectedUserId:limited.id,batch:disabledRequest})
  });
  assert.equal(denied.status,503);
  assert.equal((await denied.json()).code,'tracking_disabled');
  assert.equal((await q('select count(*) from active_learning_batches_v2 where batch_id=$1',[disabledRequest.id])).rows[0].count,'0');
  console.log('Disabled Edge gate denied an authenticated submission without persisting credit.');

} finally {
  await browser?.close();
  web?.server.close();
  for(const child of children.reverse())child.kill();
  gateway?.close();
  gateway?.closeAllConnections();
  await pool.end();
}
