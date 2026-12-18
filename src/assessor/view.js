import { escapeHtml as e } from '../views/html.js';
// Original summaries of Cambridge 0511/11, May/June 2024, pp. 9–10; not reproduced descriptors.
export const RUBRIC = Object.freeze({
  Content: [
    [5,6,'Complete, relevant response; style suits the task and reader; ideas are explored in depth.'],
    [3,4,'Most task requirements are met; suitable style and audience awareness; ideas have support.'],
    [1,2,'Only some requirements are addressed; style or audience awareness is inconsistent; ideas need detail.'],
    [0,0,'Nothing merits a content mark.']
  ],
  Language: [
    [7,9,'Communicates effectively using varied vocabulary and sentence patterns; errors rarely affect meaning; strong cohesion.'],
    [4,6,'Meaning is clear; some ambitious language alongside familiar forms; generally accurate, connected writing.'],
    [1,3,'Meaning is sometimes unclear; basic vocabulary and sentences; errors disrupt understanding and linking is limited.'],
    [0,0,'Nothing merits a language mark.']
  ]
});
export const bandFor = (criterion, mark) => Number.isInteger(mark) ? RUBRIC[criterion]?.find(([min,max]) => mark >= min && mark <= max) : undefined;
const rangeLabel = ([min,max]) => min === max ? String(min) : min + '–' + max;
export const countAssessorWords = text => (String(text ?? '').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
function rubricPanel() {
  const rows = name => RUBRIC[name].map(band => `<li data-rubric-band="${name}-${band[0]}"><strong>${rangeLabel(band)}</strong><span>${band[2]}<span class="assessor-awarded" hidden>AI estimate: this band</span></span></li>`).join('');
  return `<details class="admin-card assessor-rubric" open><summary>Cambridge marking criteria</summary>
  <p class="muted">Original summaries of 0511/11, May/June 2024, Questions 16–17. <a href="https://www.cambridgeinternational.org/Images/523233-june-2024-mark-scheme-paper-11.pdf#page=9" target="_blank" rel="noopener noreferrer">Official mark scheme (pp. 9–10)</a>.</p>
  <fieldset class="assessor-rubric-tabs"><legend>Marking bands</legend>
  <input type="radio" id="rubric-content" name="rubric-criterion" checked><label for="rubric-content">Content /6</label>
  <input type="radio" id="rubric-language" name="rubric-criterion"><label for="rubric-language">Language /9</label>
  <section class="rubric-content"><h3>Task fulfilment · Development of ideas</h3><ul>${rows('Content')}</ul></section>
  <section class="rubric-language"><h3>Range and accuracy · Organisation</h3><ul>${rows('Language')}</ul></section></fieldset></details>`;
}
export function highlightRubric(root, result) {
  for (const row of root.querySelectorAll('[data-rubric-band]')) {
    const [criterion, lower] = row.dataset.rubricBand.split('-');
    const mark = criterion === 'Content' ? result?.contentMark : result?.languageMark;
    const band = bandFor(criterion, mark);
    const awarded = band?.[0] === Number(lower);
    row.classList.toggle('is-awarded', awarded);
    row.querySelector('.assessor-awarded').hidden = !awarded;
  }
}

export const PRACTICE_TASKS = {
  email:{label:'Informal email',task:'Write an email to a friend about a new school club. Explain why you joined, describe an activity you enjoyed, and invite your friend to try it. Write 120–160 words.'},
  article:{label:'Article',task:'Your school magazine wants an article about learning something outside the classroom. Describe an experience, explain what you learned and discuss its value. Write 120–160 words.'},
  report:{label:'Report',task:'Write a report for your headteacher about the school library. Describe its strengths, identify an area to improve and recommend a practical change with reasons. Write 120–160 words.'},
  essay:{label:'Essay',task:'Your class has discussed whether schools should organise more outdoor activities. Write an essay giving your view and supporting it with reasons and examples. Consider another viewpoint. Write 120–160 words.'},
  review:{label:'Review',task:'Write a review of a science museum for your school magazine. Describe the exhibits and atmosphere, explain your opinion with reasons, and recommend a visit or explain why not. Write 120–160 words.'}
};
export function isAssessmentStaff(profile) {
  return profile?.active === true && profile.must_change_password !== true && ['teacher','admin'].includes(profile.role);
}
export function renderAssessor(root, profile) {
  if (!isAssessmentStaff(profile)) {
    root.innerHTML = '<section class="shell"><h1>Staff access required</h1><p>An active teacher or admin account is required.</p><button class="button" data-action="admin-back">Back to Hub</button></section>';
    return false;
  }
  root.innerHTML = `<section class="shell assessor-shell"><header class="admin-header"><div><p class="eyebrow">Teacher tools · Cambridge IGCSE ESL 0511</p><h1>Writing assessor</h1><p class="muted">Teacher workspace · Cambridge-aligned AI estimates</p></div><button type="button" class="button button--ghost" data-assessor-back>Back to Hub</button></header>
  <div class="assessor-scores assessor-framework" aria-label="Assessment marking framework"><dl class="admin-card assessor-score-content"><dt>Content</dt><dd>— <small>/ 6</small></dd><div class="assessor-band">Task achievement</div></dl><dl class="admin-card assessor-score-language"><dt>Language</dt><dd>— <small>/ 9</small></dd><div class="assessor-band">Range and accuracy</div></dl><dl class="admin-card assessor-score-total"><dt>Total</dt><dd>— <small>/ 15</small></dd><div class="assessor-band">Estimated mark</div></dl></div><div class="notice assessor-privacy"><strong>Use anonymised writing only.</strong> Remove names, email addresses, candidate numbers and identifying details from both boxes. Cloudflare AI processes the writing; the Hub saves neither drafts nor results. Clear before sharing your device.</div>
  <form class="admin-card form-stack assessor-form" data-assessor-form autocomplete="off">
    <div class="assessor-task-controls"><label for="assessor-practice">Original practice task (optional)<select id="assessor-practice" data-assessor-practice><option value="">Enter your own task</option>${Object.entries(PRACTICE_TASKS).map(([key,value])=>`<option value="${key}">${e(value.label)} practice task</option>`).join('')}</select></label>
    <label for="assessor-type">Writing type<select id="assessor-type" name="taskType">${Object.entries(PRACTICE_TASKS).map(([key,value])=>`<option value="${key}">${e(value.label)}</option>`).join('')}</select></label></div>
    <label for="assessor-task">Writing task<textarea id="assessor-task" name="task" rows="3" required minlength="10" maxlength="3000" spellcheck="false" autocomplete="off" placeholder="Include the task points, intended audience and purpose."></textarea></label>
    <label for="assessor-response">Anonymised response<textarea id="assessor-response" name="response" rows="8" required minlength="4" maxlength="6000" spellcheck="false" autocomplete="off" aria-describedby="assessor-length"></textarea></label>
    <div class="assessor-length-row"><p class="muted" id="assessor-length">Exam target: 120–160 words. Shorter or longer drafts can be reviewed; word count is not an automatic deduction. Limit: 6,000 characters per response.</p><output data-assessor-word-count for="assessor-response">0 words</output></div>
    <label class="assessor-consent"><input type="checkbox" name="privacyConfirmed" required> I have removed identifying details and am authorised to submit this anonymised writing for AI processing.</label>
    <div class="admin-actions"><button class="button button--primary" type="submit">Assess writing</button><button class="button" type="button" data-assessor-clear>Clear writing and feedback</button></div>
    <p class="muted">Two AI calls per assessment. The shared Cloudflare Free allowance is limited; there are no automatic retries.</p>
  </form>${rubricPanel()}<div data-assessor-progress hidden></div><p data-assessor-status role="status" aria-live="polite"></p><section data-assessor-result aria-live="polite"></section>
</section>`;
  return true;
}
const UNVERIFIED_NOTE = 'The checker could not confirm these. They are model suggestions, not verified errors: please check each one yourself before you use it with the student.';
const PARTIAL_NOTICE = 'Specific feedback could not be verified for this response. Please ask your teacher to review it.';
export function renderAssessmentResult(root, result) {
  const LABELS = { error:['Language error', 'Correction'], style:['Optional style suggestion', 'Example revision (one possible way)'] };
  const item = value => {
    const [tag, suggestionLabel] = (Object.hasOwn(LABELS, value.type) ? LABELS[value.type] : [null, 'Example']);
    return `<li>${tag ? `<p class="assessor-tag"><strong>${e(tag)}</strong></p>` : ''}<blockquote>${e(value.quote)}</blockquote><p>${e(value.advice)}</p>${typeof value.suggestion === 'string' && value.suggestion ? `<p class="assessor-suggestion"><strong>${e(suggestionLabel)}:</strong> ${e(value.suggestion)}</p>` : ''}</li>`;
  };
  const points = (title, values) => `<section class="admin-card"><h3>${title}</h3>${values.length ? `<ul>${values.map(item).join('')}</ul>` : '<p class="muted">None identified with verified evidence.</p>'}</section>`;
  const scores = `<div class="assessor-scores">${[['Content',result.contentMark,6],['Language',result.languageMark,9],['Total',result.totalMark,15]].map(([label,value,max])=>`<dl class="admin-card assessor-score-${label.toLowerCase()}"><dt>${label}</dt><dd>${e(value)} <small>/ ${max}</small></dd>${label !== "Total" && bandFor(label,value) ? `<div class="assessor-band">Band ${rangeLabel(bandFor(label,value))}</div>` : ""}</dl>`).join('')}</div>`;
  // Possible errors the Worker could not demonstrate. The quotation is verified (it is in the response); the correction is only a model suggestion,
  // and the model's explanation is deliberately NOT shown. Kept apart from the verified feedback and labelled for the teacher.
  const candidates = (Array.isArray(result.quotedErrorCandidatesRequireTeacherReview) ? result.quotedErrorCandidatesRequireTeacherReview : [])
    .filter(item => item?.demonstrable === false && typeof item.quote === 'string' && typeof item.correction === 'string').slice(0, 3);
  const unverified = candidates.length ? `<details class="admin-card assessor-unverified assessor-teacher-only"><summary><strong>Teacher only: possible errors to check (not verified)</strong></summary><p class="muted">${e(UNVERIFIED_NOTE)}</p><ul>${candidates.map(item => `<li>${item.kind === 'optional_style' ? '<p class="assessor-tag"><strong>Optional wording change (not a grammar mistake)</strong></p>' : ''}<blockquote>${e(item.quote)}</blockquote><p>${item.correction.trim() ? `<strong>${item.kind === 'optional_style' ? 'Possible alternative' : 'Suggested correction (unverified)'}:</strong> ${e(item.correction)}` : '<strong>No usable suggestion.</strong> Check this wording yourself.'}</p></li>`).join('')}</ul></details>` : '';
  const reasons = `<section class="admin-card"><h3>Content</h3><p>${e(result.contentReason)}</p><h3>Language</h3><p>${e(result.languageReason)}</p></section>`;
  // Neutral word-count notice: shown only when the response is well below the task's recommended length. It never changes a mark.
  const notice = result.lengthNotice, lengthCard = notice && typeof notice.message === 'string' ? `<section class="admin-card"><h3>Length</h3><p>${e(notice.message)}</p>${typeof notice.suggestion === 'string' && notice.suggestion ? `<p>${e(notice.suggestion)}</p>` : ''}</section>` : '';
  if (result.feedbackVerified === false) {
    // Partial result: marks and verified evidence only. The notice is fixed text and never implies the student made no mistakes.
    const evidence = (Array.isArray(result.verifiedEvidence) ? result.verifiedEvidence : []).filter(item => typeof item?.quote === 'string');
    root.innerHTML = `<div class="assessor-result"><h2>Assessment estimate (pending teacher review)</h2><p class="muted">AI estimate · not independently calibrated</p>${scores}<section class="admin-card assessor-unverified" role="alert"><h3>Feedback not verified</h3><p>${e(PARTIAL_NOTICE)}</p></section><div class="assessor-feedback">${reasons}${evidence.length ? `<section class="admin-card"><h3>Verified evidence from the response</h3><ul>${evidence.map(item => `<li><blockquote>${e(item.quote)}</blockquote></li>`).join('')}</ul></section>` : ''}</div>${lengthCard}<p class="notice">Experimental estimate, pending teacher review. Not a Cambridge examiner grade.</p>${unverified}</div>`;
    return;
  }
  root.innerHTML = `<div class="assessor-result"><h2>Assessment estimate</h2><p class="muted">AI estimate · teacher judgement required · not independently calibrated</p>${scores}<div class="assessor-feedback">${reasons}${points('Strengths',result.strengths)}${points('Improvements',result.improvements)}${result.improvements.some(item => item.type === 'error') ? '<p class="muted">This is not a full list of mistakes: it shows only the errors that could be checked with certainty. Read your writing again for others.</p>' : ''}</div>${lengthCard}${typeof result.nextStep === 'string' && result.nextStep.trim() ? `<section class="admin-card"><h3>Your writing target</h3><p>${e(result.nextStep)}</p></section>` : ''}<p class="notice">${e(result.warning ?? 'Experimental teacher-only estimate; review before using.')}</p>${unverified}</div>`;
}
