import { installGraphicsHandlers } from '../vocabulary/graphics-runtime.js';
import { renderHome } from '../views/home.js';
import { APP_CATALOGUE } from '../views/app-registry.js';
import { escapeHtml as h } from '../views/html.js';
import { openHomework } from '../homework/centre.js';
import { startStudentNotifications } from '../homework/student-notifications.js';
import { renderAchievementsSheet, renderPracticeSheet, renderVocabularyHome, renderVocabularyUnit, renderVocabularyQuestion, renderVocabularyWords, renderSessionSummary, supportiveFeedback, buildUnitProgress } from '../vocabulary/views.js';
import { VOCABULARY_PATHWAYS } from '../vocabulary/pathway-model.js';
import { buildMatchSet, checkMatchSet, newMatchState, tapMatchItem } from '../vocabulary/match-set.js';
import { applyEvidence, encodeSlotAnswer } from '../../supabase/functions/_shared/vocabulary-engine.js';
import { achievements } from '../vocabulary/engagement-model.js';
import { activityFamilies } from '../vocabulary/activity-families.js';
import { pathwayPracticeOptions } from '../vocabulary/pathway-choice.js';
import { updateLeaderboardModal } from '../vocabulary/rewards-leaderboard-modal.js';
import { renderSandboxShop, toggleShopEffectPreview } from '../vocabulary/rewards-sandbox-view.js';
import { applyRewardTheme, studentIdentityView, renderIdentityAvatar, decorateStudentIdentity } from '../vocabulary/rewards-equipped-home.js';
import { mountGames } from '../vocabulary/games/games-controller.js';
import '../vocabulary/foundational-interactions.js';
import { createDemoStore, missionXp } from './store.js';
import {renderMeritV3Home,simulatedMeritV3Balance} from '../vocabulary/merit-v3-ui.js?v=merit-v3-intro-v1';
import { catalogue } from './catalogue.js';
import { createDemoHomework } from './homework.js';
import { units } from './units.js';
import { loadUnit, mark, missionKey, questionsFor, setStage } from './vocabulary.js';
import { diagnostic, leaderboardRows, panel, quiz, writing } from './showcase.js';

const root = document.getElementById('vocabularyApp');
installGraphicsHandlers(root);
const store = createDemoStore(catalogue);
const localHomework = createDemoHomework(store);
const name = 'Demo Student';
const appNames = { essay: 'Essay Writing Studio', email: 'Informal Email Writing Studio', review: 'Review Writing Studio',
  reading: 'Reading', listening: 'Listening', paraphrasing: 'Paraphrasing', vocabulary: 'Vocabulary Builder' };
const apps = APP_CATALOGUE.map(({ id, keys }) => ({ app_key: keys[0], display_name: appNames[id], launch_url: '#' + id, enabled: true }));
const links = { shop: 'Rewards Shop', homework: 'My Homework', leaderboard: 'Leaderboard', battle: 'Class Battles', diagnostic: 'Vocabulary Diagnostic', achievements: 'Achievements' };
const button = (action, title) => `<button type="button" class="button" data-action="${action}">${title}</button>`;
let routeId = 0;
let incomingShown = false;
let dispose = () => {};
let currentUnit;
let session;
let category = 'themes';
let ownership = 'all';
let boardView = { scope: 'class', period: 'weekly' };
const achievementRows = () => achievements({ missions: Object.entries(store.read().missions).map(([key, score]) => {
  const [unitNumber, pathwayId, , stage] = key.split(':');
  return { unitNumber, pathwayId, stage, score, bestStreak: score === 10 ? 10 : 0 };
}) });

const go = path => { if (location.hash === '#' + path) void open(); else location.hash = path; };
const unitRoute = () => 'unit-' + currentUnit.unitNumber;
const earned = () => Object.values(store.read().missions).reduce((sum, score) => sum + missionXp(score), 0);
const sampleMastery = Object.freeze({ vocab_leisure: { status: 'mastered' }, vocab_preference: { status: 'building' } });

