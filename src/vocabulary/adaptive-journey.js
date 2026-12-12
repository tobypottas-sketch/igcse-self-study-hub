import { renderVocabularyQuestion } from './views.js?v=unit10-bank-count-v1-adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1';
import { createAttemptPersistence } from './attempt-persistence.js?v=durable-p0-v1';
import { encodeSlotAnswer, decodeSlotAnswer } from '../../supabase/functions/_shared/vocabulary-engine.js';

// Context Mastery is marked as a slot answer, so its single box travels as an encoded one-slot answer.
const slotted = question => question?.questionFamily === 'type_in_passage';

function adaptivePresentation(question) {
  const prompt = question.prompt;
  switch (question.questionFamily) {
    case 'type_word_from_definition':
      return { instruction:'Type the word that matches the definition.', source:{ label:'Definition', text:prompt } };
    case 'gloss_in_context_type':
      return { instruction:'Type the word that fits the meaning and the sentence.', source:{ label:'Meaning and context', text:prompt } };
    case 'type_missing_word':
      return { instruction:'Type the missing word.', source:{ label:'Sentence', text:prompt } };
    case 'type_in_passage':
      return { instruction:'Type the missing word in the passage.', source:{ label:'Passage', text:prompt } };
    default:
      return { instruction:'Type your answer.', source:{ label:'Question', text:prompt } };
  }
}

const routeKey = userId => 'vocabulary-adaptive-route:v1:' + userId;

export function readAdaptiveJourneyRoute(storage, userId) {
  try {
    const route = storage.getItem(routeKey(userId));
    return ['meaning','context'].includes(route) ? route : null;
  } catch { return null; }
}

