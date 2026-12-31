import { WRITING_RETENTION_UI_ENABLED } from '../writing/retention.js';
// Shared "Get My Feedback" panel for any writing app. An app supplies a small adapter:
//   mountStudentFeedback(host, { app:'email'|'review', getTask(), getResponse(), getClient(), onRevise?() })
// It reuses the assessor progress card, keeps nothing in storage and shows only an AI-estimated score (never teacher-only reasons).
import { createAssessmentProgress } from './progress.js';
import { requestFeedback, FeedbackError } from './student-client.js?v=review-score-notes-v1';
import { PRIVACY_SUMMARY, PRIVACY_DETAIL, PRIVACY_CONSENT } from './student-privacy-notice.js';
const el = (doc, tag, className, text) => { const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
export function renderStudentFeedback(doc, feedback, { onRevise, compact = false } = {}) {
  const box = el(doc, 'div', compact ? 'sf-result sf-result--compact' : 'sf-result');
  const panel = el(doc, 'section', 'sf-panel');
  panel.setAttribute('aria-label', 'Your feedback');
  const row = (kind, label) => { const r = el(doc, 'div', 'sf-row sf-row--' + kind); r.append(el(doc, 'h3', 'sf-label', label)); return r; };
  const quote = text => el(doc, 'blockquote', 'sf-quote', text);
  const scoreBlock = el(doc, 'div', 'sf-score');
  const sc = WRITING_RETENTION_UI_ENABLED ? feedback.scores : null;
  if (sc && !feedback.partial) {
    const tile = (name, value, max, total) => { const t = el(doc, 'div', 'sf-score__tile' + (total ? ' sf-score__tile--total' : '')); const v = el(doc, 'p', 'sf-score__value'); v.append(el(doc, 'strong', '', String(value)), el(doc, 'span', '', '/' + max)); t.append(el(doc, 'p', 'sf-score__name', name), v); return t; };
    const grid = el(doc, 'div', 'sf-score__grid'); grid.append(...(compact ? [tile('Total', sc.total, 15, true), tile('Content', sc.content, 6), tile('Language', sc.language, 9)] : [tile('Content', sc.content, 6), tile('Language', sc.language, 9), tile('Total', sc.total, 15, true)]));
    scoreBlock.append(el(doc, 'h3', 'sf-label', 'AI-estimated score'), grid);
    if (compact && feedback.scoreReasons) {
      const explanations = el(doc, 'div', 'sf-score-reasons');
      for (const [name, explanation] of [['Content', feedback.scoreReasons.content], ['Language', feedback.scoreReasons.language]]) {
        if (!explanation) continue;
        const line = el(doc, 'p', 'sf-score-reason');
        line.append(el(doc, 'strong', '', name + ': '), doc.createTextNode(explanation));
        explanations.append(line);
      }
      scoreBlock.append(explanations);
    }
    scoreBlock.append(el(doc, 'p', 'sf-score__note', compact ? 'AI estimate · not a Cambridge mark' : 'An AI estimate to guide your revision. It is not an official Cambridge mark.'));
    panel.append(scoreBlock);
  } else if (WRITING_RETENTION_UI_ENABLED) {
    scoreBlock.classList.add('sf-score--none'); scoreBlock.append(el(doc, 'h3', 'sf-label', 'AI-estimated score'), el(doc, 'p', 'sf-score__unavailable', 'Score unavailable')); panel.append(scoreBlock);
  }
  if (!WRITING_RETENTION_UI_ENABLED) panel.append(el(doc, 'p', 'sf-note', 'AI suggestions and writing checks · not a Cambridge assessment.'));
  if (feedback.partial) {
    if (feedback.lengthNotice) panel.append(el(doc, 'p', 'sf-length', feedback.lengthNotice.message));
    const r = el(doc, 'div', 'sf-row sf-row--notice');
    r.append(el(doc, 'h3', 'sf-label', 'No specific feedback this time'), el(doc, 'p', 'sf-advice', compact ? 'No reliable corrections found. Revise your writing or ask your teacher.' : 'We only show comments we can match to your exact words, and we could not do that for this version. This does not mean your writing has no mistakes. Try again after revising, or check it with your teacher.'));
    panel.append(r);
  } else {
    const n = feedback.lengthNotice;
    if (n) {
      const target = Number.isInteger(n.maximum) ? n.minimum + '\u2013' + n.maximum : 'at least ' + n.minimum;
      panel.append(el(doc, 'p', 'sf-length', compact ? n.wordCount + ' words · target ' + target : n.wordCount + ' words: the task asks for ' + target + '. Add a reason, example or detail to each point to develop your ideas.'));
    }
    const best = feedback.strengths[0];
    if (best) { const r = row('good', best.source==='writing_check' ? 'Strength · writing check' : 'Strength'); r.append(quote(best.quote), el(doc, 'p', 'sf-advice', best.advice)); panel.append(r); }
    const fixes = feedback.improvements.slice(0, 2);
    if (fixes.length) {
      const label = fixes.every(item => item.type !== 'error') ? 'Improve your writing' : (fixes.length > 1 ? 'Corrections' : 'Correction'); const r = row('fix', label); const ul = el(doc, 'ul', 'sf-list');
      fixes.forEach(item => {
        const li = el(doc, 'li', 'sf-fix');
        if (item.type === 'error' && item.suggestion) {
          const change = el(doc, 'p', 'sf-change');
          const wrong = el(doc, 'span', 'sf-wrong', item.quote); const right = el(doc, 'span', 'sf-right', item.suggestion);
          wrong.prepend(el(doc, 'span', 'sf-sr', 'Incorrect: ')); right.prepend(el(doc, 'span', 'sf-sr', 'Correct: '));
          change.append(wrong, el(doc, 'span', 'sf-arrow', '\u2192'), right); li.append(change);
        } else {
          if (item.type !== 'error') li.append(el(doc, 'p', 'sf-tag', item.source==='guided_revision' ? 'Guided revision' : compact ? 'Optional improvement' : 'Optional wording change'));
          li.append(quote(item.quote));
          if (item.suggestion) { const s = el(doc, 'p', 'sf-suggestion'); s.append(el(doc, 'strong', '', 'You could write: '), doc.createTextNode(item.suggestion)); li.append(s); }
        }
        li.append(el(doc, 'p', 'sf-advice', item.advice)); ul.append(li);
      });
      r.append(ul); panel.append(r);
    }
    if (feedback.nextStep) { const r = row('next', 'Next step'); r.append(el(doc, 'p', 'sf-advice', feedback.nextStep)); panel.append(r); }
  }
  panel.append(el(doc, 'p', 'sf-note', compact ? 'AI may make mistakes. Check with your teacher.' : 'Based on the version you just sent. This is not a full list of mistakes, and AI can make errors, so check anything that seems wrong with your teacher.'));
  box.append(panel);
  if (onRevise) { const b = el(doc, 'button', 'sf-button sf-revise', 'Revise my writing'); b.type = 'button'; b.addEventListener('click', onRevise); box.append(b); }
  return box;
}
export function mountStudentFeedback(host, options) {
  const doc = host.ownerDocument; const win = doc.defaultView;
  const { app, getTask, getResponse, getClient, onRevise, onBusyChange, onVerifiedFeedback, request = requestFeedback, progressOptions = {}, compact = false, label = 'Get My Feedback' } = options;
  let busy = false, disposed = false, generation = 0, pending = null, count = 0;
  let cooldownUntil=0, cooldownTimer=null, blocked=false, cooldownReason='';
  const now=()=>Date.now();
  const section = el(doc, 'section', 'student-feedback');
  const title = el(doc, 'h2', 'sf-title', 'Get feedback on your writing');
  const lead = el(doc, 'p', 'sf-lead', WRITING_RETENTION_UI_ENABLED ? (compact ? 'See your score, fix one thing, then revise.' : 'Get an AI-estimated score, a strength, up to two corrections and one next step. Then revise and ask again.') : (compact ? 'Get specific suggestions, then revise.' : 'Get feedback on your writing, fix one or two things, then revise. You can still submit to your teacher without AI feedback.'));
  const privacy = el(doc, 'details', 'sf-privacy'); privacy.append(el(doc, 'summary', '', 'How your writing is used'), el(doc, 'p', '', WRITING_RETENTION_UI_ENABLED?'Your task and anonymised writing are sent securely to Cloudflare Workers AI for suggestions. AI feedback is not retained merely by asking for it; if you explicitly submit this version, the Hub may save it and its verified feedback for authorised teachers.':PRIVACY_SUMMARY));
  const list = el(doc, 'ul', 'sf-privacy-list'); (WRITING_RETENTION_UI_ENABLED?PRIVACY_DETAIL.map((line,i)=>i===2?'If you explicitly submit this exact version to your teacher, the Hub saves the writing and any verified AI feedback and estimated marks. Your class teacher and authorised administrators can see submitted versions. Teacher marks are separate; they are visible to you when returned.':line):PRIVACY_DETAIL).forEach(t => list.append(el(doc, 'li', '', t))); privacy.append(list);
  const consentLabel = el(doc, 'label', 'sf-consent'); const box = el(doc, 'input'); box.type = 'checkbox'; consentLabel.append(box, el(doc, 'span', '', PRIVACY_CONSENT));
  const button = el(doc, 'button', 'sf-button', label); button.type = 'button';
  const progressHost = el(doc, 'div', 'sf-progress'); progressHost.hidden = true;
  const status = el(doc, 'p', 'sf-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const result = el(doc, 'div', 'sf-output'); result.setAttribute('aria-live', 'polite');
  section.append(title, lead, privacy, consentLabel, button, progressHost, status, result); host.replaceChildren(section);
  const progress = createAssessmentProgress(progressHost, { label: 'Getting your feedback', ...progressOptions });
  // Optional: lets a page lock its own task controls while a request is in flight (apps that do not pass it are unaffected).
  const setBusy = value => { if (busy === value) return; busy = value; try { onBusyChange?.(value); } catch { /* a page callback must never break feedback */ } };
  const say = (message, tone = '') => { status.textContent = message; status.className = 'sf-status' + (tone ? ' sf-status--' + tone : ''); };
  function stopCooldown(){if(cooldownTimer!==null){win.clearInterval(cooldownTimer);cooldownTimer=null;}}
  function syncAvailability(){
    const remaining=Math.max(0,Math.ceil((cooldownUntil-now())/1000));
    button.disabled=busy||blocked||remaining>0;
    if(remaining>0){
      const display=remaining>=3600?Math.ceil(remaining/60)+' min':remaining+'s';
      button.textContent='Try again in '+display;
      status.className='sf-status sf-status--warn';
      status.textContent=cooldownReason+' Your writing is still here. Retry will be available when the countdown ends.';
    }else{
      button.textContent=blocked?'AI feedback not authorised':count?'Get feedback on my revised writing':label;
      if(cooldownUntil){cooldownUntil=0;stopCooldown();say('Ready to request feedback again.','ok');progress.reset();}
    }
  }
  function startCooldown(seconds,reason='Temporarily rate-limited.'){
    if(!Number.isFinite(seconds)||seconds<=0)return;
    cooldownUntil=Math.max(cooldownUntil,now()+seconds*1000);cooldownReason=reason;
    progress.reset();syncAvailability();
    if(cooldownTimer===null)cooldownTimer=win.setInterval(syncAvailability,250);
  }
  function clear() { const cancelled=busy&&pending;generation++; pending?.abort(); pending = null; setBusy(false);if(cancelled&&!disposed)startCooldown(100,'A previous request may still be running.'); progress.reset(); result.replaceChildren(); say(''); syncAvailability(); }
  async function run() {
    if (busy || disposed || blocked || cooldownUntil>now()) return;
    const response = String(getResponse() ?? ''), task = String(getTask() ?? '');
    if (task.trim().length < 10) { say('Choose your writing task first, so the feedback matches the question.', 'warn'); return; }
    if (response.trim().length < 4) { say('Write something first, then ask for feedback.', 'warn'); return; }
    if (!box.checked) { say('Please read how your writing is used and tick the box first.', 'warn'); box.focus?.(); return; }
    setBusy(true); button.disabled = true; button.textContent = 'Getting your feedback…'; result.replaceChildren(); say('');
    const current = ++generation; pending = new AbortController(); progress.start();
    try {
      const client = await getClient();
      const feedback = await request(client, { app, task, response, privacyNoticeAccepted: true }, { signal: pending.signal });
      if (disposed || current !== generation) return;
      await progress.succeed();
      if (disposed || current !== generation) return;
      if(onVerifiedFeedback&&feedback.receipt)onVerifiedFeedback({task,response,receipt:feedback.receipt});
      count++; result.append(renderStudentFeedback(doc, feedback, { onRevise, compact })); say(compact ? '' : 'Your feedback is ready.', 'ok');
    } catch (error) {
      if (disposed || current !== generation || error?.name === 'AbortError') return;
      const message = error instanceof FeedbackError ? error.message : 'We could not get your feedback this time. Your writing is still here and nothing was saved. Please try again in a minute.';
      if(error?.code==='not_available'||error?.code==='access_denied'){
        blocked=true;progress.reset();say(message,'warn');
      }else if(error?.code?.startsWith('rate_')){
        // An unknown upstream 429 has no reliable server expiry. Back off locally
        // for one minute, then allow an explicit retry; never automatic inference.
        const reason=error.code==='rate_busy'?'A previous request is still running.':error.code==='rate_daily'?'Your daily feedback allowance is used.':error.code==='rate_global'?'The shared daily feedback allowance is used.':error.code==='rate_global_busy'?'Many students are requesting feedback right now.':error.retryAfterSeconds>0?'Temporarily rate-limited.':'The service did not provide a retry time. Waiting briefly before an optional retry.';
        startCooldown(error.retryAfterSeconds>0?error.retryAfterSeconds:60,reason);
      }else{
        progress.fail(message, { timedOut: error?.code === 'timeout' }); say(message, 'error');
        status.classList.add('sf-sr');
      }
    } finally { if (!disposed && current === generation) { setBusy(false); pending = null; syncAvailability(); } }
  }
  button.addEventListener('click', run);
  const leave = () => clear(); win?.addEventListener('pagehide', leave);
  return { clear, dispose() { if (disposed) return; clear(); disposed = true; stopCooldown(); button.removeEventListener('click', run); win?.removeEventListener('pagehide', leave); host.replaceChildren(); } };
}


