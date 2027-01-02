import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {spawn, execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {chromium} from 'playwright';
import {createClient} from '../../src/vendor/supabase-2.117.3.js';
import {loadVocabularyTeacherData} from '../../src/vocabulary/teacher-data.js';
import {unitCheckFor} from '../../content/vocabulary/checks/index.js';
import {trackVocabularyEvent} from '../../src/vocabulary/tracking.js';
import {publishMeritCoverage} from '../../scripts/publish-merit-coverage.mjs';
import {glossInContextMarking,typeInPassageMarking} from '../../supabase/functions/_shared/vocabulary-stage-marking.js';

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
// Only the disposable database owner can start a cutover. Application sessions
// below exercise the real authenticated mission and adaptive entry points.
function ownerSql(sql) {
  assert.match(process.env.DB_URL ?? '', /@127\.0\.0\.1:54322\/postgres$/);
  return execFileSync('psql', [process.env.DB_URL, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8' }).trim();
}


test('real authenticated adaptive pilot',{timeout:240000},async t=>{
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
  const terms=await checked(admin.from('vocabulary_unit_occurrences').select('occurrence_id,sense_id,vocabulary_items(term,senses)').eq('unit_number',4),'catalogue');
  const catalogue=new Map(terms.map(r=>[r.occurrence_id,r]));

  // The proxy forwards to real Auth, PostgREST and the unchanged Deno handlers.
  // The browser never receives the service-role credential.
  let interruption;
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
        if(route==='vocabulary-attempt-action'&&interruption?.armed&&response.ok){
          interruption.armed=false;
          interruption.attemptId=JSON.parse(Buffer.concat(payload)).attemptId;
          interruption.resolve();
          return; // Simulate losing the response after the real database commit.
        }
        const type=response.headers.get('content-type');
        res.writeHead(response.status,type?{'content-type':type}:{});
        return res.end(Buffer.from(await response.arrayBuffer()));
      }
      if(url.pathname==='/src/config.js')return res.writeHead(200,{'content-type':'text/javascript'}).end('export const getSupabaseConfig=()=>({url:location.origin,publishableKey:'+JSON.stringify(anon)+'});');
      if(url.pathname==='/fixture.html')return res.writeHead(200,{'content-type':'text/html'}).end('<meta charset="utf-8"><main id="fixture"></main>');
      if(url.pathname==='/notification-centre-fixture.html')return res.writeHead(200,{'content-type':'text/html'}).end('<meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/home-skills.css"><link rel="stylesheet" href="/homework.css"><main id="app"></main><script type="module" src="/src/app.js"></script>');
      const file=resolve(root,'.'+url.pathname);
      if(!file.startsWith(root+sep)||(!file.endsWith('.js')&&!file.endsWith('.css')&&url.pathname!=='/vocabulary-battles.html'))return res.writeHead(404).end();
      res.writeHead(200,{'content-type':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript'});
      res.end(await readFile(file));
    }catch(error){if(!res.headersSent)res.writeHead(502);res.end(String(error));}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  async function session(name,pathway='meaning'){
    const page=await browser.newPage();
    await page.route('**/*', route => new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
    page.on('console', msg=>{if(msg.type()==='error')console.error(name,msg.text());});
    await page.goto(origin+'/fixture.html');
    const configure=()=>page.evaluate(async ({anon,email,password,pathway})=>{
      const {createClient}=await import('/src/vendor/supabase-2.117.3.js');
      const {createAdaptiveJourney}=await import('/src/vocabulary/adaptive-journey.js');
      const {submitVocabularyAttempt}=await import('/src/vocabulary/data.js');
      const client=createClient(location.origin,anon);
      const current=await client.auth.getSession();
      const {data,error}=current.data.session ? {data:{user:current.data.session.user}} : await client.auth.signInWithPassword({email,password});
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
    await configure();
    return {page,configure};
  }
  async function authenticated(name){
    const client=createClient(origin,anon,{auth:{persistSession:false,autoRefreshToken:false}});
    await checked(client.auth.signInWithPassword({email:profiles[name].email,password}),'sign in '+name);
    return client;
  }
  async function invoke(name,fn,body){
    return (await authenticated(name)).functions.invoke(fn,{body});
  }
  // Exercise the ordinary prefetched catalogue branches through the real Edge
  // handler without creating progress or changing the later XP fixtures.
  const previewClient=await authenticated('teacher');
  const contexts=await checked(admin.from('vocabulary_contexts')
    .select('context_id,occurrence_id,context_type,accepted_answers').eq('status','live'),'preview contexts');
  const {assertContextQuestionMatchesContextType}=await import('../../supabase/functions/vocabulary-attempt-action/validation.js');
  const usableContext=contexts.find(row=>{
    if(!catalogue.has(row.occurrence_id)||!Array.isArray(row.accepted_answers)||typeof row.accepted_answers[0]!=='string')return false;
    try{assertContextQuestionMatchesContextType(row.context_type,'type_missing_word');return true;}catch{return false;}
  });
  assert.ok(usableContext,'published context fixture');
  const contextBody={preview:true,contentSource:'context',questionType:'type_missing_word',
    occurrenceId:usableContext.occurrence_id,contextId:usableContext.context_id,rawAnswer:usableContext.accepted_answers[0]};
  const contextResult=await checked(previewClient.functions.invoke('vocabulary-attempt-action',{body:contextBody}),'ordinary context preview');
  assert.equal(contextResult.correct,true);
  const unrelated=terms.find(row=>row.occurrence_id!==usableContext.occurrence_id);
  assert.equal((await previewClient.functions.invoke('vocabulary-attempt-action',{body:{...contextBody,occurrenceId:unrelated.occurrence_id}})).error?.context?.status,400);
  const activities=await checked(admin.from('vocabulary_unit_activities').select('activity_content_id,activity_data')
    .eq('unit_number',4).eq('content_type','phrase_set').eq('status','live'),'preview activities');
  const occurrences=await checked(admin.from('vocabulary_unit_occurrences').select('occurrence_id,vocabulary_id')
    .eq('unit_number',4).eq('status','live').eq('active',true),'preview targets');
  const phrase=activities.find(row=>typeof row.activity_data?.equivalentPhrase==='string'&&row.activity_data.equivalentPhrase.trim()
    &&occurrences.some(o=>row.activity_data.linkedVocabularyIds?.includes(o.vocabulary_id)
      &&(!row.activity_data.primaryEvidenceTargetId||row.activity_data.primaryEvidenceTargetId===o.vocabulary_id)));
  assert.ok(phrase,'published phrase fixture');
  const target=occurrences.find(o=>phrase.activity_data.linkedVocabularyIds.includes(o.vocabulary_id)
    &&(!phrase.activity_data.primaryEvidenceTargetId||phrase.activity_data.primaryEvidenceTargetId===o.vocabulary_id));
  const phraseResult=await checked(previewClient.functions.invoke('vocabulary-attempt-action',{body:{
    preview:true,contentSource:'unit_activity',questionType:'phrase_match',occurrenceId:target.occurrence_id,
    activityContentId:phrase.activity_content_id,rawAnswer:phrase.activity_data.equivalentPhrase
  }}),'ordinary unit activity preview');
  assert.equal(phraseResult.correct,true);

  const disabled=await authenticated('outside');
  assert.equal(await checked(disabled.rpc('vocabulary_xp_student_activity'),'disabled ledger'),null);
  const disabledWallet=await checked(disabled.functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}}),'disabled wallet RPC');
  assert.equal(disabledWallet.verifiedLifetimeXp,0);
  assert.equal(disabledWallet.available,0);
  assert.equal(disabledWallet.entitlement,undefined);
  const disabledAdmin=await authenticated('administrator');
  const disabledAudit=await checked(disabledAdmin.functions.invoke('vocabulary-reward-cohort-audit',{body:{page:0}}),'disabled cohort audit');
  assert.equal(disabledAudit.summary.ledger.students,0);
  assert.equal(ownerSql('select count(*) from vocabulary_xp_private.writer_boundaries where started_at is not null'),'0');

  ownerSql(`select vocabulary_xp_private.set_pilot_enabled(true,'Disposable fixture');
    select vocabulary_xp_private.set_pilot_account('${profiles.interrupted.id}',true,'Disposable fixture');
    select vocabulary_xp_private.start_empty_cutover('${profiles.interrupted.id}');`);
  await checked(admin.from('vocabulary_adaptive_pilot').update({enabled:true}).eq('unit_number',4),'enable isolated routes');
  for (const pathway of ['meaning','context']) {
    const blocked=await invoke('strong','vocabulary-adaptive-action',{action:'start',pathway,setNumber:1});
    assert.equal(blocked.error?.context?.status,409);
    assert.equal((await blocked.error.context.json()).reason,'wallet_opening_required');
    const {page}=await session('strong',pathway);
    await page.evaluate(()=>window.startJourney());
    await page.getByRole('status').filter({hasText:'Your challenge needs to be set up'}).waitFor();
    assert.equal(await page.evaluate(()=>window.outcome),null);
    assert.equal(await page.getByRole('button',{name:'Reconnect'}).isVisible(),true);
    await page.close();
  }
  assert.equal(ownerSql(`select count(*) from public.vocabulary_adaptive_challenges where student_id='${profiles.strong.id}';`),'0');
  assert.equal(ownerSql(`select count(*) from public.vocabulary_mission_starts where student_id='${profiles.strong.id}';`),'0');
  // All accelerated fixtures must have a durable opening before issuance.
  for(const name of eligible.filter(name=>name!=='interrupted')){
    const client=await authenticated(name);
    const wallet=await checked(client.functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}}),'fixture opening '+name);
    ownerSql(`select vocabulary_xp_private.start_legacy_cutover('${profiles[name].id}',${wallet.verifiedLifetimeXp},${wallet.spent},'Disposable pre-issuance fixture');`);
  }

  // Open the same untouched Set through both entry points concurrently.
  const racingStudent=await authenticated('revoked');
  const [standardStart,adaptiveStart]=await Promise.all([
    racingStudent.rpc('start_vocabulary_mission',{
      p_unit_number:4,p_mission_kind:'pathway',p_pathway_id:'context',p_pathway_stage:'recognise',
      p_mission_phase:'stage',p_set_progression:true,p_set_number:1
    }),
    racingStudent.functions.invoke('vocabulary-adaptive-action',{
      body:{action:'start',pathway:'context',setNumber:1}
    })
  ]);
  assert.ifError(adaptiveStart.error);
  if (adaptiveStart.data.route==='accelerated') {
    assert.match(standardStart.error?.message ?? '',/adaptive challenge/i);
  } else {
    assert.ifError(standardStart.error);
    assert.equal(standardStart.data.set_number,1);
    assert.equal(adaptiveStart.data.route,'standard');
    assert.match(adaptiveStart.data.reason,/^existing_standard_(set|mission)$/);
  }
  const competingStarts=ownerSql(`select
    (select count(*) from vocabulary_adaptive_challenges where student_id='${profiles.revoked.id}'
      and unit_number=4 and pathway_id='context' and set_number=1)+
    (select count(*) from vocabulary_mission_starts where student_id='${profiles.revoked.id}'
      and unit_number=4 and pathway_id='context' and set_number=1);`);
  assert.equal(competingStarts,'1','Only the winning route can record a start');
  console.log('Concurrent standard and adaptive starts recorded exactly one route');

  const homeworkTeacher = await authenticated('teacher');
  const homeworkStudent = await authenticated('interrupted');
  const homeworkOutside = await authenticated('outside');
  const due = new Date(Date.now() + 3600000).toISOString();
  const assignment = {
    p_request: crypto.randomUUID(), p_class: inClass, p_title: 'Unit 4 recall',
    p_instructions: 'Finish one verified mission.', p_unit: 4, p_pathway: 'context', p_target: 1,
    p_due: due, p_students: [profiles.interrupted.id]
  };
  const anonymous = createClient(origin,anon,{auth:{persistSession:false}});
  assert.ok((await anonymous.rpc('homework_read')).error);
  assert.ok((await homeworkStudent.rpc('homework_publish', assignment)).error);
  assert.ok((await homeworkTeacher.rpc('homework_publish', {...assignment,p_class:outside})).error);
  assert.ok((await homeworkTeacher.rpc('homework_publish', {...assignment,p_students:[profiles.outside.id]})).error);
  const homeworkId = await checked(homeworkTeacher.rpc('homework_publish', assignment), 'publish homework');
  assert.equal(await checked(homeworkTeacher.rpc('homework_publish', assignment), 'retry publish'), homeworkId);
  const classHomeworkId = await checked(homeworkTeacher.rpc('homework_publish', {
    ...assignment, p_request:crypto.randomUUID(), p_title:'Standard pathway', p_pathway:'meaning', p_students:null
  }), 'publish whole-class homework');
  const readHomework = (client,id) => checked(client.rpc('homework_read',{p_assignment:id}), 'read homework');
  assert.deepEqual(await readHomework(homeworkOutside,homeworkId),[]);
  assert.ok((await homeworkStudent.rpc('homework_manage',{p_id:homeworkId,p_action:'cancel'})).error);
  assert.ok((await homeworkStudent.from('homework_recipients').select('student_id')).error);
  assert.equal((await readHomework(homeworkStudent,homeworkId))[0].students[0].status,'not_started');
  assert.equal((await readHomework(homeworkTeacher,classHomeworkId))[0].summary.assigned,eligible.length+1);
  const {page: teacherHomeworkPage} = await session('teacher');
  await teacherHomeworkPage.evaluate(async ({anon}) => {
    const {createClient} = await import('/src/vendor/supabase-2.117.3.js');
    const {openHomework} = await import('/src/homework/centre.js');
    await openHomework({mount:document.querySelector('#fixture'),client:createClient(location.origin,anon),staff:true,onBack(){}});
  },{anon});
  await teacherHomeworkPage.addStyleTag({path:resolve(root,'homework.css')});
  await teacherHomeworkPage.getByRole('button',{name:'Create homework'}).click();
  for (const width of [1280,820,390]) {
    await teacherHomeworkPage.setViewportSize({width,height:900});
    const recipient = teacherHomeworkPage.getByRole('radio',{name:'Entire class'});
    const choice = teacherHomeworkPage.locator('label.hw-check').filter({has:recipient});
    const radioBounds = await recipient.boundingBox();
    const choiceBounds = await choice.boundingBox();
    assert.ok(radioBounds && choiceBounds);
    assert.ok(radioBounds.width <= 24 && radioBounds.x - choiceBounds.x < 24,
      'Recipient control stays next to the label start');
    assert.ok(await teacherHomeworkPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Assignment form fits the viewport');
  }
  await teacherHomeworkPage.setViewportSize({width:1280,height:900});
  await teacherHomeworkPage.getByLabel('Title').fill('Browser-published homework');
  await teacherHomeworkPage.locator('input[name=class][value="'+inClass+'"]').check();
  await teacherHomeworkPage.getByLabel('Selected students').check();
  await teacherHomeworkPage.getByRole('button',{name:'Choose students',exact:true}).click();
  await teacherHomeworkPage.getByRole('dialog',{name:'Choose students'}).getByRole('checkbox',{name:'interrupted',exact:true}).check();
  await teacherHomeworkPage.getByRole('button',{name:'Done',exact:true}).click();
  await teacherHomeworkPage.locator('select[name=unit]').selectOption('4');
  await teacherHomeworkPage.locator('select[name=pathway]').selectOption('context');
  await teacherHomeworkPage.getByLabel('Deadline (China time)').fill(
    new Date(Date.parse(due)+8*3600000).toISOString().slice(0,16));
  await teacherHomeworkPage.getByRole('button',{name:'Preview',exact:true}).click();
  await teacherHomeworkPage.getByRole('button',{name:'Publish homework'}).click();
  await teacherHomeworkPage.getByRole('heading',{name:'Browser-published homework'}).waitFor();
  await teacherHomeworkPage.getByRole('button',{name:'1 not started'}).click();
  assert.equal(await teacherHomeworkPage.getByRole('rowheader',{name:'interrupted'}).count(),1);
  await teacherHomeworkPage.close();
  for (const viewport of [{width:1280,height:800},{width:820,height:1180},{width:390,height:844}]) {
    const {page} = await session('interrupted');
    await page.setViewportSize(viewport);
    await page.addStyleTag({path:resolve(root,'homework.css')});
    await page.evaluate(async ({anon}) => {
      const {createClient} = await import('/src/vendor/supabase-2.117.3.js');
      const {openHomework} = await import('/src/homework/centre.js');
      await openHomework({mount:document.querySelector('#fixture'),client:createClient(location.origin,anon),staff:false,onBack(){}});
    },{anon});
    await page.getByRole('heading',{name:'Browser-published homework'}).waitFor();
    const card = page.locator('article').filter({hasText:'Unit 4 recall'});
    assert.match(await card.getByRole('link',{name:'Start homework',exact:true}).getAttribute('href'),/^\.\/vocabulary\.html\?unit=4&pathway=context&homework=[0-9a-f-]{36}$/i);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    await page.close();
  }

  async function submit(page,name,pathway,stage,position,value,beforeClick,setNumber=1){
    const selector=page.locator('[data-challenge-progress]');
    await selector.waitFor();
    try{
      await page.getByText(new RegExp('^'+(stage==='recall'?'Recall':'Mastery')+' · '+position+' of 10')).waitFor({timeout:10000});
    }catch(error){
      // Report the visible journey state and the learner's authoritative rows so a stalled step is diagnosable from CI logs.
      const screen=await page.evaluate(()=>({progress:document.querySelector('[data-challenge-progress]')?.textContent,
        status:document.querySelector('[role="status"]')?.textContent,outcome:window.outcome}));
      const challenges=await admin.from('vocabulary_adaptive_challenges').select('*').eq('student_id',profiles[name].id);
      const attempts=await admin.from('vocabulary_adaptive_attempts').select('*').eq('student_id',profiles[name].id);
      throw new Error(`${name} ${pathway} ${stage} ${position}: ${error.message}\n`+JSON.stringify({screen,challenges:challenges.data??challenges.error,
        attempts:(attempts.data??[]).map(({raw_answer,...row})=>row),attemptsError:attempts.error},null,1).slice(0,12000));
    }
    const assignments=await checked(admin.from('vocabulary_adaptive_assignments').select('occurrence_id,context_id,vocabulary_adaptive_challenges!inner(student_id,pathway_id,set_number)').eq('stage',stage).eq('position',position).eq('vocabulary_adaptive_challenges.student_id',profiles[name].id).eq('vocabulary_adaptive_challenges.pathway_id',pathway).eq('vocabulary_adaptive_challenges.set_number',setNumber).single(),'issued control');
    const target=catalogue.get(assignments.occurrence_id);
    const item=target.vocabulary_items;
    const sense=item.senses.find(s=>s.senseId===target.sense_id);
    const marker=pathway==='meaning'?glossInContextMarking:typeInPassageMarking;
    const answer=stage==='recall'?item.term:marker({item,sense,contextRow:assignments}).acceptedAnswers[0];
    await page.getByRole('textbox',{name:'Type your answer'}).fill(value??answer);
    beforeClick?.();
    await page.getByRole('button',{name:'Check answer'}).click();
  }
  // Real Auth, database and Battle Edge handler in the disposable stack.
  const battleA=await authenticated('developing');
  const battleB=await authenticated('strong');
  const battleOutside=await authenticated('outside');
  const battleTeacher=await authenticated('teacher');
  const battleCall=(client,action,fields={})=>client.functions.invoke('vocabulary-battles',{body:{action,...fields}});
  const challenge=async()=> (await checked(battleCall(battleA,'challenge',{
    classId:inClass,opponentId:profiles.strong.id,unitNumber:4
  }),'create Battle invitation')).id;
  const record=async id=>await checked(admin.from('vocabulary_battles').select('status').eq('id',id).single(),'Battle state');
  const {page:missionPage}=await session('strong');
  await missionPage.evaluate(()=>window.startJourney());
  const prompt=missionPage.getByText(/^Recall · 1 of 10 · Set 1/);
  await prompt.waitFor();
  const initialPoll=missionPage.waitForResponse(r=>r.url().endsWith('/functions/v1/vocabulary-battles'));
  await missionPage.evaluate(async ({anon})=>{
    const {createClient}=await import('/src/vendor/supabase-2.117.3.js');
    const {startBattleInvitations}=await import('/src/vocabulary/battle-invitations.js');
    const client=createClient(location.origin,anon);
    window.stopBattleFixture=startBattleInvitations(client,{id:(await client.auth.getUser()).data.user.id,role:'student',active:true});
  },{anon});
  assert.deepEqual((await (await initialPoll).json()).invitations,[]);
  const invitation=missionPage.getByRole('button',{name:'Accept challenge'});
  const missionUrl=missionPage.url();
  const learningState=()=>ownerSql(`select jsonb_build_array(
    (select jsonb_agg(to_jsonb(w) order by student_id) from public.vocabulary_reward_wallets w where student_id in ('${profiles.strong.id}','${profiles.developing.id}')),
    (select count(*) from public.vocabulary_merit_awards where student_id in ('${profiles.strong.id}','${profiles.developing.id}')),
    (select count(*) from public.vocabulary_missions where student_id in ('${profiles.strong.id}','${profiles.developing.id}')),
    (select count(*) from public.vocabulary_adaptive_attempts where student_id in ('${profiles.strong.id}','${profiles.developing.id}')));`);
  const originalLearning=learningState();
  const first=await challenge();
  await invitation.waitFor({timeout:20000}); // A real timer poll, with no navigation or refresh.
  assert.deepEqual((await checked(battleCall(battleOutside,'incoming'),'outside inbox')).invitations,[]);
  assert.equal((await battleCall(battleOutside,'accept',{battleId:first})).error?.context?.status,403);
  assert.equal((await battleCall(battleTeacher,'incoming')).error?.context?.status,403);
  assert.equal((await battleCall(battleTeacher,'decline',{battleId:first})).error?.context?.status,403);
  const inactive=await authenticated('revoked');
  await checked(admin.from('profiles').update({active:false}).eq('id',profiles.revoked.id),'deactivate disposable learner');
  try {
    assert.equal((await battleCall(inactive,'incoming')).error?.context?.status,403);
    assert.equal((await battleCall(inactive,'accept',{battleId:first})).error?.context?.status,403);
  } finally {
    await checked(admin.from('profiles').update({active:true}).eq('id',profiles.revoked.id),'restore disposable learner');
  }
  const expiredAuth=await fetch(origin+'/functions/v1/vocabulary-battles',{
    method:'POST',headers:{Authorization:'Bearer expired-fixture-token','Content-Type':'application/json'},
    body:JSON.stringify({action:'incoming'})
  });
  assert.equal(expiredAuth.status,401);
  await missionPage.evaluate(()=>{window.savedBattleOpen=window.open;window.open=()=>null;});
  await invitation.click();
  await missionPage.getByText('Allow pop-ups to accept without leaving your practice.').waitFor();
  assert.equal((await record(first)).status,'pending');
  await missionPage.evaluate(()=>{window.open=window.savedBattleOpen;});
  await missionPage.getByRole('button',{name:'Dismiss',exact:true}).click();
  await invitation.waitFor({state:'hidden'});
  assert.equal((await record(first)).status,'pending');
  await checked(battleCall(battleA,'cancel',{battleId:first}),'cancel dismissed fixture');
  const refreshInbox=()=>missionPage.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  const declined=await challenge();
  await refreshInbox();
  await missionPage.getByRole('button',{name:'Decline',exact:true}).click();
  await invitation.waitFor({state:'hidden'});
  assert.equal((await record(declined)).status,'declined');
  const expired=await challenge();
  await refreshInbox();
  await invitation.waitFor();
  await checked(admin.from('vocabulary_battles').update({expires_at:new Date(Date.now()-1000).toISOString()})
    .eq('id',expired),'expire disposable invitation');
  await refreshInbox();
  await invitation.waitFor({state:'hidden'});
  assert.equal((await battleCall(battleB,'accept',{battleId:expired})).error?.context?.status,409);

  const accepted=await challenge();
  await refreshInbox();
  await invitation.waitFor();
  let acceptRequests=0;
  let confirmCommit;
  const committed=new Promise(resolve=>{confirmCommit=resolve;});
  let dropResponse;
  const releaseResponse=new Promise(resolve=>{dropResponse=resolve;});
  await missionPage.route('**/functions/v1/vocabulary-battles',async route=>{
    const request=route.request();
    if(request.method()!=='POST'||request.postDataJSON()?.action!=='accept')return route.fallback();
    acceptRequests++;
    const response=await route.fetch();
    confirmCommit(response.status());
    await releaseResponse;
    await route.abort('connectionreset'); // The authoritative accept committed, but its response was lost.
  });
  const popup=missionPage.waitForEvent('popup');
  await invitation.click();
  try {
    assert.equal(await committed,200);
    await invitation.evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    assert.equal(acceptRequests,1);
  } finally {
    dropResponse();
  }
  const arena=await popup;
  await arena.waitForURL(origin+'/vocabulary-battles.html?invite='+accepted);
  await arena.getByRole('heading',{name:'Ready for the showdown?'}).waitFor({timeout:15000});
  assert.equal(missionPage.url(),missionUrl);
  await prompt.waitFor({state:'attached'});
  // A lost acknowledgement is recoverable without changing the original match.
  const beforeRetry=await checked(admin.from('vocabulary_battles').select('id,status,expires_at,starts_at,challenger_ready_at,opponent_ready_at').eq('id',accepted).single(),'state before acceptance retry');
  const battleAcceptanceRetry=await checked(battleCall(battleB,'accept',{battleId:accepted}),'idempotent acceptance retry');
  assert.equal(battleAcceptanceRetry.match.id,accepted);
  assert.equal(battleAcceptanceRetry.match.status,'accepted');
  assert.equal(battleAcceptanceRetry.match.question,null);
  assert.deepEqual(await checked(admin.from('vocabulary_battles').select('id,status,expires_at,starts_at,challenger_ready_at,opponent_ready_at').eq('id',accepted).single(),'state after acceptance retry'),beforeRetry);
  assert.equal((await battleCall(battleA,'accept',{battleId:accepted})).error?.context?.status,403);
  assert.equal((await battleCall(battleOutside,'accept',{battleId:accepted})).error?.context?.status,403);
  assert.deepEqual((await checked(battleCall(battleB,'incoming'),'accepted invitation absent')).invitations,[]);

  const readyResponse=arena.waitForResponse(r=>r.url().endsWith('/functions/v1/vocabulary-battles')
    &&r.request().postDataJSON()?.action==='ready');
  await arena.getByRole('button',{name:/I.M READY/}).click();
  assert.equal((await readyResponse).ok(),true);
  await checked(battleCall(battleA,'ready',{battleId:accepted}),'challenger enters ready room');
  const match=await checked(battleCall(battleA,'status',{battleId:accepted}),'start Battle countdown');
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(match.startsAt)-match.serverNow)+200));
  await Promise.all([battleA,battleB].map(async client=>{
    for(let index=0;index<match.total;index++){
      await checked(battleCall(client,'answer',{battleId:accepted,index,choice:0}),'answer Battle question');
    }
  }));
  for(const client of [battleA,battleB]){
    const result=await checked(battleCall(client,'status',{battleId:accepted}),'completed Battle');
    assert.equal(result.finished,true);
    assert.equal(result.answered,match.total);
    assert.equal(result.opponentAnswered,match.total);
  }
  assert.equal(learningState(),originalLearning,'Battle leaves both learners’ XP, merits, missions and attempts intact');
  await arena.close();
  await prompt.waitFor({state:'visible'});
  await missionPage.evaluate(()=>window.stopBattleFixture());
  await missionPage.close();
  console.log('Authenticated Battle invitation: live mission notification, popup and blocked popup, lost accept response recovery, dismiss, decline, expiry, teacher and learner scope, duplicate acceptance, both players completed.');

  for(const [name,pathway,wrongStage,wrongAt] of [
    ['strong','meaning'],['interrupted','context'],['developing','meaning','recall',1],
    ['inconsistent','context','mastery',3],['incorrect','context','recall',1]
  ]){
    const {page,configure}=await session(name,pathway);
    await page.evaluate(()=>window.startJourney());
    assert.equal(await page.getByRole('button',{name:'Reconnect'}).count(),0);
    let sent=0;
    for(const stage of ['recall','mastery']){
      for(let pos=1;pos<=10;pos++){
        const interrupt=name==='interrupted'&&stage==='recall'&&pos===4;
        let committed;
        await submit(page,name,pathway,stage,pos,stage===wrongStage&&pos===wrongAt?'definitely incorrect':undefined,
          interrupt ? () => { committed=new Promise(resolve=>{interruption={armed:true,resolve};}); } : undefined);
        sent++;
        if(stage===wrongStage&&pos===wrongAt)break;
        if(interrupt){
          const deadline=AbortSignal.timeout(10000);
          await Promise.race([committed,new Promise((_,reject)=>deadline.addEventListener('abort',()=>reject(new Error('Interrupted attempt did not commit')), {once:true}))]);
          const saved=await page.evaluate(id=>JSON.parse(localStorage.getItem('vocabulary-adaptive:v1:'+id+':context:1')),profiles[name].id);
          assert.equal(saved.attemptId,interruption.attemptId);
          const evidence=await checked(admin.from('vocabulary_adaptive_attempts').select('attempt_id').eq('attempt_id',saved.attemptId),'interrupted committed evidence');
          assert.equal(evidence.length,1);
          await page.reload();
          await configure();
          await page.evaluate(()=>window.startJourney());
          await page.getByText(/^Recall · 5 of 10/).waitFor({timeout:10000});
          const duplicate=await checked(invoke(name,'vocabulary-attempt-action',saved),'retry of persisted attempt');
          assert.equal(duplicate.duplicate,true);
          const after=await checked(admin.from('vocabulary_adaptive_attempts').select('attempt_id').eq('attempt_id',saved.attemptId),'post-retry evidence');
          assert.equal(after.length,1);
        }
      }
      if(stage===wrongStage)break;
    }
    const expected=wrongStage?'standard':'mastered';
    await page.waitForFunction(x=>window.outcome===x,expected,{timeout:10000});
    const completion=await checked(admin.from('vocabulary_adaptive_completions').select('set_number').eq('student_id',profiles[name].id),'completion '+name);
    assert.equal(completion.length,wrongStage?0:1,name);
    if(wrongStage){
      const fallback=await checked((await authenticated(name)).rpc('start_vocabulary_mission',{
        p_unit_number:4,p_mission_kind:'pathway',p_pathway_id:pathway,p_pathway_stage:'recognise',
        p_mission_phase:'stage',p_set_progression:true,p_set_number:1
      }),'supported standard restart for '+name);
      assert.equal(fallback.set_number,1);
    }else{
      assert.equal(sent,20);
      await page.evaluate(()=>window.startJourney(2));
      await page.getByText(/^Recall · 1 of 10 · Set 2/).waitFor({timeout:10000});
    }
    if(name==='strong'){
      await page.evaluate(async()=>{
        const root=document.querySelector('#fixture');root.id='vocabularyApp';
        root.innerHTML='<section data-unit-number="4"><div class="vocab-pathways"></div></section>';
        await import('/src/vocabulary/unit-check-controller.js');
      });
      await page.getByRole('button',{name:/start.*check/i}).click();
      for(const [index] of unitCheckFor(4).forms.A.questions.entries()){
        const input=page.locator('[data-unit-check-answer]');
        if(await input.first().getAttribute('type')==='radio') await input.first().check();
        else await input.fill('synthetic answer');
        if(index<9)await page.getByRole('button',{name:/^next/i}).click();
      }
      await page.getByRole('button',{name:/submit/i}).click();
      await page.locator('.vocab-unit-check-result').waitFor({timeout:10000});
      const checks=await checked(admin.from('vocabulary_unit_check_attempts').select('form_id,max_score').eq('student_id',profiles.strong.id),'authenticated unit check record');
      assert.deepEqual(checks,[{form_id:'A',max_score:10}]);
    }
    console.log(name,pathway,expected,sent+' submitted prompts');
    await page.close();
  }
  for(const name of ['revoked','unenrolled']){
    const {page}=await session(name);
    await page.evaluate(()=>window.startJourney());
    if(name==='revoked'){
      await checked(admin.from('vocabulary_adaptive_pilot_enrollment').delete().eq('student_id',profiles[name].id).eq('pathway_id','meaning'),'revoke synthetic enrollment');
      await page.evaluate(()=>window.startJourney());
    }
    await page.waitForFunction(()=>window.outcome==='standard',null,{timeout:10000});
    console.log(name,'standard route');
    await page.close();
  }
  const {page:appPage}=await session('interrupted','meaning');
  await appPage.evaluate(async()=>{
    document.querySelector('#fixture').id='vocabularyApp';
    await import('/src/vocabulary/app.js');
  });
  await appPage.locator('[data-action="open-unit"][data-unit="4"]').click({timeout:15000});
  await appPage.locator('[data-action="open-pathway"][data-pathway="meaning"]').click({timeout:15000});
  await appPage.locator('[data-action="start-recommended"][data-pathway="meaning"]').click({timeout:15000});
  await appPage.getByText(/^Recall · 1 of 10 · Set 1/).waitFor({timeout:15000});
  await appPage.close();
  console.log('production Vocabulary Builder module launched the authenticated Recommended challenge');
  const student=await authenticated('unenrolled');
  const started=await checked(student.rpc('start_vocabulary_mission',{
    p_unit_number:4,p_mission_kind:'pathway',p_pathway_id:'meaning',p_pathway_stage:'recognise',
    p_mission_phase:'stage',p_set_progression:true,p_set_number:1
  }),'standard mission for unenrolled learner');
  assert.equal(started.set_number ?? started.setNumber,1);
  const teacher=await authenticated('teacher');
  await publishMeritCoverage((name,args)=>checked(admin.rpc(name,args),name));
  const readMeritRevision=(revision=null)=>checked(
    teacher.rpc('read_conditional_merit_inputs',{p_all:false,p_revision:revision}),'conditional merit inputs'
  );
  const initialMerits=await readMeritRevision();
  assert.equal(initialMerits.state,'ready');
  assert.ok(initialMerits.inputs.adaptiveCompletions.some(
    row=>row.student_id===profiles.interrupted.id
  ),'verified adaptive completion is included in the conditional read');
  assert.equal((await readMeritRevision(initialMerits.revision)).state,'unchanged');

  await trackVocabularyEvent(student,{event_type:'active_time',active_seconds:60,mode:'practice'});
  const activity=await checked(admin.from('activity_events').select('active_seconds').eq('user_id',profiles.unenrolled.id).eq('event_type','active_time'),'recorded practice time');
  assert.ok(activity.some(e=>e.active_seconds===60));
  const report=await loadVocabularyTeacherData(teacher,{profile:profiles.teacher});
  assert.equal(report.classes.length,1);
  assert.equal(report.classes[0].id ?? report.classes[0].classId,inClass);
  const scoped=await checked(teacher.from('vocabulary_verified_adaptive_evidence').select('student_id,set_number'),'teacher adaptive evidence');
  const completedStudents=new Set([profiles.strong.id,profiles.interrupted.id]);
  assert.deepEqual(new Set(scoped.map(e=>e.student_id)),completedStudents);
  assert.deepEqual(new Set(report.classes[0].adaptiveCompletions.map(e=>e.student_id)),completedStudents);
  assert.equal(report.classes[0].missions.filter(e=>completedStudents.has(e.studentId)).length,0);
  const hidden=await checked(teacher.from('student_class_memberships').select('student_id').eq('student_id',profiles.outside.id),'teacher outside scope');
  assert.deepEqual(hidden,[]);
  assert.ok(report.classes[0].students.every(row=>row.id!==profiles.outside.id));
  const sync=await checked((await authenticated('strong')).functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}}),'verified wallet sync');
  assert.equal(sync.ok,true);
  const replay=await checked((await authenticated('strong')).functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}}),'wallet sync replay');
  assert.equal(replay.verifiedLifetimeXp,sync.verifiedLifetimeXp);
  assert.equal(replay.available,sync.available);
  const meritRows=['unenrolled','strong','developing'].flatMap(name=>['recognise','match','apply'].map(pathway_stage=>({
    mission_id:crypto.randomUUID(),student_id:profiles[name].id,unit_number:4,mission_kind:'pathway',pathway_id:'context',
    pathway_stage,practice_family:'recommended',mission_size:10,score:10,stars:3,best_streak:10,
    completed_at:new Date().toISOString(),outcome:'pass'
  })));
  // Merit evidence follows the real issuance contract: each synthetic mission is first an open server start.
  await db('vocabulary_mission_starts',meritRows.map(({mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage})=>({
    mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage,mission_phase:'stage'
  })));
  await db('vocabulary_missions',meritRows);
  const newMerits=await readMeritRevision(initialMerits.revision);
  assert.equal(newMerits.state,'ready');
  assert.ok(newMerits.inputs.missions.some(row=>row.student_id===profiles.unenrolled.id));
  const batch={expectedActorId:profiles.teacher.id,entries:['strong','developing'].map(name=>({studentId:profiles[name].id,number:1}))};
  const writer=spawn('psql',[process.env.DB_URL,'-XAtq','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','inherit']});
  const writerDone=new Promise((resolve,reject)=>{
    writer.once('error',reject);
    writer.once('exit',code=>code===0?resolve():reject(new Error('Synthetic contention writer failed')));
  });
  const writerLocked=new Promise(resolve=>writer.stdout.on('data',chunk=>{if(String(chunk).includes('fixture_lock'))resolve();}));
  writer.stdin.end("begin; lock table public.vocabulary_missions in row exclusive mode; select 'fixture_lock'; select pg_sleep(4); rollback;");
  await Promise.race([writerLocked,writerDone]);
  const contended=await teacher.functions.invoke('vocabulary-merit-atomic',{body:batch});
  await writerDone;
  assert.equal(contended.error?.context?.status,503);
  const beforeBatch=await checked(admin.from('vocabulary_merit_awards').select('student_id'),'before atomic batch');
  assert.equal(beforeBatch.length,0);
  const batchResult=await checked(teacher.functions.invoke('vocabulary-merit-atomic',{body:batch}),'recover atomic batch');
  assert.equal(batchResult.recordedCount,2);
  const afterBatch=await readMeritRevision(newMerits.revision);
  assert.equal(afterBatch.state,'ready');
  assert.deepEqual(afterBatch.inputs.awards.map(row=>row.student_id).sort(),
    [profiles.strong.id,profiles.developing.id].sort());
  const selection={expectedActorId:profiles.teacher.id,entries:[{studentId:profiles.unenrolled.id,number:1}]};
  const confirm=()=>teacher.functions.invoke('vocabulary-merit-atomic',{body:selection});
  const race=await Promise.all([
    confirm(),confirm(),
    teacher.from('vocabulary_merit_awards').upsert({student_id:profiles.unenrolled.id,merit_number:1,awarded_by:profiles.teacher.id},
      {onConflict:'student_id,merit_number',ignoreDuplicates:true})
  ]);
  assert.ifError(race[2].error);
  const retry=await checked(confirm(),'atomic merit idempotent retry');
  assert.equal(retry.recordedCount,1);
  const awards=await checked(admin.from('vocabulary_merit_awards').select('merit_number').eq('student_id',profiles.unenrolled.id),'concurrent merit records');
  assert.deepEqual(awards,[{merit_number:1}]);
  const afterIndividual=await readMeritRevision(afterBatch.revision);
  assert.equal(afterIndividual.state,'ready');
  assert.equal(afterIndividual.inputs.awards.filter(row=>row.student_id===profiles.unenrolled.id).length,1);
  console.log('wallet XP',sync.verifiedLifetimeXp,'concurrent merit requests',race.slice(0,2).map(r=>r.error?.context?.status??200),'one award after retry');
  console.log('standard mission, recorded practice, teacher report and RLS passed');
  const adaptiveJournal = JSON.parse(ownerSql(`
    select evidence from vocabulary_xp_private.learning_commits
    where student_id = '${profiles.interrupted.id}' and source = 'adaptive_completion';`));
  assert.equal(adaptiveJournal.classification, 'verified_accelerated');
  assert.equal(adaptiveJournal.membership_snapshot.length, 10);
  const adaptiveHomework = (await readHomework(homeworkStudent,homeworkId))[0].students[0];
  assert.equal(adaptiveHomework.status,'completed');
  assert.equal(adaptiveHomework.mission_count,1);
  const adaptiveFinishedAt = ownerSql(`select verified_at from public.vocabulary_adaptive_completions
    where student_id = '${profiles.interrupted.id}' and pathway_id = 'context' limit 1;`);
  assert.equal(Date.parse(adaptiveHomework.completed_at),Date.parse(adaptiveFinishedAt));
  // PR #999: use the unmodified deployed-schema RPCs with real synthetic Auth
  // and genuine completion records from this very journey, not a mocked helper.
  const readUpdates = client => checked(client.rpc('teacher_homework_updates'), 'authenticated homework updates');
  const acknowledgement = (client,rows) => checked(client.rpc('teacher_homework_acknowledge',{p_updates:rows}), 'authenticated acknowledgement');
  const measureUpdates = async label => {
    const start=performance.now(),data=await readUpdates(homeworkTeacher);
    console.log('HOMEWORK_NOTIFICATION_API '+JSON.stringify({label,ms:performance.now()-start,count:data.count,bytes:Buffer.byteLength(JSON.stringify(data))}));
    return data;
  };
  const initialUpdates=await measureUpdates('first authenticated read');
  await measureUpdates('warm authenticated read');
  const adaptiveUpdate=initialUpdates.rows.find(row=>row.assignment_id===homeworkId&&row.student_id===profiles.interrupted.id);
  assert.ok(adaptiveUpdate,'Authoritative adaptive homework completion must notify exactly once');
  assert.equal(Date.parse(adaptiveUpdate.completed_at),Date.parse(adaptiveHomework.completed_at));
  assert.equal(initialUpdates.rows.filter(row=>row.assignment_id===homeworkId&&row.student_id===profiles.interrupted.id).length,1);
  assert.ok((await anonymous.rpc('teacher_homework_updates')).error);
  assert.equal((await readUpdates(homeworkOutside)).count,0);
  assert.ok((await homeworkStudent.rpc('teacher_homework_acknowledge',{p_updates:[adaptiveUpdate]})).error);
  // A real authenticated teacher with no authority over the class.
  const outsideTeacherEmail='notification-outside-teacher@synthetic.invalid';
  const {user:outsideTeacherUser}=await checked(admin.auth.admin.createUser({email:outsideTeacherEmail,password,email_confirm:true}),'notification outside teacher');
  await checked(admin.from('profiles').upsert({id:outsideTeacherUser.id,school_email:outsideTeacherEmail,display_name:'Notification outside teacher',role:'teacher',active:true,must_change_password:false}),'notification outside profile');
  await db('teacher_classes',{teacher_id:outsideTeacherUser.id,class_id:outside});
  const outsideTeacherClient=createClient(origin,anon,{auth:{persistSession:false,autoRefreshToken:false}});
  await checked(outsideTeacherClient.auth.signInWithPassword({email:outsideTeacherEmail,password}),'outside teacher sign in');
  assert.equal((await readUpdates(outsideTeacherClient)).count,0);
  assert.equal(await acknowledgement(outsideTeacherClient,[adaptiveUpdate]),0);
  assert.ok((await checked((await authenticated('administrator')).rpc('teacher_homework_updates'),'admin notifications')).rows.some(row=>row.assignment_id===homeworkId));

  // Move only a disposable assignment's deadline into the evidence window.
  // The authoritative completion and its timestamp remain as committed.
  ownerSql(`update public.homework_assignments set due_at = assigned_at + interval '1 microsecond'
    where id = '${homeworkId}';`);
  assert.equal((await readHomework(homeworkStudent,homeworkId))[0].students[0].status,'completed_late');
  const manageHomework = (id,action,fields={}) => checked(homeworkTeacher.rpc('homework_manage',{
    p_id:id,p_action:action,...fields
  }), 'manage homework '+action);
  const extended = new Date(Date.parse(due)+3600000).toISOString();
  await manageHomework(homeworkId,'edit',{p_title:'Unit 4 extended',p_due:extended});
  assert.equal(Date.parse((await readHomework(homeworkStudent,homeworkId))[0].due_at),Date.parse(extended));
  assert.ok((await homeworkTeacher.rpc('homework_manage',{p_id:homeworkId,p_action:'edit',p_due:due})).error);
  await manageHomework(homeworkId,'cancel');
  await manageHomework(homeworkId,'archive');
  const studentHistory = await readHomework(homeworkStudent,homeworkId);
  assert.equal(studentHistory.length,1,'Cancelled and archived work remains in student History');
  assert.ok(studentHistory[0].archived_at);
  assert.equal(studentHistory[0].students.length,1,'Student History remains scoped to its recipient');
  assert.ok((await readHomework(homeworkTeacher,homeworkId))[0].archived_at);
  // Unread completion survives archiving and duplicate acknowledgement is atomic.
  assert.ok((await readUpdates(homeworkTeacher)).rows.some(row=>row.assignment_id===homeworkId&&row.student_id===profiles.interrupted.id));
  const receipts=await Promise.all([acknowledgement(homeworkTeacher,[adaptiveUpdate]),acknowledgement(homeworkTeacher,[adaptiveUpdate])]);
  assert.deepEqual(receipts.sort(),[0,1]);
  assert.ok(!(await readUpdates(await authenticated('teacher'))).rows.some(row=>row.assignment_id===homeworkId));
  assert.ok((await readUpdates(await authenticated('administrator'))).rows.some(row=>row.assignment_id===homeworkId),'Acknowledgement must be per actor');
  const beforeStandard=await readUpdates(homeworkTeacher);
  const classUnread=beforeStandard.rows.filter(row=>row.assignment_id===classHomeworkId);
  assert.ok(classUnread.length>0,'Existing class assignment group needs an earlier completion');
  assert.equal(await acknowledgement(homeworkTeacher,classUnread),classUnread.length);


  const learner = profiles.unenrolled.id;
  ownerSql(`select public.sync_verified_vocabulary_reward_wallet('${learner}',225);
    update public.vocabulary_reward_wallets set spent_xp = 35 where student_id = '${learner}';
    select vocabulary_xp_private.initialize_boundary_internal('${learner}');`);
  const postCutover = await checked(student.rpc('start_vocabulary_mission', {
    p_unit_number:4,p_mission_kind:'pathway',p_pathway_id:'meaning',p_pathway_stage:'recognise',
    p_mission_phase:'stage',p_set_progression:true,p_set_number:1,p_new:true
  }), 'post-cutover mission issuance');
  const targets = await checked(admin.from('vocabulary_set_members').select('occurrence_id')
    .eq('unit_number',4).eq('pathway_id','meaning').eq('set_number',1),'published meaning targets');
  assert.equal(targets.length, 10);
  // Seed server-side grading facts in the test database. The student uses the
  // unmodified authenticated recorder to commit and retry the finished mission.
  const attemptMetadata = targets.map(({occurrence_id}) => ({
    unit_number:4,occurrence_id,attempt_number:1,outcome:'correct',recovery:false,
    mission_id:postCutover.mission_id,mission_size:10,mission_kind:'pathway',
    practice_family:'meaning:recognise',pathway_id:'meaning',pathway_stage:'recognise'
  }));
  const fixtureJson = JSON.stringify(attemptMetadata).replaceAll("'", "''");
  ownerSql(`select set_config('request.jwt.claims',
      jsonb_build_object('role', 'service_role', 'sub', '${learner}')::text, true);
    insert into public.activity_events (user_id, app_key, event_type, set_id, metadata)
    select '${learner}', 'vocabulary_paraphrase', 'question_attempt', 'unit-4', metadata
    from jsonb_array_elements('${fixtureJson}'::jsonb) as attempt(metadata);`);
  const missionInput = {p_mission_id:postCutover.mission_id};
  const recorded = await checked(student.rpc('record_vocabulary_mission_with_sets', missionInput), 'ledger mission');
  const duplicate = await checked(student.rpc('record_vocabulary_mission_with_sets', missionInput), 'ledger mission retry');
  assert.equal(recorded.score, 10);
  assert.equal(recorded.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  const standardHomework = (await readHomework(homeworkTeacher,classHomeworkId))[0].students
    .find(row => row.student_id === learner);
  assert.equal(standardHomework.status,'completed');
  assert.equal(standardHomework.mission_count,1);
  assert.equal(Date.parse(standardHomework.completed_at) <= Date.parse(recorded.completed_at),true);
  // A later completed student reopens the group; browser navigation and read
  // acknowledgement use the actual app and authenticated RPCs via the local proxy.
  const standardUpdates=await readUpdates(homeworkTeacher);
  const standardUpdate=standardUpdates.rows.find(row=>row.assignment_id===classHomeworkId&&row.student_id===learner);
  assert.ok(standardUpdate,'New completion must reopen an acknowledged assignment group');
  assert.equal(Date.parse(standardUpdate.completed_at),Date.parse(standardHomework.completed_at));
  const beforeReceipt=await readHomework(homeworkTeacher,classHomeworkId);
  const {page:notificationPage}=await session('teacher');
  await notificationPage.goto(origin+'/notification-centre-fixture.html');
  const bell=notificationPage.locator('#app [data-merit-bell]');
  await bell.waitFor();
  const dialog=notificationPage.locator('#app [data-merit-dialog]');
  if(await dialog.isVisible())await dialog.locator('[data-merit-dismiss]').click();
  await bell.click();
  await dialog.locator('[data-tn-category="homework"]').click();
  const group=dialog.locator('.tn-homework-row:has(button[data-notification-homework][data-homework-id="'+classHomeworkId+'"])');
  await group.waitFor();
  await group.getByRole('button',{name:'View assignment'}).click();
  await notificationPage.locator('#hw-student-heading').waitFor();
  assert.equal(await notificationPage.locator('#hw-student-heading').textContent(),'Student progress');
  assert.match(await notificationPage.locator('#app').innerText(),/Standard pathway/);
  await notificationPage.reload();
  await bell.waitFor();
  if(await dialog.isVisible())await dialog.locator('[data-merit-dismiss]').click();
  await bell.click();
  await dialog.locator('[data-tn-category="homework"]').click();
  await group.waitFor();
  await group.locator('summary').click();
  await group.getByRole('button',{name:'Mark group read'}).click();
  await group.waitFor({state:'hidden'});
  assert.ok(!(await readUpdates(await authenticated('teacher'))).rows.some(row=>row.assignment_id===classHomeworkId));
  assert.deepEqual(await readHomework(homeworkTeacher,classHomeworkId),beforeReceipt,'Acknowledgement must not change homework results');
  await notificationPage.close();
  console.log('Homework notification actual authenticated API: authoritative adaptive and standard completion, archive, duplicate receipt, cross-teacher denial, per-account persistence, exact assignment navigation, and browser acknowledgement verified.');

  const pending = JSON.parse(ownerSql(`select vocabulary_xp_private.wallet_entitlement('${learner}');`));
  assert.equal(pending.openingEarned, 225);
  assert.equal(pending.openingSpent, 35);
  assert.equal(pending.ledgerEarned, 20);
  assert.equal(pending.pending, 20);
  const preview = await checked(student.functions.invoke('vocabulary-reward-wallet-sync', {
    body:{action:'preview', studentId:profiles.outside.id}
  }), 'ledger preview');
  assert.equal(preview.readOnly, true);
  assert.deepEqual(preview.entitlement, pending);
  assert.deepEqual(await checked(student.rpc('vocabulary_xp_self_audit'), 'student ledger audit'), pending);
  const outsideStudent = await authenticated('outside');
  assert.equal(await checked(outsideStudent.rpc('vocabulary_xp_self_audit'), 'outside student ledger'), null);
  assert.ok((await teacher.rpc('vocabulary_xp_self_audit')).error);
  assert.ok((await (await authenticated('administrator')).rpc('vocabulary_xp_self_audit')).error);
  const cohort = await checked(admin.rpc('vocabulary_xp_cohort_entitlements',{p_students:[learner,profiles.strong.id]}), 'cohort ledger');
  assert.equal(cohort.length,2);
  const learnerCohort=cohort.find(row=>row.student_id===learner);
  assert.deepEqual(learnerCohort.entitlement,pending);
  assert.equal(learnerCohort.components.mission,20);
  assert.ok((await teacher.rpc('vocabulary_xp_cohort_entitlements',{p_students:[learner]})).error);
  assert.ok((await (await authenticated('administrator')).rpc('vocabulary_xp_cohort_settle',{p_student:learner,p_expected:245})).error);
  assert.ok((await admin.rpc('vocabulary_xp_cohort_settle',{p_student:learner,p_expected:225})).error);
  const adminSession = await authenticated('administrator');
  const audit = await checked(adminSession.functions.invoke('vocabulary-reward-cohort-audit',{body:{page:0}}), 'cohort audit endpoint');
  // Reconcile the full cohort, including the newly transitioned fixtures,
  // against individual authoritative entitlements. Keep the exact learner
  // assertions above, so an incorrect individual award cannot be hidden.
  const ledgerRows=await checked(admin.rpc('vocabulary_xp_cohort_entitlements',{
    p_students:Object.values(profiles).filter(p=>p.role==='student').map(p=>p.id)
  }),'all fixture ledger entitlements');
  assert.equal(ledgerRows.length,eligible.length+1);
  assert.equal(audit.summary.ledger.openingEarned,225);
  assert.equal(audit.summary.ledger.openingEarned,ledgerRows.reduce((sum,row)=>sum+row.entitlement.openingEarned,0));
  assert.equal(audit.summary.ledger.pending,ledgerRows.reduce((sum,row)=>sum+row.entitlement.pending,0));
  assert.equal(audit.summary.ledger.ambiguousStudents,eligible.length);
  assert.equal((await teacher.functions.invoke('vocabulary-reward-cohort-audit',{body:{page:0}})).error?.context?.status,403);
  const funded = await checked(adminSession.functions.invoke('vocabulary-reward-cohort-fund',{body:{page:0,action:'initialize',
    expected:{totalStudents:audit.totalStudents,examined:audit.examined,earnedXpSum:audit.summary.earnedXpSum,
      components:audit.summary.components,openingEarned:audit.summary.ledger.openingEarned}
  }}), 'cohort funding endpoint');
  assert.equal(funded.synchronised,audit.examined);
  assert.equal(funded.verifiedEarned,audit.summary.earnedXpSum);
  const confirmed = await checked(student.functions.invoke('vocabulary-reward-wallet-sync', {
    body:{action:'sync'}
  }), 'authenticated ledger wallet settlement');
  const settled = confirmed.entitlement;
  assert.equal(confirmed.available, settled.available);
  assert.deepEqual(await checked(student.rpc('vocabulary_xp_self_audit'), 'settled ledger audit'), settled);
  assert.equal(settled.verifiedEarned, 245);
  assert.equal(settled.available, 210);
  assert.equal(settled.pending, 0);
  const crossStudent = await (await authenticated('outside')).rpc('record_vocabulary_mission_with_sets', missionInput);
  assert.ok(crossStudent.error);
  console.log('XP cutover preserved the opening wallet, captured adaptive evidence and reconciled an authenticated mission retry');
  // The purchase Edge release flag remains off. Exercise its actual restricted
  // purchase RPC as the trusted server in the disposable database.
  const buyer = profiles.outside.id;
  ownerSql(`
    insert into public.vocabulary_reward_catalog(reward_id,name,category,xp_price,description,icon,enabled)
      values ('xp-fixture-before','Fixture before','titles',11,'Fixture','F',true),
             ('xp-fixture-during','Fixture during','titles',13,'Fixture','F',true),
             ('xp-fixture-after','Fixture after','titles',17,'Fixture','F',true);
    select public.sync_verified_vocabulary_reward_wallet('${buyer}',100);`);
  assert.equal((await checked(admin.rpc('redeem_vocabulary_reward',{
    p_student_id:buyer,p_reward_id:'xp-fixture-before'
  }),'purchase before cutover')).balance,89);
  const cutover = spawn('psql',[process.env.DB_URL,'-XAtq','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','inherit']});
  const finished = new Promise((resolve,reject)=>{
    cutover.once('error',reject);
    cutover.once('exit',code=>code===0?resolve():reject(new Error('Purchase cutover fixture failed')));
  });
  const locked = new Promise(resolve=>cutover.stdout.on('data',chunk=>{
    if(String(chunk).includes('purchase-fixture-locked'))resolve();
  }));
  cutover.stdin.write(`set idle_in_transaction_session_timeout='10s'; begin;
    select vocabulary_xp_private.initialize_boundary_internal('${buyer}');
\\echo purchase-fixture-locked
`);
  await Promise.race([locked,finished]);
  const start = performance.now();
  const concurrentPurchase = admin.rpc('redeem_vocabulary_reward',{
    p_student_id:buyer,p_reward_id:'xp-fixture-during'
  }).then(result=>result);
  let waited = false;
  try {
    for(let attempt=0;attempt<30&&!waited;attempt++){
      waited = ownerSql(`select exists(select from pg_stat_activity
        where wait_event_type='Lock' and query like '%redeem_vocabulary_reward%');`) === 't';
      if(!waited)await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(waited,true,'Purchase must wait for the existing wallet lock');
  } finally {
    cutover.stdin.end('commit;\n');
  }
  await finished;
  assert.equal((await checked(concurrentPurchase,'purchase waiting on cutover')).balance,76);
  console.log('Purchase RPC queued during cutover and completed in',Math.round(performance.now()-start),'ms');
  const after = await checked(admin.rpc('redeem_vocabulary_reward',{
    p_student_id:buyer,p_reward_id:'xp-fixture-after'
  }),'purchase after cutover');
  assert.equal(after.balance,59);
  assert.equal((await checked(admin.rpc('redeem_vocabulary_reward',{
    p_student_id:buyer,p_reward_id:'xp-fixture-after'
  }),'purchase retry')).balance,59);
  const spent = JSON.parse(ownerSql(`select vocabulary_xp_private.wallet_entitlement('${buyer}');`));
  assert.equal(spent.openingSpent,11);
  assert.equal(spent.spent,41);
  assert.equal(spent.available,59);

  // The interrupted learner has already mastered Context Set 1 and opened
  // Set 2 through the browser. Keep those two published Sets in this isolated
  // catalogue, then finish Set 2 through authenticated, server-graded answers.
  const replacement = ownerSql(`select occurrence_id from public.vocabulary_set_members
    where unit_number=4 and pathway_id='context' and set_number=3 and position=1;`);
  assert.match(replacement,/^u4_[a-z0-9_]+$/);
  ownerSql(`delete from public.vocabulary_set_members
    where unit_number=4 and pathway_id='context' and set_number>2;`);
  const {page:masteryPage}=await session('interrupted','context');
  await masteryPage.evaluate(()=>window.startJourney(2));
  for(const stage of ['recall','mastery']){
    for(let position=1;position<=10;position++){
      await submit(masteryPage,'interrupted','context',stage,position,undefined,undefined,2);
    }
  }
  await masteryPage.waitForFunction(()=>window.outcome==='mastered');
  await masteryPage.close();

  const learnerId=profiles.interrupted.id;
  const learnerClient=await authenticated('interrupted');
  const beforeRevision=await checked(learnerClient.rpc('vocabulary_xp_self_audit'),'adaptive mastery entitlement');
  assert.equal(beforeRevision.openingEarned,0);
  assert.equal(beforeRevision.ledgerEarned,125);
  const contextKeys=()=>JSON.parse(ownerSql(`select coalesce(jsonb_agg(earning_key order by earning_key),'[]'::jsonb)
    from vocabulary_xp_private.credits where student_id='${learnerId}'
      and (category='pathway_mastery' or category='stage_clear');`));
  assert.deepEqual(contextKeys(),['4:context']);
  ownerSql(`update public.vocabulary_set_members set occurrence_id='${replacement}'
    where unit_number=4 and pathway_id='context' and set_number=1 and position=10;`);
  assert.deepEqual(await checked(learnerClient.rpc('vocabulary_xp_self_audit'),'audit after catalogue revision'),beforeRevision);

  // Switch to a standard review mission on the revised Context material.
  // The disposable owner seeds trusted grading facts. The learner uses the
  // real authenticated issuance and recording contracts and cannot set XP.
  const review=await checked(learnerClient.rpc('start_vocabulary_mission',{
    p_unit_number:4,p_mission_kind:'pathway',p_pathway_id:'context',p_pathway_stage:'recognise',
    p_mission_phase:'stage',p_set_progression:false,p_new:true
  }), 'standard route after revision');
  ownerSql(`select set_config('request.jwt.claims',
      jsonb_build_object('role','service_role','sub','${learnerId}')::text,true);
    insert into public.activity_events(user_id,app_key,event_type,set_id,metadata)
    select '${learnerId}','vocabulary_paraphrase','question_attempt','unit-4',
      jsonb_build_object('unit_number',4,'occurrence_id',occurrence_id,'attempt_number',1,
        'outcome','correct','recovery',false,'mission_id','${review.mission_id}','mission_size',10,
        'mission_kind','pathway','practice_family','context:recognise',
        'pathway_id','context','pathway_stage','recognise')
    from public.vocabulary_set_members where unit_number=4 and pathway_id='context' and set_number=1;`);
  const reviewArgs={p_mission_id:review.mission_id};
  assert.equal((await checked(learnerClient.rpc('record_vocabulary_mission_with_sets',reviewArgs),
    'standard mission after revision')).duplicate,false);
  assert.equal((await checked(learnerClient.rpc('record_vocabulary_mission_with_sets',reviewArgs),
    'standard mission replay after revision')).duplicate,true);
  const afterRevision=await checked(learnerClient.rpc('vocabulary_xp_self_audit'),'audit after standard credit');
  assert.equal(afterRevision.ledgerEarned,220);
  assert.deepEqual(contextKeys(),['4:context']);
  console.log('Authenticated adaptive mastery earned 125 XP, revision retained it, and standard review added 95 XP only once');



  // The preceding journey exercised real Set revision. Use one complete
  // published Meaning Set for the classroom so adaptive mastery is measurable.
  ownerSql("delete from public.vocabulary_set_members where unit_number=4 and pathway_id='meaning' and set_number>1");
  const classroomTargets=await checked(admin.from('vocabulary_set_members').select('occurrence_id').eq('unit_number',4)
    .eq('pathway_id','meaning').eq('set_number',1).order('position'),'classroom targets');
  assert.equal(classroomTargets.length,10);
  const classroom=[];
  for(let i=0;i<20;i++){
    const name='xp-classroom-'+i, email=name+'@synthetic.invalid';
    const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true}),'classroom Auth');
    profiles[name]={id:user.id,email,role:'student'};
    classroom.push({name,id:user.id,adaptive:i<10});
  }
  await db('profiles',classroom.map(({name,id})=>({id,school_email:profiles[name].email,
    display_name:name,role:'student',active:true,must_change_password:false})));
  await db('student_class_memberships',classroom.map(({id})=>({student_id:id,class_id:inClass})));
  await db('vocabulary_adaptive_pilot_enrollment',classroom.filter(row=>row.adaptive)
    .map(({id})=>({student_id:id,unit_number:4,pathway_id:'meaning',route_version:1})));
  ownerSql(classroom.map(({id})=>`select vocabulary_xp_private.set_pilot_account('${id}',true,'Disposable fixture'); select vocabulary_xp_private.start_empty_cutover('${id}');`).join('\n'));
  for(const row of classroom)row.client=await authenticated(row.name);

  const latency=[];
  let rejected=0, retries=0, discrepancies=0;
  async function measured(client,fn,body){
    const start=performance.now();
    try{
      const result=await client.functions.invoke(fn,{body});
      if(result.error)rejected++;
      return result;
    }finally{latency.push(performance.now()-start);}
  }
  async function answer(client,body,retry){
    const result=await checked(measured(client,'vocabulary-attempt-action',body),'classroom answer');
    assert.equal(result.correct,true);
    assert.equal(result.duplicate,false);
    if(retry){
      retries++;
      assert.equal((await checked(measured(client,'vocabulary-attempt-action',body),'classroom retry')).duplicate,true);
    }
  }
  async function wallet(client){
    return await checked(measured(client,'vocabulary-reward-wallet-sync',{action:'sync'}),'classroom funding');
  }
  const startedAt=performance.now();
  const firstChallenge = await checked(measured(classroom[0].client,'vocabulary-adaptive-action',
    {action:'start',pathway:'meaning',setNumber:1}),'classroom isolation challenge');
  const ownQuestion=firstChallenge.questions[0];
  const cross=await measured(classroom[1].client,'vocabulary-attempt-action',{
    attemptId:crypto.randomUUID(),adaptiveChallengeId:firstChallenge.challengeId,adaptiveQuestionId:ownQuestion.questionId,
    occurrenceId:ownQuestion.occurrenceId,questionType:ownQuestion.questionFamily,contextId:ownQuestion.contextId,
    contentSource:ownQuestion.contentSource,pathwayId:'meaning',pathwayStage:'recall',servedPathwayStage:'recall',rawAnswer:'synthetic'
  });
  assert.equal(cross.error?.context?.status,403);
  assert.deepEqual(await checked(classroom[1].client.from('vocabulary_adaptive_attempts').select('attempt_id')
    .eq('challenge_id',firstChallenge.challengeId),'classroom RLS'),[]);
  const outcomes=await Promise.allSettled(classroom.map(async ({client,adaptive,id})=>{
    if(adaptive){
      const route=action=>({action,pathway:'meaning',setNumber:1});
      let round=await checked(measured(client,'vocabulary-adaptive-action',route('start')),'classroom adaptive start');
      for(const stage of ['recall','mastery']){
        assert.equal(round.stage,stage);
        assert.equal(round.questions.length,10);
        for(const [position,q] of round.questions.entries()){
          const target=catalogue.get(q.occurrenceId), item=target.vocabulary_items;
          const sense=item.senses.find(value=>value.senseId===target.sense_id);
          const rawAnswer=stage==='recall'?item.term:glossInContextMarking({item,sense,contextRow:q}).acceptedAnswers[0];
          await Promise.all([
            answer(client,{attemptId:crypto.randomUUID(),adaptiveChallengeId:round.challengeId,adaptiveQuestionId:q.questionId,
              occurrenceId:q.occurrenceId,questionType:q.questionFamily,contentSource:q.contentSource,contextId:q.contextId,
              pathwayId:'meaning',pathwayStage:stage,servedPathwayStage:stage,rawAnswer,firstAttempt:true,productive:true,supportLevel:'none'},
              stage==='recall'&&position===0),
            position===0?wallet(client):null
          ]);
        }
        const settled=await checked(measured(client,'vocabulary-adaptive-action',
          {...route('settle'),challengeId:round.challengeId,stage}),'classroom adaptive settlement');
        assert.equal(settled.nextAction,stage==='recall'?'start_mastery':'set_completed');
        if(stage==='recall')round=await checked(measured(client,'vocabulary-adaptive-action',route('resume')),'classroom mastery start');
      }
    }else{
      const mission=await checked(client.rpc('start_vocabulary_mission',{p_unit_number:4,p_mission_kind:'mixed'}),'classroom standard start');
      for(const [position,{occurrence_id:occurrenceId}] of classroomTargets.entries()){
        await Promise.all([
          answer(client,{attemptId:crypto.randomUUID(),occurrenceId,questionType:'type_word_from_definition',contentSource:'item',
            rawAnswer:catalogue.get(occurrenceId).vocabulary_items.term,firstAttempt:true,
            missionId:mission.mission_id,missionSize:10,missionKind:'mixed',practiceFamily:'mixed'},position===0),
          position===0?wallet(client):null
        ]);
      }
      const result=await checked(client.rpc('record_vocabulary_mission_with_sets',{p_mission_id:mission.mission_id}),'classroom standard mission');
      assert.equal(result.score,10);
    }
    const expected=adaptive?125:95;
    const settled=await wallet(client);
    assert.equal(settled.available,expected);
    // The real purchase RPC stays service-only. Its production Edge release
    // flag remains off. These requests overlap the remaining classroom routes.
    const purchase=await checked(admin.rpc('redeem_vocabulary_reward',{
      p_student_id:id,p_reward_id:'xp-fixture-before'
    }),'classroom purchase');
    const final=await checked(client.rpc('vocabulary_xp_student_activity'),'classroom read-only audit');
    if(purchase.balance!==expected-11 || final.earned!==expected || final.spent!==11 ||
       final.available!==expected-11 || final.pending!==0)discrepancies++;
  }));
  latency.sort((a,b)=>a-b);
  console.log('Authenticated XP classroom: '+JSON.stringify({students:classroom.length,requests:latency.length,
    wallMs:Math.round(performance.now()-startedAt),p95Ms:Math.round(latency[Math.ceil(latency.length*.95)-1]),
    maxMs:Math.round(latency.at(-1)),failedRequests:rejected,expectedDenials:1,retries,reconciliationDiscrepancies:discrepancies}));
  for(const result of outcomes)if(result.status==='rejected')throw result.reason;
  assert.equal(rejected,1);
  assert.equal(retries,20);
  assert.equal(discrepancies,0);

  // A legacy student earned all 825 XP through standard progress on a
  // live word outside published Sets. Their first adaptive Set is genuine.
  const legacyEmail='legacy-standard-825@synthetic.invalid';
  const {user:legacyLearner}=await checked(admin.auth.admin.createUser({
    email:legacyEmail,password,email_confirm:true
  }),'legacy reward fixture account');
  profiles.legacy825={id:legacyLearner.id,email:legacyEmail,role:'student'};
  await db('profiles',{id:legacyLearner.id,school_email:legacyEmail,display_name:'Legacy reward fixture',
    role:'student',active:true,must_change_password:false});
  await db('student_class_memberships',{student_id:legacyLearner.id,class_id:inClass});
  await db('vocabulary_adaptive_pilot_enrollment',{student_id:legacyLearner.id,unit_number:4,pathway_id:'meaning',route_version:1});
  ownerSql("delete from public.vocabulary_set_members where unit_number=4 and set_number>1");
  const held=ownerSql(`select o.occurrence_id from public.vocabulary_unit_occurrences o
    where o.unit_number=4 and o.active and o.status='live'
      and not exists(select 1 from public.vocabulary_set_members m where m.unit_number=4 and m.occurrence_id=o.occurrence_id)
    order by o.occurrence_id limit 1;`);
  assert.match(held,/^u4_[a-z0-9_]+$/);
  const priorStages={completedStages:['recognise','match','apply','recall']};
  const standardEvidence={pathwayProgress:Object.fromEntries(
    ['context','word_families','paraphrasing','precision_use','spelling_recall'].map(path=>[path,priorStages]))};
  await db('vocabulary_unit_mastery',{student_id:legacyLearner.id,occurrence_id:held,contextual_evidence:standardEvidence});
  const legacyClient=await authenticated('legacy825');
  const legacySync=()=>legacyClient.functions.invoke('vocabulary-reward-wallet-sync',{body:{action:'sync'}});
  const initialLegacy=await checked(legacySync(),'legacy pre-completion XP sync');
  assert.equal(initialLegacy.verifiedLifetimeXp,825);
  assert.equal((await checked(admin.rpc('redeem_vocabulary_reward',{
    p_student_id:legacyLearner.id,p_reward_id:'xp-fixture-before'
  }),'legacy pre-completion purchase')).balance,814);
  // The synthetic fixture has a known complete payment history: only the
  // five non-Meaning pathways contributed stage XP and stage_climber.
  // This owner attestation is not inferred from an aggregate real wallet.
  ownerSql(`select vocabulary_xp_private.start_legacy_cutover('${legacyLearner.id}',825,11,'Disposable known-history pilot');
    insert into vocabulary_xp_private.legacy_unpaid_unit4_identities(student_id,category,earning_key,evidence_reference)
    values ('${legacyLearner.id}','pathway_mastery','4:meaning','Synthetic controlled payment history'),
           ('${legacyLearner.id}','achievement','meaning_maker','Synthetic controlled payment history');`);
  const opening=await checked(legacySync(),'legacy transitioned opening');
  assert.equal(opening.entitlement.openingEarned,825);
  assert.equal(opening.entitlement.ledgerEarned,0);
  assert.equal(opening.available,814);
  const readLegacyCohort=()=>checked(adminSession.functions.invoke('vocabulary-reward-cohort-audit',{
    body:{page:1}
  }),'legacy cohort audit');
  // Sum both pages so UUID ordering does not influence the assertion.
  const cohortTotal=async()=> {
    const first=await checked(adminSession.functions.invoke('vocabulary-reward-cohort-audit',{body:{page:0}}),'first cohort page');
    return first.summary.earnedXpSum+(await readLegacyCohort()).summary.earnedXpSum;
  };
  const strongBefore=await checked(admin.rpc('vocabulary_xp_cohort_entitlements',{p_students:[profiles.strong.id]}),'strong opening cohort entitlement');
  assert.equal(strongBefore.length,1);
  const beforeLegacyCohort=await cohortTotal();
  const {page:legacyPage}=await session('legacy825');
  await legacyPage.evaluate(()=>window.startJourney());
  for(const stage of ['recall','mastery']){
    for(let position=1;position<=10;position++)await submit(legacyPage,'legacy825','meaning',stage,position);
  }
  await legacyPage.waitForFunction(()=>window.outcome==='mastered');
  await legacyPage.close();
  const legacyPreview=await checked(legacyClient.functions.invoke('vocabulary-reward-wallet-sync',{
    body:{action:'preview'}
  }),'legacy entitlement breakdown after adaptive completion');
  assert.equal(legacyPreview.entitlement.openingEarned,825);
  assert.equal(legacyPreview.entitlement.ledgerEarned,125);
  assert.equal(legacyPreview.verifiedLifetimeXp,950);
  const afterLegacy=await checked(legacySync(),'legacy wallet sync after first adaptive completion');
  assert.equal(afterLegacy.verifiedLifetimeXp,950);
  assert.equal(afterLegacy.spent,11);
  assert.equal(afterLegacy.available,939);
  const legacyReplay=await checked(legacySync(),'legacy wallet sync retry');
  assert.equal(legacyReplay.verifiedLifetimeXp,950);
  assert.equal(legacyReplay.available,939);
  assert.equal(await cohortTotal(),beforeLegacyCohort+125);
  const shop=await checked(legacyClient.functions.invoke('vocabulary-reward-production',{body:{action:'status'}}),'legacy shop entry');
  assert.deepEqual(shop.wallet,{verifiedEarned:950,spent:11,available:939});
  const purchased=await checked(legacyClient.functions.invoke('vocabulary-reward-production',{
    body:{action:'buy',rewardId:'xp-fixture-during'}
  }),'legacy post-completion purchase');
  assert.deepEqual(purchased.wallet,{verifiedEarned:950,spent:24,available:926});
  assert.equal((await checked(admin.from('vocabulary_reward_purchases').select('reward_id')
    .eq('student_id',legacyLearner.id),'legacy purchase history')).length,2);
  ownerSql(`update public.vocabulary_set_members set occurrence_id='${held}'
    where unit_number=4 and pathway_id='meaning' and set_number=1 and position=10;`);
  assert.equal(ownerSql(`select count(*) from vocabulary_xp_private.learning_commits j
    join public.vocabulary_adaptive_challenges c on c.challenge_id=j.source_id and c.student_id=j.student_id
    where j.student_id='${legacyLearner.id}' and j.source='adaptive_completion'
      and j.evidence->'membership_snapshot'=to_jsonb(c.membership_snapshot)
      and jsonb_array_length(j.evidence->'membership_snapshot')=10
      and not ((j.evidence->'membership_snapshot') ? '${held}');`),'1',
    'The legacy completion journal retains its original ten members after revision');
  const revisedPreview=await checked(legacyClient.functions.invoke('vocabulary-reward-wallet-sync',{
    body:{action:'preview'}
  }),'legacy entitlement breakdown after catalogue revision');
  const revisedLegacySync=await legacySync();
  const legacyWallet=await checked(admin.from('vocabulary_reward_wallets').select('verified_earned_xp,spent_xp')
    .eq('student_id',legacyLearner.id).single(),'legacy wallet retained after revision');
  assert.deepEqual(legacyWallet,{verified_earned_xp:950,spent_xp:24});
  assert.equal(revisedPreview.entitlement.ledgerEarned,125);
  assert.equal(revisedPreview.verifiedLifetimeXp,950);
  assert.equal(ownerSql(`select count(*) from vocabulary_xp_private.credits
    where student_id='${legacyLearner.id}' and category='stage_clear' and earning_key='4:meaning:recognise';`),'0',
    'Skipped standard stage must not be awarded');
  assert.equal(revisedLegacySync.error?.context?.status ?? 200,200,
    'Catalogue revision must allow authenticated legacy wallet synchronisation');
  const revisedLegacy=revisedLegacySync.data;
  assert.equal(revisedLegacy.verifiedLifetimeXp,950);
  assert.equal(revisedLegacy.spent,24);
  assert.equal(revisedLegacy.available,926);
  const revisedShop=await checked(legacyClient.functions.invoke('vocabulary-reward-production',{
    body:{action:'status'}
  }),'legacy shop entry after catalogue revision');
  assert.deepEqual(revisedShop.wallet,{verifiedEarned:950,spent:24,available:926});
  const revisedCohortRows=await checked(admin.rpc('vocabulary_xp_cohort_entitlements',{p_students:[profiles.strong.id,legacyLearner.id]}),'revised cohort ledger rows');
  assert.equal(revisedCohortRows.length,2);
  const strongAfter=revisedCohortRows.find(row=>row.student_id===profiles.strong.id);
  const legacyAfter=revisedCohortRows.find(row=>row.student_id===legacyLearner.id);
  assert.deepEqual(strongAfter,strongBefore[0],'Already-paid adaptive opening must survive catalogue revision');
  assert.equal(legacyAfter.entitlement.entitledEarned,950);
  assert.equal(legacyAfter.entitlement.ledgerEarned,125);
  assert.equal(legacyAfter.entitlement.available,926);
  assert.equal(await cohortTotal(),beforeLegacyCohort+125,'Cohort audit must retain the same entitlement after revision');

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