export function createAdaptiveJourney({root,client,userId,pathway,setNumber,unitTitle='Transport',submit,onExit,onComplete,storage}) {
  const key = `vocabulary-adaptive:v1:${userId}:${pathway}:${setNumber}`;
  let challenge, pending, feedback, finished = false, closed = false, working = false;
  try { pending = JSON.parse(storage.getItem(key)); } catch { pending = null; }
  const clear = () => { storage.removeItem(key); pending = null; };
  async function request(action, fields={}) {
    const {data,error} = await client.functions.invoke('vocabulary-adaptive-action',{
      body:{action,pathway,setNumber,...fields}, timeout:15000
    });
    const response = error && typeof error.context?.json === 'function'
      ? await error.context.json().catch(() => null) : data;
    // The previous endpoint used this reason for both progression and database failures.
    if (response?.reason === 'issuance_not_eligible')
      throw new Error('Your challenge could not start. Try reconnecting, or tell your teacher if it keeps happening.');
    if (response?.reason === 'wallet_opening_required')
      throw new Error('Your challenge needs to be set up. Please tell your teacher, then reconnect.');
    if (!error && response?.ok === true) return response;
    if (error?.context?.status === 409 && response?.ok === true &&
        response.route === 'standard' && response.reason === 'curated_content_changed') return response;
    throw new Error('Could not connect to your challenge. Try reconnecting.');

  }
  function save(answer) {
    storage.setItem(key,JSON.stringify(answer));
    pending = answer;
  }
  const queue = createAttemptPersistence({
    submit,
    apply:(_entry,result) => { feedback = result.correct === true
      ? { correct:true, message:'Previous answer correct.' }
      : { correct:false, message:'Let’s practise this Set with support.' }; }
  });
  function render(status = null) {
    if (closed) return;
    const question = challenge?.questions?.[0];
    const stage = challenge?.stage;
    renderVocabularyQuestion(root, {
      unitNumber:4, unitTitle,
      pathwayId:pathway, pathwayStage:stage, sessionPosition:question?.position ?? (question ? 11 - challenge.questions.length : 1),
      question:question ? { type:question.questionFamily, responseMode:'text', answerLabel:'Type your answer' } : null,
      feedback,
      adaptive:{
        setNumber, status,
        presentation:status ? { instruction:status.title } : adaptivePresentation(question)
      }
    });
    const retry = root.querySelector('[data-challenge-retry]');
    if (retry) retry.onclick = () => void run(() => sync(challenge ? 'resume' : 'start'));
    const leave = () => {
      if (working && finished) return;
      closed = true;
      storage.removeItem(routeKey(userId));
      onExit();
    };
    root.querySelector('[data-action="adaptive-exit"]').onclick = leave;
    const returnButton = root.querySelector('[data-challenge-return]');
    if (returnButton) returnButton.onclick = leave;
    if (status) {
      if (status.action) (retry ?? returnButton)?.focus?.();
      return;
    }
    const form = root.querySelector('[data-form="adaptive-answer"]');
    const input = form.elements.answer;
    const saved = pending?.adaptiveQuestionId === question.questionId ? pending.rawAnswer : '';
    input.value = slotted(question) ? (decodeSlotAnswer(saved)?.[0] ?? '') : saved;
    form.onsubmit = event => {
      event.preventDefault();
      event.stopPropagation?.();
      const typed = input.value.trim();
      if (!typed || working) return;
      const rawAnswer = slotted(question) ? encodeSlotAnswer([typed]) : typed;
      void run(async () => {
        save({
          attemptId:crypto.randomUUID(), adaptiveChallengeId:challenge.challengeId, adaptiveQuestionId:question.questionId,
          rawAnswer, occurrenceId:question.occurrenceId, questionType:question.questionFamily,
          contentSource:question.contentSource, contextId:question.contextId,
          pathwayId:pathway, pathwayStage:challenge.stage, servedPathwayStage:challenge.stage,
          firstAttempt:true, productive:true, supportLevel:'none'
        });
        form.setAttribute?.('aria-busy','true');
        input.readOnly = true;
        const button = form.querySelector?.('button[type="submit"]');
        if (button) {
          button.disabled = true;
          button.textContent = 'Checking…';
        }
        await send();
      });
    };
    input.focus({preventScroll:true});
  }
  async function finish(outcome) {
    clear();
    storage.removeItem(routeKey(userId));
    if (outcome === 'mastered') {
      finished = true;
      feedback = null;
      render({ title:'Adaptive Challenge complete', message:'You completed Recall and Mastery.', action:'return', completed:true });
    }
    await onComplete(outcome);
    if (!finished) closed = true;
  }
  async function sync(action) {
    const data = await request(action);
    if (closed) return;
    if (data.route === 'standard') return finish(data.reason === 'completed_verified' ? 'mastered' : 'standard');
    if (data.route !== 'accelerated' || !Array.isArray(data.questions) || !Array.isArray(data.committedAttempts))
      throw new Error('Challenge progress is unavailable.');
    challenge = data;
    storage.setItem(routeKey(userId),pathway);
    if (pending && (!data.questions.some(q => q.questionId === pending.adaptiveQuestionId) ||
        data.challengeId !== pending.adaptiveChallengeId)) clear();
    if (data.committedAttempts.some(a => a.correct !== true || a.assisted) || !data.questions.length) {
      const settled = await request('settle',{challengeId:data.challengeId,stage:data.stage});
      if (closed) return;
      if (settled.nextAction === 'start_mastery') {
        render({ title:'Recall complete', message:'Preparing Mastery.' });
        return sync('resume');
      }
      if (settled.nextAction === 'set_completed') return finish('mastered');
      if (settled.nextAction === 'resume_standard' || settled.route === 'standard') {
        render({ title:'Continue with support', message:'Preparing your next learning activity.' });
        return finish('standard');
      }
      throw new Error('Challenge progress is still being checked. Try reconnecting.');
    }
    if (pending?.adaptiveQuestionId === data.questions[0].questionId) {
      render({ title:'Recovering your saved answer…', message:'Checking your challenge progress.' });
      return send();
    }
    render();
  }
  async function send() {
    if (queue.pending) {
      // The authoritative resume read has reconciled any request whose response was lost.
      queue.reset({force:true});
    }
    await queue.enqueue({payload:pending});
    if (closed) return;
    if (queue.blocked) throw new Error('Your answer is saved on this device. Reconnect to retry it.');
    clear();
    await sync('resume');
  }
  async function run(work) {
    if (working || closed) return;
    working = true;
    try { await work(); }
    catch (error) { if (!closed) render({ title:'Reconnect to your challenge', message:error.message, action:'retry' }); }
    finally { working = false; }
  }
  return {start:() => run(() => {
    render({ title:'Loading your challenge…', message:'Preparing your activity.' });
    return sync('start');
  })};
}
