import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAdaptiveJourney} from '../src/vocabulary/adaptive-journey.js';
import {markCuratedAnswer} from '../supabase/functions/_shared/vocabulary-engine.js';

const turns = async condition => {
  for(let i=0;i<100 && !condition();i++) await new Promise(resolve=>setImmediate(resolve));
  assert.ok(condition(), 'Expected journey to reach the next state');
};

function fixture(t, {firstWrong=false, stored=null, deny=false, pathway='meaning', firstResponse=null}={}) {
  const elements = new Map();
  const input = {value:'',focus(){}};
  const form = {elements:{answer:input},before(){}};
  const root = {innerHTML:'',querySelector(selector) {
    if(selector==='[data-form="adaptive-answer"]' && root.innerHTML.includes(selector.slice(1,-1))) return form;
    if(selector==='[data-challenge-return]' && !root.innerHTML.includes('data-challenge-return')) return null;
    if(selector==='[data-challenge-retry]' && !root.innerHTML.includes('data-challenge-retry')) return null;
    if(!elements.has(selector))elements.set(selector,{});
    return elements.get(selector);
  }};
  let saved = stored && JSON.stringify(stored);
  const isPending = key => key.startsWith('vocabulary-adaptive:');
  const storage = {getItem:key=>isPending(key) ? saved : null,
    setItem(key,value){if(isPending(key))saved=value;},
    removeItem(key){if(isPending(key))saved=null;}};

  let stage='recall', accepted=[], completed, exits=0, requestCount=0;
  const acceptedPayloads=[];
  const client={functions:{invoke:async(_name,{body})=>{
    requestCount++;
    if(requestCount===1 && firstResponse)return firstResponse;
    if(deny)return {data:{ok:true,route:'standard',reason:'not_enrolled'}};
    if(body.action==='settle'){
      if(accepted.some(a=>!a.correct))return {data:{ok:true,nextAction:'resume_standard'}};
      assert.equal(accepted.length,10);
      if(stage==='mastery')return {data:{ok:true,nextAction:'set_completed'}};
      stage='mastery';accepted=[];return {data:{ok:true,nextAction:'start_mastery'}};
    }
    const questions=Array.from({length:10},(_,i)=>({
      position:i+1,questionId:stage+i,occurrenceId:'o'+i,prompt:'Type the word',
      questionFamily:stage==='recall'?(pathway==='context'?'type_missing_word':'type_word_from_definition'):pathway==='context'?'type_in_passage':'gloss_in_context_type',
      contentSource:stage==='recall'?'item':'context',contextId:stage==='mastery'?'c'+i:null
    })).slice(accepted.length);
    return {data:{ok:true,route:'accelerated',challengeId:'challenge',stage,questions,committedAttempts:accepted}};
  }}};
  const journey=createAdaptiveJourney({root,client,storage,userId:'student',pathway,setNumber:1,
    submit:async payload=>{
      acceptedPayloads.push(payload);
      const correct=!firstWrong;
      accepted.push({questionId:payload.adaptiveQuestionId,correct});
      return {ok:true,correct};
    },onComplete:outcome=>{completed=outcome;},onExit(){exits++;}});
  return {journey,root,form,input,elements,acceptedPayloads,get exits(){return exits;},get completed(){return completed;},get saved(){return saved;},get requestCount(){return requestCount;}};
}

test('browser challenge sends 20 distinct stage assignments and waits for server settlement',async t=>{
  const h=fixture(t);
  await h.journey.start();
  for(let i=0;i<20;i++){
    h.input.value='answer';
    const r=h.requestCount;
    h.form.onsubmit({preventDefault(){}});
    h.form.onsubmit({preventDefault(){}});
    await turns(()=>h.requestCount>r && (h.root.innerHTML.includes('data-form="adaptive-answer"') || h.completed));
  }
  await turns(()=>h.completed);
  assert.equal(h.completed,'mastered');
  assert.equal(new Set(h.acceptedPayloads.map(a=>a.adaptiveQuestionId)).size,20);
  assert.equal(new Set(h.acceptedPayloads.map(a=>a.attemptId)).size,20);
  assert.deepEqual(h.acceptedPayloads.map(a=>a.pathwayStage),[...Array(10).fill('recall'),...Array(10).fill('mastery')]);
  assert.equal(h.saved,null);
});

test('browser recovers a pending stable attempt and follows supported settlement',async t=>{
  const pending={attemptId:'original',adaptiveChallengeId:'challenge',adaptiveQuestionId:'recall0',rawAnswer:'wrong'};
  const h=fixture(t,{firstWrong:true,stored:pending});
  await h.journey.start();
  assert.equal(h.completed,'standard');
  assert.deepEqual(h.acceptedPayloads,[pending]);
  assert.equal(h.saved,null);
});

test('unenrolled learner follows the standard route without submitting an answer',async t=>{
  const h=fixture(t,{deny:true});
  await h.journey.start();
  assert.equal(h.completed,'standard');
  assert.equal(h.acceptedPayloads.length,0);
});