function home() {
  renderHome(root, { role: 'student', display_name: name, active: true }, apps, null, { demo: true, autoOpenMerits: false });
  const shop = store.shop();
  const welcome = root.querySelector('.home-hero__welcome');
  welcome.insertAdjacentHTML('beforeend', `<div class="demo-identity">${renderIdentityAvatar(studentIdentityView(shop, name))}<strong>${shop.wallet.available.toLocaleString()} demo XP</strong></div>`);
  const homework = root.querySelector('[data-action="homework-centre"]');
  homework.outerHTML = `<nav class="demo-hub-actions" aria-label="Student tools">${Object.entries(links)
    .map(([id, title]) => id === 'homework' ? button('homework-centre', title) : `<a class="button" href="#${id}">${title}</a>`).join('')}</nav>`;
  dispose = startStudentNotifications({ root, client: localHomework, isCurrent: () => true, autoOpen: false });
}

function unitOverview() {
  const unit = currentUnit;
  const state = store.read();
  const pathwayStates = Object.fromEntries(VOCABULARY_PATHWAYS.map(({ id }) => {
    const sets = unit.pathways[id] ?? [];
    const number = activeSet(unit, state, id);
    const placement = setStage(state, unit.unitNumber, id, number);
    return [id, { ...placement, available: sets.length > 0, coverageCount: sets.flat().length,
      totalCount: unit.total, mastered: sets.length > 0 && placement.mastered, set: { number, count: sets.length } }];
  }));
  renderVocabularyUnit(root, { ...unit, pathwayStates, progress: buildUnitProgress({
    occurrences: unit.content.occurrences, globalMastery: { ...sampleMastery, ...state.mastery }
  }) });
  root.querySelector('.vocab-pathways').insertAdjacentHTML('beforebegin', `<div class="demo-unit-tools">${button('demo-check', 'Unit Check')}</div>`);
  for (const button of root.querySelectorAll('[data-minutes]')) button.remove();
  decorateStudentIdentity(root, store.shop(), name);
}

function activeSet(unit, state, pathway) {
  const sets = unit.pathways[pathway] ?? [];
  const index = sets.findIndex((_, index) => !setStage(state, unit.unitNumber, pathway, index + 1).mastered);
  return index < 0 ? Math.max(1, sets.length) : index + 1;
}

function openSheet(html, trigger) {
  root.insertAdjacentHTML('beforeend', html);
  const backdrop = root.lastElementChild;
  const underlying = [...root.children].filter(node => node !== backdrop);
  underlying.forEach(node => { node.inert = true; });
  const close = () => {
    backdrop.remove();
    underlying.forEach(node => { node.inert = false; });
    trigger?.focus({ preventScroll: true });
  };
  backdrop.addEventListener('click', event => {
    if (event.target === backdrop || event.target.closest('[data-action^="close-"]')) close();
  });
  backdrop.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  backdrop.querySelector('[data-autofocus]')?.focus({ preventScroll: true });
}

function choosePractice(pathway, trigger) {
  const unit = currentUnit;
  const state = store.read();
  const set = activeSet(unit, state, pathway);
  const ids = new Set(unit.pathways[pathway]?.[set - 1]);
  const placement = setStage(state, unit.unitNumber, pathway, set);
  const options = pathwayPracticeOptions({ pathwayId: pathway, content: unit.content, globalMastery: state.mastery,
    wordStateFor: target => ids.has(target.occurrenceId) ? placement : { locked: true }
  }).map(option => {
    const ready = !placement.mastered && option.family.stageIds.includes(placement.currentStage) &&
      option.targets.length === ids.size && option.targets.every(row => row.stageId === placement.currentStage);
    return { ...option, status: ready ? 'ready' : 'locked',
      hint: ready ? null : option.hint ?? 'Available in a different stage' };
  });
  openSheet(renderPracticeSheet({ pathwayId: pathway, options }), trigger);
}

function start(pathway, set, review = false, family = null) {
  const unit = currentUnit;
  const ids = unit.pathways[pathway]?.[set - 1];
  if (!ids) return;
  const placement = setStage(store.read(), unit.unitNumber, pathway, set);
  const stage = review || placement.mastered ? 'recognise' : placement.currentStage;
  const phase = placement.phase;
  const questions = questionsFor(unit.content, pathway, ids, stage, String(Date.now()), !family && phase === 'recovery', family?.types);
  session = { pathway, set, stage, phase, questions, review: review || placement.mastered, index: 0, score: 0, evidence: {}, feedback: null };
  nextQuestion();
}

