import { escapeHtml as h } from '../views/html.js';

export function panel(root, title, body, label = 'Demo Mode') {
  root.innerHTML = `<main class="demo-panel vocab-shell"><header class="vocab-topbar"><a class="vocab-back vocab-back--chip" href="#home">← Hub</a><span>Cambridge IGCSE ESL 0511</span></header>
    <section class="vocab-question-card"><p class="vocab-kicker">${h(label)}</p><h1>${h(title)}</h1>${body}</section></main>`;
}

const prompts = {
  email: ['Informal Email Writing Studio', 'You spent a day volunteering with a friend. Write an email to another friend. Describe what you did, explain what surprised you and invite your friend to join next time.', 'Use an informal greeting', 'Cover all three bullet points', 'Close naturally'],
  essay: ['Essay Writing Studio', 'Your class has discussed whether students should volunteer in their local community. Write an essay explaining your view and supporting it with examples.', 'Introduce the issue', 'Support each point with an example', 'Reach a clear conclusion'],
  review: ['Review Writing Studio', '', 'Introduce the place and your overall impression', 'Evaluate it with specific evidence', 'Recommend it to a suitable audience']
};

export async function writing(root, kind, store, isCurrent) {
  const [title, task, ...checks] = prompts[kind];
  const sample = kind === 'review' ? (await import('../writing/content/review-exam.js')).examMocks[0] : null;
  if (!isCurrent()) return;
  panel(root, title, `<img class="demo-writing-art" src="assets/writing/academy-hero-768.webp" alt="" width="768">
    <h2>Practice task</h2><p>${h(sample?.prompt ?? task + ' Write 120–160 words.')}</p>
    ${sample ? `<details><summary>Read a model review</summary><p class="demo-model">${h(sample.example)}</p></details>` : ''}
    <label for="demo-plan">Plan your response</label><textarea id="demo-plan" rows="3" maxlength="5000"></textarea>
    <label for="demo-draft">Your draft</label><textarea id="demo-draft" rows="8" maxlength="9000"></textarea>
    <p role="status" data-words></p><fieldset><legend>Review checklist</legend>
    ${checks.map(check => `<label class="demo-check"><input type="checkbox"> ${h(check)}</label>`).join('')}</fieldset>
    <p>Drafts stay in this browser. Teacher and automated feedback are unavailable in this demo.</p>`, 'Writing Academy · Sample practice');
  const plan = root.querySelector('#demo-plan');
  const draft = root.querySelector('#demo-draft');
  const saved = store.read().drafts[kind];
  if (saved) {
    try { [plan.value, draft.value] = JSON.parse(saved); } catch { /* corrupt draft */ }
  }
  const count = () => { root.querySelector('[data-words]').textContent = `${draft.value.trim().match(/\S+/g)?.length ?? 0} words · Target 120–160`; };
  for (const box of [plan, draft]) box.addEventListener('input', () => {
    store.update(state => { state.drafts[kind] = JSON.stringify([plan.value, draft.value]); });
    count();
  });
  count();
}

export const diagnostic = [
  ['The coach encouraged Mia to try again. What did the coach do?', ['Gave her confidence', 'Asked her to stop', 'Ignored her'], 0],
  ['The shop is nearby. What does nearby mean?', ['Open all day', 'Close to here', 'Very busy'], 1],
  ['We need to reserve a seat. What does reserve mean?', ['Move it', 'Pay for it again', 'Arrange to keep it'], 2],
  ['The instructions were brief. How were they?', ['Short', 'Wrong', 'Difficult to read'], 0],
  ['Kai managed to finish on time. What happened?', ['Kai forgot', 'Kai succeeded', 'Kai arrived late'], 1],
  ['The club depends on volunteers. What does depends on mean?', ['Disagrees with', 'Competes with', 'Needs the support of'], 2]
].map(([prompt, options, answer]) => ({ prompt, options, answer }));

