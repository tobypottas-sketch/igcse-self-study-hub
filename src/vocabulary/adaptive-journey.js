import { createAttemptPersistence } from './attempt-persistence.js';
import { encodeSlotAnswer, decodeSlotAnswer } from '../../supabase/functions/_shared/vocabulary-engine.js';

// Context Mastery is marked as a slot answer, so its single box travels as an encoded one-slot answer.
const slotted = question => question?.questionFamily === 'type_in_passage';

const routeKey = userId => 'vocabulary-adaptive-route:v1:' + userId;

export function readAdaptiveJourneyRoute(storage, userId) {
  try {
    const route = storage.getItem(routeKey(userId));
    return ['meaning','context'].includes(route) ? route : null;
  } catch { return null; }
}

export function createAdaptiveJourney({root,client,userId,pathway,setNumber,submit,onExit,onComplete,storage}) {
  const key = `vocabulary-adaptive:v1:${userId}:${pathway}:${setNumber}`;
  let challenge, pending, feedback, closed = false, working = false;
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
    apply:(_entry,result) => { feedback = result.correct === true ? 'Correct.' : 'Let’s practise this Set with support.'; }
  });
  function render(error, title='Vocabulary challenge') {
    if (closed) return;
    root.innerHTML = '<main class="vocab-shell"><section class="vocab-question"><p class="vocab-kicker">UNIT 4 · VOCABULARY</p><h2></h2><p data-challenge-progress></p><p role="status"></p><form><label>Type your answer<input name="answer" maxlength="500" required autocomplete="off" spellcheck="false"></label><button class="vocab-button vocab-button--primary">Check answer</button></form><button class="vocab-button" type="button" data-challenge-retry>Reconnect</button><button class="vocab-back" type="button" data-challenge-exit>Back to Unit</button></section></main>';
    const question = challenge?.questions?.[0];
    root.querySelector('h2').textContent = title;
    root.querySelector('[role="status"]').textContent = error || feedback || '';
    root.querySelector('[data-challenge-progress]').textContent = question
      ? `${challenge.stage === 'recall' ? 'Recall' : 'Mastery'} · ${10 - challenge.questions.length + 1} of 10 · Set ${setNumber}` : '';
    const form = root.querySelector('form');
    form.hidden = Boolean(error || !question);
    root.querySelector('[data-challenge-retry]').hidden = !error;
    root.querySelector('[data-challenge-retry]').onclick = () => void run(() => sync(challenge ? 'resume' : 'start'));
    root.querySelector('[data-challenge-exit]').onclick = () => { closed = true; storage.removeItem(routeKey(userId)); onExit(); };
    if (!question || error) return;
    const input = form.elements.answer;
    const saved = pending?.adaptiveQuestionId === question.questionId ? pending.rawAnswer : '';
    input.value = slotted(question) ? (decodeSlotAnswer(saved)?.[0] ?? '') : saved;
    const label = document.createElement('p');
    label.textContent = question.prompt;
    form.before(label);
    form.onsubmit = event => {
      event.preventDefault();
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
        await send();
      });
    };
    input.focus();
  }
  async function finish(outcome) {
    clear();
    storage.removeItem(routeKey(userId));
    await onComplete(outcome);
    closed = true;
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
      if (settled.nextAction === 'start_mastery') return sync('resume');
      if (settled.nextAction === 'set_completed') return finish('mastered');
      if (settled.nextAction === 'resume_standard' || settled.route === 'standard') return finish('standard');
      throw new Error('Challenge progress is still being checked. Try reconnecting.');
    }
    if (pending?.adaptiveQuestionId === data.questions[0].questionId) return send();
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
    catch (error) { if (!closed) render(error.message); }
    finally { working = false; }
  }
  return {start:() => run(() => {
    render(null,'Loading your challenge…');
    return sync('start');
  })};
}