function nextQuestion() {
  const { questions, index } = session;
  if (index === questions.length) {
    const { pathway, set, stage, phase, review, score, evidence } = session;
    const key = missionKey(currentUnit.unitNumber, pathway, set, stage, phase);
    const previous = store.read().missions[key];
    if (!review) store.update(state => {
      state.missions[key] = Math.max(score, state.missions[key] ?? 0);
      Object.assign(state.mastery, evidence);
    });
    renderSessionSummary(root, { pathwayId: pathway, summary: { practised: questions.length, strengthened: score, needsAnotherLook: questions.length - score } });
    const gain = review ? 0 : Math.max(0, missionXp(score) - (previous === undefined ? 0 : missionXp(previous)));
    root.querySelector('[data-study-completion]').insertAdjacentHTML('beforeend', `<p role="status">${gain ? '+' + gain + ' demo XP' : 'Demo practice complete'} · ${store.shop().wallet.available.toLocaleString()} XP available</p>`);
    return;
  }
  session.feedback = null;
  session.match = buildMatchSet(questions[index].question);
  session.matchState = session.match ? newMatchState() : null;
  drawQuestion();
  root.querySelector('[data-study-question]').scrollIntoView({ block: 'start', behavior: 'instant' });
}

function drawQuestion() {
  const before = window.scrollY;
  const { pathway, stage, questions, index, score, feedback, match, matchState } = session;
  const { question, item } = questions[index];
  renderVocabularyQuestion(root, { unitNumber: currentUnit.unitNumber, unitTitle: currentUnit.unitTitle, question,
    term: item.term, pathwayId: pathway, pathwayStage: stage, sessionPosition: index + 1, sessionTotal: questions.length,
    sessionLabel: session.phase === 'recovery' ? 'Demo · Recovery' : session.phase === 'consolidate' ? 'Demo · Consolidate' : 'Demo practice', sessionScore: score, feedback, matchSet: feedback ? null : match, matchState,
    support: feedback && !feedback.correct ? { action: 'move_on' } : null });
  decorateStudentIdentity(root, store.shop(), name);
  window.scrollTo({ top: before, behavior: 'instant' });
}