export function quiz(root, { title, label, questions, onFinish, opponent = null, onExit = '#home' }) {
  let index = 0;
  let score = 0;
  const started = performance.now();
  function finish() {
    onFinish(score, questions.length);
    const rival = opponent ? Math.floor(questions.length * .65) : null;
    panel(root, title, `<h2>${opponent ? (score > rival ? 'You won!' : score === rival ? 'It’s a draw' : 'Good effort') : 'Practice complete'}</h2>
      <p>You scored <strong>${score} / ${questions.length}</strong>.</p>
      ${opponent ? `<p>${h(opponent)} (simulated) scored ${rival} / ${questions.length}.</p>` : '<p>Results are saved only in this demo.</p>'}
      <a class="button" href="${h(onExit)}">Continue</a>`, label);
  }
  function draw() {
    if (index === questions.length) { finish(); return; }
    const question = questions[index];
    panel(root, title, `<p>Question ${index + 1} / ${questions.length}</p>
      <progress aria-label="Quiz progress" max="${questions.length}" value="${index}"></progress>
      ${opponent ? `<p>Playing ${h(opponent)} · Simulated opponent <span data-battle-time></span></p>` : ''}
      <h2>${h(question.prompt)}</h2>
      <div class="vocab-choice-grid">${question.options.map((option, position) =>
        `<button class="vocab-choice vocab-choice-card" type="button" data-demo-option="${position}">${h(option)}</button>`).join('')}</div>
      <p role="status" data-quiz-feedback></p><button type="button" class="button" data-quiz-next hidden>Next</button>`, label);
    const next = root.querySelector('[data-quiz-next]');
    const buttons = [...root.querySelectorAll('[data-demo-option]')];
    for (const [position, button] of buttons.entries()) button.onclick = () => {
      if (!next.hidden) return;
      const correct = position === question.answer;
      score += Number(correct);
      buttons.forEach(candidate => { candidate.disabled = true; });
      root.querySelector('[data-quiz-feedback]').textContent = correct ? 'Correct.' : 'Correct answer: ' + question.options[question.answer];
      next.hidden = false;
      next.focus();
    };
    next.onclick = () => { index += 1; draw(); };
    const timer = root.querySelector('[data-battle-time]');
    if (timer) {
      const tick = () => {
        if (!timer.isConnected) return;
        const remaining = Math.max(0, 60 - Math.floor((performance.now() - started) / 1000));
        timer.textContent = ' · ' + remaining + 's';
        if (remaining) setTimeout(tick, 250);
        else finish();
      };
      tick();
    }
  }
  draw();
}

const rivals = [
  { name: 'Amaya Flint', weekly: 65, overall: 830, wider: false },
  { name: 'Ivo Reed', weekly: 26, overall: 650, wider: false },
  { name: 'Leni Vale', weekly: 14, overall: 465, wider: false },
  { name: 'Niko Sable', weekly: 54, overall: 740, wider: true },
  { name: 'Mina Keel', weekly: 18, overall: 510, wider: true }
];

export function leaderboardRows(earned, scope = 'class', period = 'weekly') {
  return [...rivals.filter(row => scope === 'wider' || !row.wider),
    { name: 'Demo Student', weekly: earned, overall: 500 + earned, current: true }]
    .sort((a, b) => b[period] - a[period])
    .map((row, index) => ({ ...row, rank: index + 1, isYou: Boolean(row.current), xp: row[period] }));
}

export function leaderboard(root, earned, scope = 'class', period = 'weekly') {
  const rows = leaderboardRows(earned, scope, period);
  panel(root, 'Vocabulary Leaderboard', `<div class="demo-hub-actions">
    ${['class', 'wider'].map(id => `<button class="button" data-board-scope="${id}" aria-pressed="${id === scope}">${id === 'class' ? 'Class' : 'Wider demo'}</button>`).join('')}
    ${['weekly', 'overall'].map(id => `<button class="button" data-board-period="${id}" aria-pressed="${id === period}">${id === 'weekly' ? 'Weekly' : 'Overall'}</button>`).join('')}</div>
    <table class="demo-table"><thead><tr><th scope="col">Rank</th><th scope="col">Student</th><th scope="col">XP</th></tr></thead><tbody>
    ${rows.map((row, i) => `<tr${row.current ? ' aria-current="true"' : ''}><td>${i + 1}</td><td>${row.name}</td><td>${row[period]}</td></tr>`).join('')}</tbody></table>`, 'Fictional classmates');
  for (const button of root.querySelectorAll('[data-board-scope], [data-board-period]')) {
    button.onclick = () => leaderboard(root, earned, button.dataset.boardScope ?? scope, button.dataset.boardPeriod ?? period);
  }
}
