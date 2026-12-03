import test from 'node:test';
import assert from 'node:assert/strict';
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
  const root = {querySelector(selector) {
    if(selector==='form') return form;
    if(!elements.has(selector))elements.set(selector,{});
    return elements.get(selector);
  }};
  const previousDocument = globalThis.document;
  globalThis.document = {createElement:()=>({})};
  t.after(()=>{ globalThis.document = previousDocument; });
  let saved = stored && JSON.stringify(stored);
  const isPending = key => key.startsWith('vocabulary-adaptive:');
  const storage = {getItem:key=>isPending(key) ? saved : null,
    setItem(key,value){if(isPending(key))saved=value;},
    removeItem(key){if(isPending(key))saved=null;}};

  let stage='recall', accepted=[], completed, requestCount=0;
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
      questionId:stage+i,occurrenceId:'o'+i,prompt:'Type the word',
      questionFamily:stage==='recall'?'type_word_from_definition':pathway==='context'?'type_in_passage':'gloss_in_context_type',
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
    },onComplete:outcome=>{completed=outcome;},onExit(){}});
  return {journey,form,input,elements,acceptedPayloads,get completed(){return completed;},get saved(){return saved;},get requestCount(){return requestCount;}};
}

test('browser challenge sends 20 distinct stage assignments and waits for server settlement',async t=>{
  const h=fixture(t);
  await h.journey.start();
  for(let i=0;i<20;i++){
    h.input.value='answer';
    const r=h.requestCount;
    h.form.onsubmit({preventDefault(){}});
    h.form.onsubmit({preventDefault(){}});
    await turns(()=>h.requestCount>r);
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
    await turns(()=>h.requestCount>r);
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
    assert.equal(h.form.hidden,true);
    const retry=h.elements.get('[data-challenge-retry]');
    assert.match(h.elements.get('[role="status"]').textContent,/challenge/i);
    assert.equal(typeof retry.onclick,'function');
    retry.onclick();
    await turns(()=>!h.form.hidden);
    assert.equal(h.requestCount,2);
    assert.equal(h.completed,undefined);
    assert.match(h.elements.get('[data-challenge-progress]').textContent,/^Recall · 1 of 10/);
  });
}