function answer(value) {
  if (!session || session.feedback || !String(value ?? '').trim()) return;
  const current = session.questions[session.index];
  const correct = mark(current, value);
  const { item, question } = current;
  const previous = session.evidence[item.vocabularyId] ?? store.read().mastery[item.vocabularyId];
  session.evidence[item.vocabularyId] = applyEvidence(previous, { correct, strands: question.strands,
    evidenceStrength: question.evidenceStrength, productive: question.productive, firstAttempt: true });
  session.score += Number(correct);
  session.feedback = { correct, message: supportiveFeedback({ correct, term: item.term, meaning: item.coreMeaning, questionType: question.type }) };
  drawQuestion();
  root.querySelector('[data-action="next-question"]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function board() {
  const rows = leaderboardRows(earned(), boardView.scope === 'school' ? 'wider' : 'class', boardView.period === 'all' ? 'overall' : 'weekly');
  return { ok: true, demo: true, className: 'Fictional classmates', rows, me: rows.find(row => row.isYou) };
}

function shop(message = '', expanded = false) {
  const achievements = achievementRows();
  renderSandboxShop(root, store.shop(), { category, ownership, studentName: name, showEquippedIdentity: true, message,
    progress: { achievementsUnlocked: achievements.filter(row => row.unlocked).length, achievementsTotal: achievements.length },
    leaderboardView: { ...boardView, expanded }, leaderboard: board() });
  root.querySelector('[data-action="back-sandbox-home"]').textContent = '← Demo Hub';
  root.querySelector('.vocab-shop-test-note').textContent = 'DEMO XP · Purchases stay in this browser';
}

async function checks() {
  const id = routeId;
  const { unitCheckFor } = await import('../../content/vocabulary/checks/index.js');
  if (id !== routeId) return;
  const form = unitCheckFor(currentUnit.unitNumber)?.forms?.A;
  if (!form) { panel(root, 'Unit Check', '<p>This unit has no published check.</p>'); return; }
  const [{ renderUnitCheckScreen, renderUnitCheckReview }, { scoreCheck, feedbackForAttempt }] = await Promise.all([
    import('../vocabulary/unit-check-view.js'), import('../vocabulary/unit-check-model.js')
  ]);
  if (id !== routeId) return;
  const unitNumber = currentUnit.unitNumber;
  const answers = {};
  let questionIndex = 0;
  let finished = false;
  function draw() {
    root.innerHTML = renderUnitCheckScreen({ unitNumber, form, attemptNumber: 1, questionIndex, answers });
  }
  draw();
  root.onchange = event => {
    const input = event.target.closest('[data-unit-check-answer]');
    if (input) answers[input.dataset.questionId] = input.value;
  };
  root.onclick = event => {
    const target = event.target.closest('[data-unit-check-action]');
    const action = target?.dataset.unitCheckAction;
    if (!action) return;
    if (action === 'leave' || finished) { go(unitRoute()); return; }
    if (action === 'submit') {
      const missing = form.questions.findIndex(question => !String(answers[question.id] ?? '').trim());
      if (missing >= 0) { questionIndex = missing; draw(); return; }
      const scored = scoreCheck(form, answers);
      store.update(state => { state.results['check-' + unitNumber] = scored.score; });
      root.innerHTML = renderUnitCheckReview({ unitNumber, attemptNumber: 1, scored,
        feedback: feedbackForAttempt(form, scored.results, 1), locked: true });
      finished = true;
      return;
    }
    if (action === 'next') questionIndex += 1;
    if (action === 'previous') questionIndex -= 1;
    if (action === 'jump') questionIndex = Number(target.dataset.questionIndex);
    draw();
  };
  dispose = () => { root.onclick = null; root.onchange = null; };

}

function saveResult(key) {
  return score => store.update(state => { state.results[key] = score; });
}

async function open() {
  const id = ++routeId;
  dispose();
  dispose = () => {};
  session = null;
  window.scrollTo(0, 0);
  applyRewardTheme(root, store.shop());
  const route = location.hash.slice(1) || 'home';
  try {
    if (route === 'home') { home(); return; }
    if (route === 'shop') { shop(); return; }
    if (route === 'homework') {
      await openHomework({ mount: root, client: localHomework, staff: false, onBack: () => go('home'),
        practiceHref: unit => '#unit-' + Number(unit) });
      return;
    }
    if (route === 'achievements') {
      home();
      openSheet(renderAchievementsSheet(achievementRows()), root.querySelector('[href="#achievements"]'));
      return;
    }
    if (route === 'leaderboard') { shop('', true); return; }
    if (route === 'diagnostic') {
      panel(root, 'Vocabulary Diagnostic', '<p>Try six sample questions. Your result is illustrative.</p>' + button('start-diagnostic', 'Start sample diagnostic'), 'Demo assessment');
      return;
    }
    if (route === 'battle') {
      const [{ mountBattleArena }, { createDemoBattles }] = await Promise.all([
        import('../vocabulary/battles-app.js?v=shared-arena-v1-acceptance-v1'), import('./battles.js')
      ]);
      if (id !== routeId) return;
      root.innerHTML = '<div id="battlesApp"></div>';
      const arena = root.firstElementChild;
      const sheets = document.querySelectorAll('[data-demo-battles-sheet]');
      sheets.forEach(sheet => { sheet.media = 'all'; });
      const service = createDemoBattles(store, name, { incoming: !incomingShown });
      incomingShown = true;
      const unmount = mountBattleArena(arena, { service, backHref: '#vocabulary' });
      dispose = () => {
        unmount();
        arena.remove();
        sheets.forEach(sheet => { sheet.media = 'not all'; });
      };
      return;
    }
    if (route === 'review') {
      const [{ renderReviewHome }, { createCatalogue }, { reviewConfig }] = await Promise.all([
        import('../writing/ui/review-home-20261125.js'), import('../writing/engine/catalogue.js'),
        import('../writing/content/review-v1.js')
      ]);
      if (routeId === id) {
        const sheet = document.getElementById('demo-academy-style');
        sheet.media = 'all';
        root.innerHTML = '<main id="writingAcademy" class="wa-staff-preview"></main>';
        dispose = () => { sheet.media = 'not all'; };
        renderReviewHome(root.firstElementChild, createCatalogue(reviewConfig), 'public-demo', {
          storage: store.academyStorage, hubHref: '#home', previewLabel: 'Demo Mode', publicDemo: true
        });
      }
      return;
    }
    if (['email', 'essay'].includes(route)) { await writing(root, route, store, () => id === routeId); return; }
    if (route === 'paraphrasing') {
      panel(root, 'Paraphrasing', '<p>Practise paraphrasing with the published Vocabulary Builder units.</p><a class="button" href="#unit-2">Open Digital Life</a>', 'Language Skills');
      return;
    }
    if (['reading', 'listening'].includes(route)) {
      panel(root, appNames[route], '<p>This app requires the school Hub. Public demo practice is available in Vocabulary Builder and Writing Academy.</p>');
      return;
    }
    if (route === 'vocabulary') {
      renderVocabularyHome(root, { displayName: name, units: units.map(unit => ({ ...unit, mastered: unit.unitNumber === 1 ? 1 : 0 })) });
      root.querySelector('.vocab-back').href = '#home';
      root.querySelector('.vocab-battles-entry__cta').href = '#battle';
      root.querySelector('[data-action="toggle-sound"]')?.remove();
      decorateStudentIdentity(root, store.shop(), name);
      // Public demonstration is strictly local, fictional, and never contacts
      // production student-merit services (demo CSP prohibits connections).
      renderMeritV3Home({root,balance:simulatedMeritV3Balance,
        studentId:'public-demo',preview:true,autoOpen:true});
      return;
    }
    const match = /^unit-(\d{1,2})$/.exec(route);
    const unit = match && units.find(row => row.unitNumber === Number(match[1]));
    if (unit) {
      panel(root, unit.unitTitle, '<p role="status">Opening unit…</p>', 'Vocabulary Builder');
      const content = await loadUnit(unit.unitNumber);
      if (routeId !== id) return;
      currentUnit = { ...unit, content };
      unitOverview();
      return;
    }
    panel(root, 'Page unavailable', '<p>This route is unavailable in the public demo.</p>');
  } catch (error) {
    if (id === routeId) panel(root, 'Unable to open this activity', `<p>${h(error.message)}</p>`);
  }
}

function practiceAction(action, node) {
  if (action === 'open-unit') go('unit-' + Number(node.dataset.unit));
  if (action === 'back-units') go('vocabulary');
  if (['back-unit', 'leave-session'].includes(action)) go(unitRoute());
  if (action === 'open-pathway') choosePractice(node.dataset.pathway, node);
  if (action === 'start-recommended' || action === 'start-practice-choice') {
    const pathway = node.dataset.pathway;
    const family = activityFamilies(pathway).find(item => item.id === node.dataset.family);
    start(pathway, activeSet(currentUnit, store.read(), pathway), false, family);
  }
  if (action === 'continue-practice') start(session.pathway, session.set, session.review);
  if (action === 'start-mixed-review') start('meaning', 1, true);
  if (action === 'next-question' && session?.feedback) { session.index += 1; nextQuestion(); }
  if (action === 'view-all-words') renderVocabularyWords(root, { ...currentUnit, words: currentUnit.content.occurrences.map(row => {
    const item = currentUnit.content.itemsById[row.vocabularyId];
    return { term: item.term, partOfSpeech: item.partOfSpeech, definition: item.coreMeaning,
      contextSentence: currentUnit.content.contextsByOccurrence[row.occurrenceId]?.find(context => context.type === 'example')?.text };
  }) });
  if (action === 'demo-check') void checks().catch(() => panel(root, 'Unit Check', '<p>This check is unavailable.</p>'));
  if (action === 'open-game') {
    dispose();
    const game = mountGames(root, { content: currentUnit.content, unitNumber: currentUnit.unitNumber, game: node.dataset.game, onExit: () => go(unitRoute()) });
    dispose = () => game.destroy();
  }
}

root.addEventListener('click', event => {
  const choice = event.target.closest('[data-choice-answer], [data-evidence-answer]');
  if (choice) { answer(choice.dataset.choiceAnswer ?? choice.dataset.evidenceAnswer); return; }
  const tile = event.target.closest('[data-tile-answer]');
  if (tile) {
    tile.classList.toggle('is-used');
    const form = tile.closest('form');
    const values = [...form.querySelectorAll('[data-tile-answer].is-used')].sort((a, b) => Number(a.dataset.demoOrder) - Number(b.dataset.demoOrder));
    if (tile.classList.contains('is-used')) {
      tile.dataset.demoOrder = String(performance.now());
      values.sort((a, b) => Number(a.dataset.demoOrder) - Number(b.dataset.demoOrder));
    }
    const display = form.querySelector('[data-tile-build]');
    const pieces = values.map(item => item.dataset.tileAnswer);
    const template = display.dataset.missingTemplate ? JSON.parse(display.dataset.missingTemplate) : null;
    const built = template ? template.map(letter => letter ?? pieces.shift() ?? '_').join(' ') : pieces.join(' ');
    form.elements.answer.value = built.includes('_') && template ? '' : built;
    display.textContent = built;
    return;
  }
  const pair = event.target.closest('[data-match-word], [data-match-definition]');
  if (pair && session?.match) {
    session.matchState = tapMatchItem(session.match, session.matchState, pair.dataset.matchWord ? 'word' : 'definition', pair.dataset.matchWord ?? pair.dataset.matchDefinition);
    drawQuestion();
    return;
  }
  const node = event.target.closest('[data-action]');
  const action = node?.dataset.action;
  if (!action) return;
  try {
    if (action === 'clear-tile-answer') {
      const form = node.closest('form');
      for (const tile of [...form.querySelectorAll('[data-tile-answer].is-used')]) tile.click();
    }
    if (action === 'homework-centre') go('homework');
    if (action === 'open-my-progress') go('leaderboard');
    if (action === 'back-sandbox-home') go('home');
    if (action === 'sandbox-leaderboard-expand') {
      if (location.hash === '#leaderboard') go('shop');
      else go('leaderboard');
    }
    if (action === 'sandbox-leaderboard') {
      boardView = { scope: node.dataset.scope ?? boardView.scope, period: node.dataset.period ?? boardView.period };
      if (!updateLeaderboardModal(root, board(), boardView)) shop();
    }
    if (action === 'sandbox-preview-effect') toggleShopEffectPreview(node);
    if (action === 'sandbox-filter') {
      category = node.dataset.category ?? node.dataset.shopCategory ?? category;
      ownership = node.dataset.ownership ?? ownership;
      shop();
      if (node.dataset.focusReward) root.querySelector(`[data-reward-id="${CSS.escape(node.dataset.focusReward)}"]`)?.scrollIntoView({ block: 'center' });
    }
    if (['sandbox-buy', 'sandbox-equip', 'sandbox-unequip'].includes(action)) {
      const operation = action.slice(8);
      const id = node.dataset.rewardId ?? node.dataset.category;
      const reward = catalogue.find(item => item.reward_id === id);
      if (operation !== 'buy' || (reward && confirm(`Buy ${reward.name} for ${reward.xp_price} demo XP?`))) shop(store.reward(operation, id));
    }
    if (action === 'start-diagnostic') quiz(root, { title: 'Vocabulary Diagnostic', label: 'Sample assessment', questions: diagnostic, onFinish: saveResult('diagnostic') });
    practiceAction(action, node);
  } catch (error) { panel(root, 'Unable to open this activity', `<p>${h(error.message)}</p>`); }
});

root.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.dataset.form !== 'vocabulary-answer' || !session) return;
  const form = event.target;
  if (session.match && !session.feedback) {
    const checked = checkMatchSet(session.match, session.matchState);
    session.matchState = checked.state;
    if (checked.complete && (checked.allCorrect || !checked.primaryCorrect)) answer(checked.rawAnswer);
    else drawQuestion();
    return;
  }
  const slots = [...form.querySelectorAll('[data-slot-input]')];
  const question = session.questions[session.index].question;
  if (slots.length) {
    if (slots.some(slot => !slot.value.trim())) return;
    const values = [];
    slots.forEach((slot, i) => { values[question.slotCanonicalIndex?.[i] ?? i] = slot.value; });
    answer(encodeSlotAnswer(values));
  } else answer(form.elements.answer?.value);
});

document.querySelector('[data-demo-reset]').onclick = () => {
  if (!confirm('Reset all demo progress, purchases and writing drafts on this browser?')) return;
  dispose();
  dispose = () => {};
  incomingShown = false;
  store.reset();
  go('home');
};
window.addEventListener('pagehide', () => {
  if (location.hash === '#battle') {
    routeId++;
    dispose();
    dispose = () => {};
  }
});
window.addEventListener('pageshow', event => {
  if (event.persisted && location.hash === '#battle') void open();
});
window.addEventListener('hashchange', () => void open());
void open();