test('Context Mastery answers travel as the one-slot answer the server marks',async t=>{
  const h=fixture(t,{pathway:'context'});
  await h.journey.start();
  for(let i=0;i<20;i++){
    h.input.value=' answer ';
    const r=h.requestCount;
    h.form.onsubmit({preventDefault(){}});
    await turns(()=>h.requestCount>r && (h.root.innerHTML.includes('data-form="adaptive-answer"') || h.completed));
  }
  await turns(()=>h.completed);
  assert.equal(h.completed,'mastered');
  const mastery=h.acceptedPayloads.filter(a=>a.pathwayStage==='mastery');
  assert.deepEqual(h.acceptedPayloads.filter(a=>a.pathwayStage==='recall').map(a=>a.rawAnswer),Array(10).fill('answer'));
  assert.deepEqual(mastery.map(a=>a.rawAnswer),Array(10).fill('["answer"]'));
  assert.ok(mastery.every(a=>a.questionType==='type_in_passage'));
  const marked=markCuratedAnswer({context:{contextId:'c0',slotAnswers:[['answer']]},questionType:'type_in_passage',rawAnswer:mastery[0].rawAnswer});
  assert.equal(marked.correct,true);
  assert.equal(markCuratedAnswer({context:{contextId:'c0',slotAnswers:[['answer']]},questionType:'type_in_passage',rawAnswer:'answer'}).correct,false);
});


for (const [label, firstResponse] of [
  ['wallet opening missing', {error:{context:new Response(JSON.stringify({ok:false,reason:'wallet_opening_required'}),{status:409})}}],
  ['previous endpoint masks the wallet error', {data:{ok:true,route:'standard',reason:'issuance_not_eligible'}}],
  ['authentication failure', {error:{context:new Response('{}',{status:401})}}],
  ['temporary endpoint failure', {error:{context:new Response('{}',{status:503})}}]
]) {
  test(label+' keeps the Set unopened and permits retry',async t=>{
    const h=fixture(t,{firstResponse});
    await Promise.all([h.journey.start(),h.journey.start()]);
    assert.equal(h.requestCount,1);
    assert.equal(h.completed,undefined);
    assert.doesNotMatch(h.root.innerHTML,/data-form="adaptive-answer"/);
    const retry=h.elements.get('[data-challenge-retry]');
    assert.match(h.root.innerHTML,/role="status">[^<]*challenge/i);
    assert.equal(typeof retry.onclick,'function');
    retry.onclick();
    await turns(()=>h.root.innerHTML.includes('data-form="adaptive-answer"'));
    assert.equal(h.requestCount,2);
    assert.equal(h.completed,undefined);
    assert.match(h.root.innerHTML,/data-challenge-progress>Recall · 1 of 10/);
  });
}

test('adaptive questions use the shared session shell and isolated controls', async t => {
  for (const pathway of ['meaning', 'context']) {
    const h = fixture(t, {pathway});
    await h.journey.start();
    const recall = h.root.innerHTML;
    assert.match(recall, /vocab-shell--session/);
    assert.match(recall, /class="vocab-topbar" aria-label=/);
    assert.match(recall, /Cambridge IGCSE ESL 0511/);
    assert.match(recall, /class="vocab-question-card/);
    assert.match(recall, /data-action="adaptive-exit"/);
    assert.match(recall, /data-form="adaptive-answer"/);
    assert.doesNotMatch(recall, /data-form="vocabulary-answer"|data-action="(?:leave-session|next-question)"|Stage 1 of 5/);
    assert.match(recall, /Stage 1 of 2/);
    assert.match(recall, /Recall · 1 of 10 · Set 1/);
    assert.match(recall, pathway === 'meaning' ? /Definition/ : /Sentence/);
    for (let i = 0; i < 10; i++) {
      h.input.value = 'answer';
      h.form.onsubmit({preventDefault(){}});
      const next = i === 9 ? 'Mastery · 1 of 10' : `Recall · ${i + 2} of 10`;
      await turns(() => h.root.innerHTML.includes(next));
    }
    assert.match(h.root.innerHTML, /Stage 2 of 2/);
    assert.match(h.root.innerHTML, pathway === 'meaning' ? /Meaning and context/ : /Passage/);
  }
});

test('leaving via the adaptive Unit control exits without submitting or settling', async t => {
  const h = fixture(t);
  await h.journey.start();
  h.elements.get('[data-action="adaptive-exit"]').onclick();
  assert.equal(h.exits,1);
  assert.equal(h.requestCount,1);
  assert.deepEqual(h.acceptedPayloads,[]);
});

test('the adaptive visual revision is carried through the cached entry points', () => {
  const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.match(source('vocabulary.html'),/router\.js\?v=[^"]+adaptive-visual-r1-toolbar-gallery-v1-click-v1-merit-integrity-v1-unified-reporting-v1-exam-v1-numbered-merits-v2-sandbox-v1-skills-v2-portrait-effects-v1-unit-entry-scroll-v1-pathway-alignment-v1-homework-revision-p0-r1-durable-p0-v1-phase3c-targeted-v1"/);
  assert.match(source('vocabulary.html'),/vocabulary-study-app\.css\?v=adaptive-visual-r1"/);
  assert.match(source('vocabulary.html'),/pathway-question-progress\.js\?v=adaptive-visual-r1"/);
  const router = source('src/vocabulary/router.js');
  assert.equal((router.match(/import\('\.\/app\.js\?v=[^']+adaptive-visual-r1-toolbar-gallery-v1-click-v1-merit-integrity-v1-exam-v1-numbered-merits-v2-sandbox-v1-skills-v2-portrait-effects-v1-unit-entry-scroll-v1-pathway-alignment-v1-homework-revision-p0-r1-durable-p0-v1-phase3c-targeted-v1'\)/g) ?? []).length,2);
  const app = source('src/vocabulary/app.js');
  assert.match(app,/adaptive-journey\.js\?v=[^']+adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1'/);
  for (const text of [router,app,source('src/vocabulary/adaptive-journey.js')]) {
    assert.match(text,/views\.js\?v=unit10-bank-count-v1-adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1'/);
  }
});
