import { starPipsFor, STREAK_CHIP_FROM } from './engagement-copy.js';
import { escapeHtml } from '../views/html.js';
import { achievementArtSvg, pathwayArtSvg, unitArtSvg } from './study-art-svg.js';
import { PRACTICE_MODES, activityDefinition } from './activity-catalogue.js';
import { deriveLearningStage } from './learning-stage.js';
import { VOCABULARY_PATHWAYS, PATHWAY_STAGES } from './pathway-model.js';
import { pathwayIdentity, renderStudyIcon } from './study-ui.js';
import { renderMatchSet } from './match-set-view.js';
import { shippedGraphic, graphicDelivery } from './graphics-registry.js';
import { unitPhoto, unitPhotoDelivery } from './unit-photos.js';
import { renderSoundToggle } from './sound.js';
import { renderGamesEntry } from './games/games-view.js';
import { unitOverviewAttr, unitThemeAttr } from './unit-themes.js';
import { examConnection } from './exam-connections.js?v=exam-connections-v3';

function renderExamConnection(pathwayId, stageId, placement, result = null) {
  const connection = examConnection(pathwayId,stageId);
  if (!connection) return '';
  const identity = pathwayIdentity(pathwayId);
  const heading = placement === 'before' ? 'WHY THIS MATTERS' : placement === 'after' ? 'EXAM TAKEAWAY' : 'EXAM FOCUS';
  const evidence = placement === 'after' && result && Number.isFinite(result.score) && Number.isFinite(result.total) && result.total > 0
    ? '<span class="vocab-exam-evidence">'+renderStudyIcon('check')+escapeHtml(result.score)+' / '+escapeHtml(result.total)+' correct in this session</span>' : '';
  return '<aside class="vocab-exam-connection vocab-exam-connection--'+placement+'" data-exam-connection="'+escapeHtml(placement)+'" data-study-accent="'+escapeHtml(identity.accent)+'" aria-label="Cambridge 0511 exam connection"><span class="vocab-exam-icon" aria-hidden="true">'+renderStudyIcon(identity.icon)+'</span><div class="vocab-exam-content"><span class="vocab-exam-pills"><span class="vocab-exam-course"><img class="vocab-exam-emblem" src="assets/cambridge-assessment-english.svg" alt="Cambridge Assessment English" width="44" height="44" decoding="async"> Cambridge 0511</span><span class="vocab-exam-skill">'+escapeHtml(connection.skill)+' · '+escapeHtml(connection.reference)+'</span></span><span class="vocab-exam-kicker">'+heading+'</span><strong class="vocab-exam-headline">'+escapeHtml(connection.headline)+'</strong><span class="vocab-exam-purpose">'+escapeHtml(connection.purpose)+'</span>'+('<span class="vocab-exam-transfer">'+renderStudyIcon('arrow')+escapeHtml(connection.transfer)+'</span>')+(connection.objective && placement === 'during' ? '<span class="vocab-exam-objective">'+renderStudyIcon('target')+escapeHtml(connection.objective)+'</span>' : '')+evidence+'</div></aside>';
}


const LEARNING_STAGES = Object.freeze(['emerging','building','developing','secure','mastered']);
const HIDE_TARGET_TYPES = new Set([
  'replace_phrase','produce_paraphrase','use_target','context_gap_fill',
  'complete_paraphrase','rewrite_phrase','rewrite_idea','improve_vocabulary','explain_another_way','word_family_switch',
  'definition_to_word','drag_definition_word','gap_fill_bank','drag_word_sentence','type_missing_word','spell_word','spell_in_context','choose_word_sentence','word_family_choice',
  'type_word_from_definition','context_sentence_match','word_family_match','precision_choice','precision_match','spelling_choice','spelling_cue_match','spelling_rebuild',
  'gloss_in_context_type','type_in_passage','word_family_identify','family_multi_form','precision_type_cued','upgrade_passage','spot_the_error'
]);

function statusOf(row) { return row?.status ?? 'new'; }
function dueAt(row) { return row?.review_due_at ?? row?.reviewDueAt ?? null; }
function errorPattern(row) { return row?.recent_error_pattern ?? row?.recentErrorPattern ?? null; }
function titleCase(value) {
  const text = String(value ?? '').replaceAll('_',' ');
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}
function learningStageLabel(stage) { return titleCase(LEARNING_STAGES.includes(stage) ? stage : 'emerging'); }
function learningStagePosition(stage) { const index = LEARNING_STAGES.indexOf(stage); return (index < 0 ? 0 : index) + 1; }
function focusDefinition(id) { return PRACTICE_MODES.find(focus => focus.id === id) ?? PRACTICE_MODES.find(focus => focus.id === 'adaptive') ?? PRACTICE_MODES[0]; }
function embeddedPromptSource(question) {
  const lines = String(question?.prompt ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  return { text:lines.slice(1).join(' '), label:'In context', embedded:true };
}
function questionSource(question) {
  const candidates = [
    ['sourceText','In context'],
    ['sourceIdea','Original idea'],
    ['sourcePhrase','Original phrase']
  ];
  for (const [key,label] of candidates) {
    const text = String(question?.[key] ?? '').trim();
    if (text) return { text, label, embedded:false };
  }
  return embeddedPromptSource(question);
}
function normalizedDisplayText(value) {
  return String(value ?? '').toLocaleLowerCase('en').replace(/[“”‘’'"`]/g, '').replace(/\s+/g, ' ').trim();
}
function visibleQuestionSource(question) {
  const source = questionSource(question);
  if (!source) return null;
  if (source.embedded) return source;
  const prompt = String(question?.prompt ?? '').trim();
  if (prompt.endsWith(source.text)) return source;
  const normalizedPrompt = normalizedDisplayText(prompt);
  const normalizedSource = normalizedDisplayText(source.text);
  if (normalizedSource && normalizedPrompt.includes(normalizedSource)) return null;
  return source;
}
function displayPrompt(question) {
  const prompt = String(question?.prompt ?? '').trim();
  const source = questionSource(question);
  if (!source) return prompt;
  if (source.embedded) return prompt.split(/\r?\n/)[0].trim();
  if (!prompt.endsWith(source.text)) return prompt;
  return prompt.slice(0, -source.text.length).trim();
}

// Split only known authored prompt shapes. Unrecognised wording keeps the existing rendering.
// All language comes from the visible prompt/source, never from marking references.
function questionPresentation(question) {
  const prompt = String(question?.prompt ?? '').trim();
  const phrase = String(question?.sourcePhrase ?? '').trim();
  const quotedPhrase = `“${phrase}”`;
  if (phrase && prompt.includes(quotedPhrase)) {
    const index = prompt.indexOf(quotedPhrase);
    const before = prompt.slice(0,index), after = prompt.slice(index + quotedPhrase.length);
    const instructions = {
      phrase_match:['Which phrase keeps the meaning of ', '?', 'Which phrase keeps the meaning?'],
      build_paraphrase:['Build a paraphrase of ', '.', 'Build a paraphrase.'],
      rewrite_phrase:['Rewrite this phrase without changing its meaning: ', '', 'Rewrite without changing the meaning.'],
      explain_another_way:['Explain this another way without using exactly the same wording: ', '', 'Explain this another way.']
    };
    if (question.type === 'complete_paraphrase' && before === 'Complete the paraphrase of ' && after?.startsWith(': ')) {
      return { instruction:'Complete the paraphrase.', source:{ text:phrase, label:'Original phrase' }, rewrite:after.slice(2) };
    }
    const shape = instructions[question.type];
    if (shape && before === shape[0] && after === shape[1]) return { instruction:shape[2], source:{ text:phrase, label:'Original phrase' } };
  }
  const definitionInstructions = {
    definition_to_word:['Which word means ', '?', 'Choose the best word.'],
    type_word_from_definition:['Type the word that means ', '.', 'Type the word.'],
    spell_word:['Type the word that means ', '.', 'Type the word.'],
    spelling_choice:['Which is the correct spelling of the word meaning ', '?', 'Choose the correct spelling.'],
    spelling_rebuild:['Rebuild the word meaning ', '.', 'Rebuild the word.']
  };
  if (question?.type === 'spelling_rebuild' && prompt.startsWith('Fill in the missing letters')) {
    definitionInstructions.spelling_rebuild = ['Fill in the missing letters of the word meaning ', '.', 'Fill in the missing letters.'];
  }
  const shape = definitionInstructions[question?.type];
  if (shape && prompt.startsWith(`${shape[0]}“`) && prompt.endsWith(`”${shape[1]}`)) {
    return { instruction:shape[2], source:{ text:prompt.slice(shape[0].length + 1, -(shape[1].length + 1)), label:'Meaning' } };
  }
  return { instruction:displayPrompt(question), source:visibleQuestionSource(question) };
}

function targetLanguageHtml(text, term = '') {
  if (!term) return escapeHtml(text);
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=$|[^\\p{L}\\p{N}])`, 'giu');
  let html = '', end = 0;
  for (const match of String(text).matchAll(pattern)) {
    const start = match.index + match[1].length;
    html += `${escapeHtml(text.slice(end,start))}<strong class="vocab-target-language">${escapeHtml(match[2])}</strong>`;
    end = start + match[2].length;
  }
  return html + escapeHtml(text.slice(end));
}

function stimulusHtml(text, { term = '', dragGap = false, feedback = null } = {}) {
  let interactiveGap = dragGap;
  return String(text).split(/(_{2,})/).map(part => {
    if (!/^_{2,}$/.test(part)) return targetLanguageHtml(part,term);
    if (interactiveGap) { interactiveGap = false; return gapSlotHtml(part,feedback); }
    return `<span class="vocab-language-gap" role="img" aria-label="Missing word">${escapeHtml(part)}</span>`;
  }).join('');
}

function instructionHtml(instruction, question) {
  // Emphasise the weak language or base form already given in these instructions.
  if (['precision_choice','improve_vocabulary','precision_type_cued'].includes(question?.type)) {
    return String(instruction).split(/(“[^”]+”)/).map(part => part.startsWith('“') && part.endsWith('”')
      ? `“<strong class="vocab-target-language">${escapeHtml(part.slice(1,-1))}</strong>”` : escapeHtml(part)).join('');
  }
  const family = question?.type === 'word_family_switch' && instruction.match(/^Use the correct form from the (.+) word family\.$/);
  return family ? `Use the correct form from the <strong class="vocab-target-language">${escapeHtml(family[1])}</strong> word family.` : escapeHtml(instruction);
}
function renderLearningProgress(stages = {}) {
  const cells = LEARNING_STAGES.map(stage => `<span class="vocab-learning-progress__stage" data-stage="${stage}"><strong>${escapeHtml(stages?.[stage] ?? 0)}</strong><small>${escapeHtml(learningStageLabel(stage))}</small></span>`).join('');
  return `<div class="vocab-learning-progress" data-learning-progress aria-label="Vocabulary learning progress">${cells}</div>`;
}
function renderStudyProgress(value, max, label) {
  const safeMax = Math.max(1,Number(max) || 1);
  const safeValue = Math.max(0,Math.min(safeMax,Number(value) || 0));
  const percentage = Math.round((safeValue / safeMax) * 100);
  return `<div class="study-progress" role="progressbar" aria-label="${escapeHtml(label)}" aria-valuemin="0" aria-valuemax="${safeMax}" aria-valuenow="${safeValue}"><span class="study-progress__bar" style="--study-progress:${percentage}%"></span></div>`;
}

export function buildUnitProgress({ occurrences = [], unitMastery = {}, globalMastery = {}, now = new Date() } = {}) {
  let mastered = 0;
  let needsAnotherLook = 0;
  let reviewDue = 0;
  const stages = { emerging:0, building:0, developing:0, secure:0, mastered:0 };
  const nowMs = new Date(now).getTime();
  for (const occurrence of occurrences) {
    const unit = unitMastery[occurrence.occurrenceId ?? occurrence.occurrence_id];
    const global = globalMastery[occurrence.vocabularyId ?? occurrence.vocabulary_id];
    const stage = deriveLearningStage(unit ?? global ?? {});
    stages[stage] += 1;
    if (stage === 'mastered') mastered += 1;
    if (statusOf(unit) === 'building' || Boolean(errorPattern(unit))) needsAnotherLook += 1;
    const due = dueAt(global);
    if (due && new Date(due).getTime() <= nowMs) reviewDue += 1;
  }
  return { total:occurrences.length, mastered, needsAnotherLook, reviewDue, stages };
}

// Decorative artwork is rendered into the first HTML at a size the slot owns (see vocabulary-study-art.css),
// so nothing is injected after paint and the artwork can never change layout.
// A shipped PNG is layered over the inline SVG (which stays as the placeholder and the fallback). The slot keeps its size,
// so a PNG can never change layout; graphics-runtime.js reveals it only after it has loaded. Decorative: alt is empty.
// Optimized responsive artwork is the default for students. Keep the temporary
// SVG-only classroom mode available as an explicit fallback (?lightart=1).
// ?fullart=1 remains a supported override for existing staff/gallery links.
function classroomLightArtwork() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('lightart') === '1' && params.get('fullart') !== '1';
}
function pngLayer(group, key, eager = false, hero = false) {
  if (classroomLightArtwork() && !hero) return { has:false, html:'' };
  const asset = graphicDelivery(group, key, {hero});
  if(!asset)return {has:false,html:''};
  const image=`<img class="study-art__png" data-art-png src="${escapeHtml(asset.src)}" width="${asset.width}" height="${asset.height}" alt="" decoding="async" loading="${eager ? 'eager' : 'lazy'}" fetchpriority="${eager ? 'high' : 'auto'}" draggable="false">`;
  return {has:true,html:asset.srcset?`<picture data-art-delivery><source type="image/webp" srcset="${escapeHtml(asset.srcset)}" sizes="${escapeHtml(asset.sizes)}">${image}</picture>`:image};
}
function unitPhotoLayer(unitNumber, { eager = false, highPriority = false, hero = false } = {}) {
  if (classroomLightArtwork() && !hero) return { has:false, html:'', photo:false };
  const photo = unitPhotoDelivery(unitNumber, { hero });
  if (!photo) return pngLayer('unit', unitNumber, eager, hero);
  const fetchPriority = hero || highPriority ? 'high' : 'auto';
  const loading = hero || eager ? 'eager' : 'lazy';
  const html = `<img class="study-art__png vocab-unit-photo__img" data-art-png data-unit-photo="${escapeHtml(unitNumber)}" src="${escapeHtml(photo.src)}" srcset="${escapeHtml(photo.srcset)}" sizes="${escapeHtml(photo.sizes)}" width="${photo.width}" height="${photo.height}" alt="" decoding="async" loading="${loading}" fetchpriority="${fetchPriority}" draggable="false">`;
  return { has:true, html, photo:true };
}
function artSlotAttrs(png) { return png.has ? ' data-art-slot' : ''; }
function unitArtSlot(unitNumber, eager = false, highPriority = false) {
  const svg = unitArtSvg(unitNumber,'vocab-unit-card__art-image');
  const layer = unitPhotoLayer(unitNumber, { eager, highPriority, hero:false });
  const classes = `vocab-unit-card__art${layer.has ? ' has-png' : ''}${layer.photo ? ' has-photo' : ''}`;
  return svg || layer.has ? `<span class="${classes}" data-unit-art="${escapeHtml(unitNumber)}"${artSlotAttrs(layer)} aria-hidden="true">${svg}${layer.html}</span>` : '';
}
function unitHeroArt(unitNumber) {
  const svg = unitArtSvg(unitNumber,'vocab-unit-hero__art-image');
  const layer = unitPhotoLayer(unitNumber, { eager:true, highPriority:true, hero:true });
  const classes = `vocab-unit-hero__art${layer.has ? ' has-png' : ''}${layer.photo ? ' has-photo' : ''}`;
  return svg || layer.has ? `<figure class="${classes}" data-unit-hero-art="${escapeHtml(unitNumber)}"${artSlotAttrs(layer)} aria-hidden="true">${svg}${layer.html}</figure>` : '';
}
// has-png-art / has-photo-art is decided at render time (from the registry), never from load success, so the banner geometry is fixed from the
// first paint and an image that loads late or fails cannot move anything.
// One back control for every Vocabulary sub-screen (styled by vocabulary-unit-header.css, the single owner of `.vocab-back--chip`).
function backChip({ action, label, aria }) {
  return `<button class="vocab-back vocab-back--chip" data-action="${action}" aria-label="${escapeHtml(aria)}"><span class="vocab-back__arrow" aria-hidden="true">←</span> ${escapeHtml(label)}</button>`;
}
// A unit has artwork when it has a registered photograph, an inline SVG fallback, a shipped PNG, or both.
function unitHeroClass(unitNumber) {
  const photo = unitPhoto(unitNumber);
  const png = shippedGraphic('unit', unitNumber);
  const hasArt = Boolean(photo || png || unitArtSvg(unitNumber));
  return hasArt ? `vocab-unit-hero has-study-art${photo || png ? ' has-png-art' : ''}${photo ? ' has-photo-art' : ''}` : 'vocab-unit-hero';
}
function pathwayArtSlot(pathwayId) {
  const svg = pathwayArtSvg(pathwayId,'vocab-pathway-card__art-image'); const png = pngLayer('pathway', pathwayId);
  return svg ? `<span class="vocab-pathway-card__art${png.has ? ' has-png' : ''}" data-pathway-art="${escapeHtml(pathwayId)}"${artSlotAttrs(png)} aria-hidden="true">${svg}${png.html}</span>` : '';
}
function milestoneArt(kind) {
  const svg = achievementArtSvg(kind,'study-milestone-art__image');
  return svg ? `<span class="study-milestone-art study-milestone-art--${escapeHtml(kind)}" data-study-milestone-art="${escapeHtml(kind)}" aria-hidden="true">${svg}</span>` : '';
}
function completionArt(kind, { rays = true } = {}) {
  const svg = achievementArtSvg(kind,'vocab-completion-art__image');
  const burst = rays ? '<span class="vocab-completion-rays" aria-hidden="true"></span>' : '';
  return svg ? `<div class="vocab-completion-art" data-study-completion-art="${escapeHtml(kind)}" aria-hidden="true">${burst}${svg}</div>` : '';
}

const COURSEBOOK_REFERENCE = `<aside class="vocab-coursebook" aria-label="Coursebook reference"><img class="vocab-coursebook__cover" src="assets/coursebook/lucantoni-igcse-esl-6e-cover.webp" width="398" height="502" alt="Cambridge IGCSE English as a Second Language Sixth Edition coursebook cover" decoding="async"><div class="vocab-coursebook__text"><p class="vocab-coursebook__label">Coursebook reference</p><p class="vocab-coursebook__title">Cambridge IGCSE™ English as a Second Language</p><p class="vocab-coursebook__meta"><span class="vocab-coursebook__nb">Sixth edition</span><span class="vocab-coursebook__sep"> · </span><span class="vocab-coursebook__nb">Peter Lucantoni</span></p><p class="vocab-coursebook__isbn">ISBN <span>9781009031943</span></p></div></aside>`;

// Home strip: level and XP bar, then three small counts. Every number in a chip also exists as text.
export function renderEngagementHome(info) {
  if (!info) return '';
  const { level, weekly, merit, achievementsUnlocked, achievementsTotal, newCount } = info;
  const dots = Array.from({ length:weekly.goal }, (_, index) => `<span class="vocab-week-dot${index < weekly.done ? ' is-done' : ''}" aria-hidden="true"></span>`).join('');
  const toNext = level.next == null ? 'Top level reached' : `${level.xp} / ${level.next} XP`;
  const badge = newCount > 0 ? `<span class="vocab-engage-home__new">${escapeHtml(newCount)} new</span>` : '';
  return `<section class="vocab-engage-home" data-engagement-home aria-label="Your progress"><div class="vocab-engage-home__level"><strong data-engagement-level>Level ${escapeHtml(level.level)}</strong><span class="vocab-engage-home__xp">${escapeHtml(toNext)}</span>${renderStudyProgress(level.progressPercent,100,`Progress to Level ${level.level + 1}`)}</div><div class="vocab-engage-home__counts"><p class="vocab-engage-home__count" data-weekly-goal><span class="vocab-week-dots">${dots}</span><span>${escapeHtml(weekly.label)}</span></p><p class="vocab-engage-home__count" data-merit-progress>${escapeHtml(merit.copy)}</p></div><button type="button" class="vocab-engage-home__achievements" data-action="open-achievements">${renderStudyIcon('trophy',{className:'study-icon'})}<span>Achievements ${escapeHtml(achievementsUnlocked)} / ${escapeHtml(achievementsTotal)}</span>${badge}</button></section>`;
}

export function renderAchievementsSheet(list = []) {
  const tiles = list.map(item => `<li class="vocab-achievement${item.unlocked ? ' is-unlocked' : ' is-locked'}" data-achievement="${escapeHtml(item.id)}"><span class="vocab-achievement__icon">${renderStudyIcon(item.unlocked ? 'check' : 'lock',{className:'study-icon'})}</span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.rule)}</small><span class="vocab-sr-only">${item.unlocked ? 'Unlocked' : 'Locked'}</span></li>`).join('');
  const unlocked = list.filter(item => item.unlocked).length;
  return `<div class="vocab-sheet-backdrop" data-achievements-backdrop><section class="vocab-sheet vocab-sheet--achievements" role="dialog" aria-modal="true" aria-labelledby="vocabAchievementsTitle" data-achievements-sheet><header class="vocab-sheet__head"><span class="vocab-sheet__icon">${renderStudyIcon('trophy',{ className:'study-icon--lg' })}</span><div><p class="vocab-kicker">${escapeHtml(unlocked)} of ${escapeHtml(list.length)} unlocked</p><h2 id="vocabAchievementsTitle">Achievements</h2></div><button type="button" class="vocab-sheet__close" data-action="close-achievements" aria-label="Close" data-autofocus>${renderStudyIcon('close',{ className:'study-icon' })}</button></header><ul class="vocab-achievement-grid">${tiles}</ul></section></div>`;
}

export function renderVocabularyHome(root, { displayName = '', units = [], engagement = null, soundOn = false, preview = false } = {}) {
  const cards = units.length ? units.map((unit,index) => {
    const mastered = Number(unit.mastered ?? 0);
    const total = Number(unit.total ?? 50);
    const hasPhoto = Boolean(unitPhoto(unit.unitNumber));
    return `
    <button class="vocab-unit-card${hasPhoto ? ' vocab-unit-card--photo' : ''} study-enter" data-action="open-unit" data-unit="${escapeHtml(unit.unitNumber)}">
      ${unitArtSlot(unit.unitNumber, index < 3, index === 0)}
      <span class="vocab-unit-card__body">
        <span class="vocab-unit-card__number">Unit ${escapeHtml(unit.unitNumber)}</span>
        <strong class="vocab-unit-card__title">${escapeHtml(unit.unitTitle)}</strong>
        <span class="vocab-unit-card__progress-copy">${escapeHtml(mastered)} / ${escapeHtml(total)} mastered</span>
        <span data-study-unit-progress>${renderStudyProgress(mastered,total,`Unit ${unit.unitNumber} mastery`)}</span>
        <small class="vocab-unit-card__cta">Open unit ${renderStudyIcon('arrow',{className:'vocab-unit-card__arrow'})}</small>
      </span>
    </button>`;
  }).join('') : `<div class="vocab-empty study-milestone-card" data-study-empty>${renderStudyIcon('spark',{className:'study-icon--xl'})}<strong>Your vocabulary units are being prepared.</strong><p>Check back soon.</p></div>`;
  root.innerHTML = `<main class="vocab-shell vocab-shell--home${preview ? ' vocab-shell--staff-preview' : ''}"><header class="vocab-topbar vocab-topbar--home"><a href="./" class="vocab-back vocab-back--chip"><span class="vocab-back__arrow" aria-hidden="true">←</span> Hub</a><span class="vocab-topbar__course">Cambridge IGCSE ESL 0511</span>${renderSoundToggle(soundOn)}</header><section class="vocab-hero vocab-hero--home"><p class="vocab-kicker">⚡ VOCABULARY BUILDER · CAMBRIDGE 0511</p><h1>CHOOSE YOUR <span>UNIT</span></h1><p class="vocab-home-hero__tagline">Pick a unit. Build your skills. Earn XP.</p>${displayName ? `<p class="vocab-home-hero__welcome">Welcome back, <strong>${escapeHtml(displayName)}</strong></p>` : ''}</section>${renderEngagementHome(engagement)}${preview ? `<section class="vocab-rewards-preview-entry" aria-label="Rewards Shop preview"><div><strong>⭐ XP Rewards Shop</strong><small>Try the planned shop design. Staff preview only; no XP can be spent.</small></div><button type="button" data-action="open-rewards-preview">Preview shop</button></section>` : ''}<section class="vocab-progress-entry" aria-label="My Vocabulary Progress"><span><strong>${preview ? "My Progress · Preview" : "My Vocabulary Progress"}</strong><small>${preview ? "Explore the student dashboard layout. No student activity is shown in staff preview." : "Your practice, milestones and achievements in one place."}</small><small data-my-progress-error role="status" aria-live="polite"></small></span><button type="button" data-action="open-my-progress">${preview ? "View sample progress →" : "View my progress →"}</button></section>${preview?'':'<section class="vocab-battles-entry" aria-label="Class Vocabulary Battles"><div class="vocab-battles-entry__icon" aria-hidden="true"><svg class="vocab-battles-entry__sword vocab-battles-entry__sword--left" viewBox="0 0 80 80" focusable="false"><path d="M37 6 L44 6 L47 42 L42 52 L37 42 Z" fill="#c5f9ff" stroke="#eefcff" stroke-width="1.8"/><path d="M40 7 V42" stroke="#57badb" stroke-width="2.2"/><path d="M22 48 L58 48 L58 54 L22 54 Z" fill="#e9bc69" stroke="#ffe6a6" stroke-width="1.3"/><path d="M37 54 H43 V69 L40 76 L37 69 Z" fill="#99714b" stroke="#ffe0ad" stroke-width="1.6"/><circle cx="40" cy="50.5" r="4.5" fill="#63e7da" stroke="#eaffff" stroke-width="1.4"/></svg><svg class="vocab-battles-entry__sword vocab-battles-entry__sword--right" viewBox="0 0 80 80" focusable="false"><path d="M37 6 L44 6 L47 42 L42 52 L37 42 Z" fill="#c5f9ff" stroke="#eefcff" stroke-width="1.8"/><path d="M40 7 V42" stroke="#57badb" stroke-width="2.2"/><path d="M22 48 L58 48 L58 54 L22 54 Z" fill="#e9bc69" stroke="#ffe6a6" stroke-width="1.3"/><path d="M37 54 H43 V69 L40 76 L37 69 Z" fill="#99714b" stroke="#ffe0ad" stroke-width="1.6"/><circle cx="40" cy="50.5" r="4.5" fill="#63e7da" stroke="#eaffff" stroke-width="1.4"/></svg><span class="vocab-battles-entry__spark"></span></div><div class="vocab-battles-entry__copy"><span class="vocab-battles-entry__eyebrow">NEW · CLASS CHALLENGES</span><strong class="vocab-battles-entry__title">Vocabulary Battles</strong><small class="vocab-battles-entry__description">Challenge a classmate in a fair 60-second Word Blitz duel. No XP at risk.</small></div><a class="vocab-battles-entry__cta" href="./vocabulary-battles.html">Enter Arena →</a></section>'}<section class="vocab-unit-grid">${cards}</section>${COURSEBOOK_REFERENCE}</main>`;
}

function normalizedPathwayState(pathwayId, pathwayStates = {}) {
  const state = pathwayStates?.[pathwayId] ?? {};
  const currentStage = PATHWAY_STAGES.some(stage => stage.id === state.currentStage) ? state.currentStage : 'recognise';
  const completedStages = new Set(Array.isArray(state.completedStages) ? state.completedStages : []);
  const mastered = state.mastered === true || completedStages.has('mastery');
  const coverageCount = Number.isFinite(Number(state.coverageCount)) ? Number(state.coverageCount) : null;
  const totalCount = Number.isFinite(Number(state.totalCount)) ? Number(state.totalCount) : null;
  return {
    currentStage,
    completedStages,
    needsPractice:state.needsPractice === true,
    mastered,
    available:state.available !== false,
    coverageCount,
    totalCount,
    unavailableReason:state.unavailableReason ?? null,
    stageEvidence:state.stageEvidence ?? null,
    set:state.set ?? null
  };
}
function pathwayEvidenceCopy(evidence) {
  const attempts = Number(evidence?.attempts) || 0;
  const clean = Number(evidence?.cleanSuccesses) || 0;
  const prompts = Number(evidence?.distinctPrompts) || 0;
  if (!attempts && !clean && !prompts) return 'No saved evidence yet';
  const parts = [`${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}`, `${clean} clean`];
  if (prompts) parts.push(`${prompts} ${prompts === 1 ? 'prompt' : 'prompts'}`);
  return parts.join(' · ');
}
// Real remaining work for the stage, from the same per-word thresholds that decide whether a word clears it.
function pathwayToClearCopy(evidence, label, mastered) {
  if (mastered) return 'Pathway mastered';
  const remaining = Number(evidence?.answersToClear);
  if (!Number.isFinite(remaining)) return `Answer first time to clear ${label}`;
  if (remaining <= 0) return Number(evidence?.activeWords) > 0 ? `Ready to clear ${label}` : `Answer first time to clear ${label}`;
  return `${remaining} more clean ${remaining === 1 ? 'answer' : 'answers'} to clear ${label}`;
}
// The evidence readout is rendered complete in the card's first HTML from the state the caller already holds.
function setToClearCopy(set, label) {
  if (set.firstPassComplete) return 'All sets completed · Maintain mode';
  if (set.phase === 'consolidate') return 'Follow-up · Pass with 8/10 correct';
  if (set.phase === 'recovery') return 'Recovery mission, then one fresh mission';
  if (set.phase === 'fresh') return 'Fresh mission · Pass with 8/10 correct';
  return '10 questions · Pass with 8 correct';
}
// Server-held Sets-of-10 progression: the card says which Set the student is on and what clears the stage. No per-word evidence counts.
function setProgressBlock(state) {
  const set = state.set;
  const label = PATHWAY_STAGES.find(stage => stage.id === state.currentStage)?.label ?? 'Recognise';
  const count = Math.max(1, Number(set.count) || 1);
  const finished = set.firstPassComplete ? count : Math.max(0, Math.min(count - 1, (Number(set.number) || 1) - 1));
  const percent = set.firstPassComplete ? 100 : Math.round(100 * (finished * PATHWAY_STAGES.length + Math.min(PATHWAY_STAGES.length - 1, state.completedStages.size)) / (count * PATHWAY_STAGES.length));
  const headline = set.firstPassComplete ? `${set.count} of ${set.count} Sets in Maintain` : `Set ${set.number} of ${set.count}`;
  return `<span class="vocab-pathway-card__evidence" data-pathway-evidence="${escapeHtml(state.currentStage)}" data-set-number="${escapeHtml(set.number)}" data-set-count="${escapeHtml(set.count)}" data-set-phase="${escapeHtml(set.phase)}"><span class="vocab-pathway-card__evidence-copy"><strong class="vocab-pathway-card__set">${escapeHtml(headline)}</strong><small data-set-copy>${escapeHtml(label)}</small></span><span data-overall-pathway-progress><strong>${percent}% overall progress</strong> · ${finished} of ${count} sets completed</span><span class="vocab-pathway-card__to-clear" data-pathway-to-clear>${escapeHtml(setToClearCopy(set,label))}</span><span class="vocab-pathway-card__evidence-meter" role="progressbar" aria-label="Overall pathway progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span class="vocab-pathway-card__evidence-fill" style="--pathway-evidence:${percent}%"></span></span></span>`;
}
function pathwayEvidence(state) {
  if (state.set) return setProgressBlock(state);
  const evidence = state.stageEvidence;
  const stageId = PATHWAY_STAGES.some(stage => stage.id === evidence?.stageId) ? evidence.stageId : state.currentStage;
  const label = PATHWAY_STAGES.find(stage => stage.id === stageId)?.label ?? 'Recognise';
  const percent = Math.max(0,Math.min(100,Math.round(Number(evidence?.progressPercent) || 0)));
  return `<span class="vocab-pathway-card__evidence" data-pathway-evidence="${escapeHtml(stageId)}"><span class="vocab-pathway-card__evidence-copy"><strong>${escapeHtml(label)} evidence</strong><small>${escapeHtml(pathwayEvidenceCopy(evidence))}</small></span><span class="vocab-pathway-card__to-clear" data-pathway-to-clear>${escapeHtml(pathwayToClearCopy(evidence,label,state.mastered === true))}</span><span class="vocab-pathway-card__evidence-meter" role="progressbar" aria-label="${escapeHtml(label)} evidence progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span class="vocab-pathway-card__evidence-fill" style="--pathway-evidence:${percent}%"></span></span></span>`;
}
function stageVisualState(stageId, state) {
  if (state.completedStages.has(stageId)) return 'complete';
  if (stageId === state.currentStage) return 'current';
  const stageIndex = PATHWAY_STAGES.findIndex(stage => stage.id === stageId);
  const currentIndex = PATHWAY_STAGES.findIndex(stage => stage.id === state.currentStage);
  return stageIndex < currentIndex ? 'complete' : 'locked';
}
function renderPathwayCard(pathway, pathwayStates, ready) {
  const identity = pathwayIdentity(pathway.id);
  const state = normalizedPathwayState(pathway.id, pathwayStates);
  const unavailable = !state.available;
  const status = unavailable ? 'unavailable' : state.mastered ? 'mastered' : state.needsPractice ? 'needs-practice' : 'in-progress';
  const stageName = PATHWAY_STAGES.find(stage => stage.id === state.currentStage)?.label ?? 'Recognise';
  const statusLabel = unavailable ? 'Coming soon'
    : state.set?.firstPassComplete ? 'Maintain'
    : state.mastered ? 'Mastered'
    : state.needsPractice ? `Follow-up · ${stageName}` : stageName;
  const statusEyebrow = unavailable ? 'PATHWAY STATUS' : state.mastered ? 'PATHWAY COMPLETE' : state.set ? 'CURRENT SET STAGE' : 'CURRENT STAGE';
  const stages = PATHWAY_STAGES.map(stage => {
    const visualState = unavailable ? 'locked' : stageVisualState(stage.id,state);
    const marker = visualState === 'complete' ? '✓' : visualState === 'current' ? '●' : '○';
    return `<span class="vocab-pathway-stage" data-pathway-stage="${stage.id}" data-state="${visualState}"><i aria-hidden="true">${marker}</i><small>${escapeHtml(stage.label)}</small></span>`;
  }).join('');
  const coverage = !unavailable && state.coverageCount != null && state.totalCount != null && state.totalCount > 0
    ? `<span class="vocab-pathway-card__coverage" aria-label="${escapeHtml(state.coverageCount)} of ${escapeHtml(state.totalCount)} words available"><span class="vocab-pathway-card__coverage-label">PRACTICE VOCABULARY</span><span class="vocab-pathway-card__coverage-count"><strong>${escapeHtml(state.coverageCount)} / ${escapeHtml(state.totalCount)}</strong><span>words available for practice</span></span></span>`
    : '';
  const held = state.set && state.set.heldBack > 0 ? `<span class="vocab-pathway-card__coverage vocab-pathway-card__held" data-held-back="${escapeHtml(state.set.heldBack)}">${escapeHtml(state.set.heldBack)} ${state.set.heldBack === 1 ? 'word waits' : 'words wait'} for a full Set of 10</span>` : '';
  const disabled = ready && !unavailable ? '' : ' disabled aria-disabled="true"';
  const evidenceShell = unavailable ? '' : pathwayEvidence(state);
  const cta = unavailable ? '' : `${state.mastered ? 'Review pathway' : state.set?.number ? `Continue Set ${state.set.number}` : 'Continue pathway'} →`;
  return `<button type="button" class="vocab-pathway-card has-study-art study-enter" data-action="open-pathway" data-pathway="${pathway.id}" data-pathway-status="${status}" data-study-accent="${escapeHtml(identity.accent)}"${disabled}><span class="vocab-pathway-card__identity"><span class="vocab-pathway-card__icon">${renderStudyIcon(identity.icon,{className:'study-icon--lg'})}</span><span class="vocab-pathway-card__head"><strong>${escapeHtml(identity.label)}</strong><small>${escapeHtml(pathway.id === 'paraphrasing' ? 'Express ideas in different ways' : pathway.id === 'spelling_recall' ? 'Build and recall vocabulary' : identity.purpose)}</small></span></span><span class="vocab-pathway-card__status"><small class="vocab-pathway-card__status-label">${escapeHtml(statusEyebrow)}</small><strong class="vocab-pathway-card__status-value">${escapeHtml(statusLabel)}</strong></span>${coverage || held ? `<span class="vocab-pathway-card__chips">${coverage}${held}</span>` : ''}${evidenceShell}<span class="vocab-pathway-ladder" aria-label="${escapeHtml(pathway.label)} ${state.set ? 'current set stages' : 'progression'}">${stages}</span><span class="vocab-pathway-card__cta">${escapeHtml(cta)}</span>${!unavailable && examConnection(pathway.id) ? `<span class="vocab-exam-card-skill">${renderStudyIcon("book")}<span>0511 · ${escapeHtml(examConnection(pathway.id).skill)}</span></span>` : ''}${pathwayArtSlot(pathway.id)}</button>`;
}

// "How do you want to practise?" sheet. `options` come from pathwayPracticeOptions(); locked ones stay visible with the reason, never hidden.
export function renderPracticeSheet({ pathwayId, options = [], lastFamilyId = null, bestAim = null, offline = false } = {}) {
  const identity = pathwayIdentity(pathwayId);
  if (offline) {
    // Set progress could not be checked, so no activity is offered (a stale list could name one this stage no longer accepts).
    return `<div class="vocab-sheet-backdrop" data-practice-sheet-backdrop data-pathway="${escapeHtml(pathwayId)}"><section class="vocab-sheet" role="dialog" aria-modal="true" aria-labelledby="vocabSheetTitle" data-practice-sheet data-sheet-offline data-study-accent="${escapeHtml(identity.accent)}"><header class="vocab-sheet__head"><span class="vocab-sheet__icon">${renderStudyIcon(identity.icon,{ className:'study-icon--lg' })}</span><div><p class="vocab-kicker">${escapeHtml(identity.label)}</p><h2 id="vocabSheetTitle">We can't check your progress right now</h2></div><button type="button" class="vocab-sheet__close" data-action="close-practice-sheet" aria-label="Close">${renderStudyIcon('close',{ className:'study-icon' })}</button></header><p class="vocab-sheet__or">Check your internet connection, then try again.</p><button type="button" class="vocab-sheet-option vocab-sheet-option--recommended" data-action="open-pathway" data-pathway="${escapeHtml(pathwayId)}" data-autofocus><span class="vocab-sheet-option__text"><strong>Try again</strong></span></button></section></div>`;
  }
  const lastUsable = options.find(option => option.family.id === lastFamilyId && option.status !== 'locked');
  const itemFor = option => {
    const { family, status, hint } = option;
    const locked = status === 'locked';
    const isLast = lastUsable && lastUsable.family.id === family.id;
    const note = hint ? `<span class="vocab-sheet-option__note">${escapeHtml(hint)}</span>` : '';
    const last = isLast ? '<span class="vocab-sheet-option__last">Last time</span>' : '';
    const marker = locked ? renderStudyIcon('lock',{ className:'study-icon' }) : renderStudyIcon('arrow',{ className:'study-icon' });
    return `<li><button type="button" class="vocab-sheet-option${locked ? ' is-locked' : ''}${isLast ? ' is-last' : ''}" data-action="start-practice-choice" data-pathway="${escapeHtml(pathwayId)}" data-family="${escapeHtml(family.id)}"${locked ? ' disabled aria-disabled="true"' : ''}${isLast ? ' data-autofocus' : ''}><span class="vocab-sheet-option__text"><strong>${escapeHtml(family.label)}</strong><small>${escapeHtml(family.description)}</small>${note}</span>${last}<span class="vocab-sheet-option__go" aria-hidden="true">${marker}</span></button></li>`;
  };
  // Same choices, same order inside each group: what a student can start now comes first, what is not open yet follows quietly.
  const openItems = options.filter(option => option.status !== 'locked').map(itemFor).join('');
  const lockedItems = options.filter(option => option.status === 'locked').map(itemFor).join('');
  const openGroup = openItems ? `<p class="vocab-sheet__or">Or choose one activity</p><ul class="vocab-sheet__list">${openItems}</ul>` : '';
  const lockedGroup = lockedItems ? `<p class="vocab-sheet__or vocab-sheet__or--locked">Not open yet</p><ul class="vocab-sheet__list vocab-sheet__list--locked">${lockedItems}</ul>` : '';
  return `<div class="vocab-sheet-backdrop" data-practice-sheet-backdrop data-pathway="${escapeHtml(pathwayId)}"><section class="vocab-sheet" role="dialog" aria-modal="true" aria-labelledby="vocabSheetTitle" data-practice-sheet data-study-accent="${escapeHtml(identity.accent)}"><header class="vocab-sheet__head"><span class="vocab-sheet__icon">${renderStudyIcon(identity.icon,{ className:'study-icon--lg' })}</span><div><p class="vocab-kicker">${escapeHtml(identity.label)}</p><h2 id="vocabSheetTitle">How do you want to practise?</h2></div><button type="button" class="vocab-sheet__close" data-action="close-practice-sheet" aria-label="Close">${renderStudyIcon('close',{ className:'study-icon' })}</button></header>${renderExamConnection(pathwayId,null,'before')}<button type="button" class="vocab-sheet-option vocab-sheet-option--recommended" data-action="start-recommended" data-pathway="${escapeHtml(pathwayId)}"${lastUsable ? '' : ' data-autofocus'}><span class="vocab-sheet-option__text"><strong>Recommended</strong><small${bestAim ? ' data-best-aim' : ''}>${escapeHtml(bestAim ?? 'Pick up where you are, with a balanced mix for this stage')}</small></span><span class="vocab-sheet-option__go" aria-hidden="true">${renderStudyIcon('arrow',{ className:'study-icon' })}</span></button>${openGroup}${lockedGroup}</section></div>`;
}

// Feature image for the Vocabulary Bank card (assets/support/vocabulary-bank.png);
// set it to null to fall back to a lightweight CSS word-card stack.
const VOCABULARY_BANK_IMAGE = 'assets/support/vocabulary-bank.png';
function vocabularyBankMedia() {
  return VOCABULARY_BANK_IMAGE
    ? `<figure class="vocab-bank-media"><img src="${escapeHtml(VOCABULARY_BANK_IMAGE)}" width="1200" height="446" alt="A student studying vocabulary from books and notes at a sunny library desk" loading="lazy" decoding="async"></figure>`
    : '<div class="vocab-bank-stack" aria-hidden="true"><span></span><span></span><span></span></div>';
}

// Shown only when every pathway that is live has been mastered but others are still to come. It is not Unit Mastery.
function releaseStatusLine(completion) {
  if (!completion?.releasedComplete) return '';
  return `<p class="vocab-release-status" data-release-status>All released pathways mastered · ${escapeHtml(completion.comingSoon)} coming soon</p>`;
}
export function renderVocabularyUnit(root, { unitNumber, unitTitle, progress, pathwayStates = {}, contentReady = true, completion = null } = {}) {
  const p = progress ?? { mastered:0, total:50, needsAnotherLook:0, reviewDue:0, stages:{} };
  const ready = contentReady !== false;
  const pathwayCards = VOCABULARY_PATHWAYS.map(pathway => renderPathwayCard(pathway,pathwayStates,ready)).join('');
  const mixedDisabled = ready ? '' : ' disabled aria-disabled="true"';
  root.innerHTML = `<main class="vocab-shell" data-unit-number="${escapeHtml(unitNumber)}"${unitOverviewAttr(unitNumber)}><header class="vocab-topbar vocab-topbar--unit vocab-study-nav" aria-label="Unit navigation"><button class="vocab-back vocab-back--chip" data-action="back-units" aria-label="Back to all units"><span class="vocab-back__arrow" aria-hidden="true">←</span> All units</button><span class="vocab-study-nav__brand">Vocabulary Builder</span></header><section class="${unitHeroClass(unitNumber)}"><div class="vocab-unit-hero__body"><div class="vocab-unit-hero__identity"><p class="vocab-kicker">Unit ${escapeHtml(unitNumber)}</p><span class="vocab-unit-hero__course">Cambridge IGCSE ESL 0511</span></div><h1>${escapeHtml(unitTitle)}</h1><div class="vocab-progress-row"><strong>${escapeHtml(p.mastered)} / ${escapeHtml(p.total)} overall mastered</strong><span>${escapeHtml(p.needsAnotherLook)} need another look</span><span>${escapeHtml(p.reviewDue)} ready for review</span></div>${renderStudyProgress(p.mastered,p.total,'Overall unit mastery')}${releaseStatusLine(completion)}${renderLearningProgress(p.stages)}</div>${unitHeroArt(unitNumber)}</section><section class="vocab-pathways"><div class="vocab-pathways__head"><p class="vocab-kicker">Build mastery step by step</p><h2>Choose a vocabulary pathway</h2><p>Work upwards through Recognise → Match → Apply → Recall → Mastery. Completed stages stay available for review.</p></div><div class="vocab-pathway-grid">${pathwayCards}</div></section>${renderGamesEntry(unitNumber)}<section class="vocab-route-grid vocab-route-grid--review vocab-support" aria-labelledby="vocabSupportTitle"><div class="vocab-support__head"><p class="vocab-kicker">Beyond the pathways</p><h2 id="vocabSupportTitle">Extra Practice &amp; Reference</h2></div><div class="vocab-support__grid"><article class="vocab-route-card vocab-route-card--mixed vocab-support-card vocab-support-card--mixed"><div class="vocab-support-card__top"><span class="vocab-support-card__icon" aria-hidden="true">${renderStudyIcon('shuffle',{className:'study-icon--lg'})}</span><div><p class="vocab-kicker">Review only</p><h3>Mixed Practice</h3></div></div><p class="vocab-support-card__copy">Review activities you have already unlocked across the six pathways. Mixed Practice does not skip you ahead.</p><figure class="vocab-bank-media vocab-mixed-media"><img src="assets/support/mixed-practice.png" width="1400" height="700" alt="Four students reviewing vocabulary together with word cards, notes and a timer" loading="lazy" decoding="async"></figure><button class="vocab-button vocab-button--primary" data-action="start-mixed-review"${mixedDisabled}>Start Mixed Practice</button><p class="vocab-support-card__sub">Or beat the clock</p><div class="vocab-time-grid" role="group" aria-label="Timed Mixed Practice">${[5,10,15,20].map(minutes => `<button class="vocab-button" data-action="start-mixed-review" data-minutes="${minutes}"${mixedDisabled}>${minutes} min</button>`).join('')}</div></article><article class="vocab-support-card vocab-support-card--bank"><div class="vocab-support-card__top"><span class="vocab-support-card__icon" aria-hidden="true">${renderStudyIcon('dictionary',{className:'study-icon--lg'})}</span><div><p class="vocab-kicker">Reference</p><h3>Vocabulary Bank</h3></div></div><p class="vocab-support-card__copy">Browse all ${escapeHtml(p.total)} Unit ${escapeHtml(unitNumber)} words in one place. Review meanings, examples, word families and key vocabulary support.</p>${vocabularyBankMedia()}<button class="vocab-button vocab-button--bank" data-action="view-all-words"${ready ? '' : ' disabled aria-disabled="true"'}>Open Vocabulary Bank ${renderStudyIcon('arrow',{className:'study-icon'})}</button></article></div></section></main>`;
}

export function renderVocabularyWords(root, { unitNumber, unitTitle, words = [] } = {}) {
  const rows = words.map(word => {
    const stage = word.learningStage ?? deriveLearningStage(word.mastery ?? { status:word.status ?? 'new' });
    const pathways = VOCABULARY_PATHWAYS.map(pathway => {
      const identity = pathwayIdentity(pathway.id);
      const state = word.pathways?.[pathway.id] ?? { currentStage:'recognise', needsPractice:false, mastered:false };
      const stageLabel = PATHWAY_STAGES.find(item => item.id === state.currentStage)?.label ?? 'Recognise';
      const visibleStage = state.mastered === true ? 'Mastery' : stageLabel;
      const support = state.needsPractice === true ? '<em>Needs practice</em>' : '';
      const masteryIcon = state.mastered === true ? renderStudyIcon('check',{className:'vocab-word-pathway__mastery'}) : '';
      return `<span class="vocab-word-pathway" data-word-pathway="${escapeHtml(pathway.id)}" data-stage="${escapeHtml(state.currentStage ?? 'recognise')}" data-study-accent="${escapeHtml(identity.accent)}"><small>${renderStudyIcon(identity.icon)}${escapeHtml(pathway.label)}</small><strong>${masteryIcon}${escapeHtml(visibleStage)}</strong>${support}</span>`;
    }).join('');
    const partOfSpeech = String(word.partOfSpeech ?? '').trim();
    const definition = String(word.definition ?? '').trim();
    const contextSentence = String(word.contextSentence ?? '').trim();
    const posHtml = partOfSpeech ? `<em class="vocab-dictionary-entry__pos">${escapeHtml(partOfSpeech)}</em>` : '';
    const definitionHtml = definition ? `<p class="vocab-dictionary-entry__definition">${escapeHtml(definition)}</p>` : '';
    const contextHtml = contextSentence ? `<div class="vocab-dictionary-entry__context"><span>In context</span><p>${escapeHtml(contextSentence)}</p></div>` : '';
    const dictionaryEntry = `<div class="vocab-dictionary-entry"><div class="vocab-dictionary-entry__heading"><strong class="vocab-dictionary-entry__term">${escapeHtml(word.term)}</strong>${posHtml}</div>${definitionHtml}${contextHtml}</div>`;
    return `<article class="vocab-word-row study-enter"><div class="vocab-word-row__head">${dictionaryEntry}<span class="vocab-state-pill" data-state="${escapeHtml(stage)}">${stage === 'mastered' ? renderStudyIcon('check') : ''}${escapeHtml(learningStageLabel(stage))}</span></div><div class="vocab-word-pathways" aria-label="${escapeHtml(word.term)} pathway progress">${pathways}</div></article>`;
  }).join('') || `<div class="vocab-empty study-milestone-card" data-study-empty>${renderStudyIcon('spark',{className:'study-icon--xl'})}<strong>No live words are available in this unit yet.</strong></div>`;
  root.innerHTML = `<main class="vocab-shell vocab-shell--words"><header class="vocab-topbar">${backChip({ action:'back-unit', label:`Unit ${unitNumber}`, aria:`Back to Unit ${unitNumber}` })}<span>Vocabulary detail</span></header><section class="${unitHeroClass(unitNumber)} vocab-unit-hero--detail"><div class="vocab-unit-hero__body"><p class="vocab-kicker">Unit ${escapeHtml(unitNumber)}</p><h1>All 50 words</h1><p class="vocab-unit-hero__theme">${escapeHtml(unitTitle)}</p><div class="vocab-hero-guide" data-hero-guide><p class="vocab-hero-guide__label">How progress works</p><p class="vocab-detail-note">Each word progresses independently through six pathways:</p><ol class="vocab-hero-stages" aria-label="The five stages every word moves through"><li>Recognise</li><li>Match</li><li>Apply</li><li>Recall</li><li>Mastery</li></ol></div></div>${unitHeroArt(unitNumber)}</section><section class="vocab-word-list">${rows}</section></main>`;
}

function supportMessage(support) {
  if (!support || support.action !== 'retry') return '';
  if (support.kind === 'partial_text' && support.clue) return `Hint: start with ${support.clue}`;
  if (support.kind === 'partial_build') return 'One part is fixed for you. Build the rest of the answer.';
  if (support.kind === 'narrow_evidence') return 'Look again at the text. The evidence has been narrowed down.';
  if (support.kind === 'narrow_match' || support.kind === 'narrow_drag_gap') return 'Try again with two choices.';
  if (support.kind === 'narrow_choices') return '';
  return 'Use the extra support and try once more.';
}

function matchOptions(question, support) {
  if (support?.kind === 'narrow_match') return support.options ?? [];
  if (Array.isArray(question?.matchOptions) && question.matchOptions.length) return question.matchOptions;
  return [];
}
function renderSelectOptions(options) {
  return `<option value="">Choose…</option>${(options ?? []).map(option => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`).join('')}`;
}
function renderMatchCards(question, retry, support) {
  const options = matchOptions(question,support);
  const cards = options.map(option => `<button type="button" class="vocab-match-card" data-match-card="${escapeHtml(option)}" aria-pressed="false">${escapeHtml(option)}</button>`).join('');
  return `<fieldset class="vocab-match-card-fieldset${retry ? ' is-retry' : ''}"><legend>${retry ? 'Choose from these two' : 'Choose the match'}</legend><div class="vocab-match-cue">${stimulusHtml(question?.matchCue ?? '')}</div><div class="vocab-match-card-grid">${cards}</div><input type="hidden" name="answer" required><button class="vocab-button vocab-button--primary" type="submit">${retry ? 'Try again' : 'Check answer'} ${renderStudyIcon('arrow')}</button></fieldset>`;
}

function renderAnswerControl(question, feedback, retry, support, matchView = null) {
  // Meaning → Match: one visible set of pairs. Finished (all correct, or answers shown after the supported retry) keeps the
  // set on screen, read-only, above Next. The set never renders a dropdown, a drop zone or chips.
  if (matchView?.set) {
    const done = Boolean(feedback?.correct) || support?.action === 'move_on';
    const set = renderMatchSet(matchView.set, matchView.state, { retry, finished:Boolean(feedback?.correct), reveal:!feedback?.correct && support?.action === 'move_on' });
    return done ? `${set}<button type="button" class="vocab-button vocab-button--primary" data-action="next-question">Next question ${renderStudyIcon('arrow')}</button>` : set;
  }
  if (feedback?.correct || support?.action === 'move_on') return `<button type="button" class="vocab-button vocab-button--primary" data-action="next-question">Next question ${renderStudyIcon('arrow')}</button>`;
  const responseMode = question?.responseMode ?? 'text';
  if (responseMode === 'choice') {
    const source = support?.kind === 'narrow_choices' ? support.options : question.options;
    const options = (source ?? []).map((option,index) => `<button type="button" class="vocab-choice vocab-choice-card" data-choice-answer="${escapeHtml(option)}"><span class="vocab-choice-card__key" aria-hidden="true">${String.fromCharCode(65 + index)}</span><span>${escapeHtml(option)}</span></button>`).join('');
    return `<fieldset class="vocab-choice-fieldset${retry ? ' is-retry' : ''}"><legend>${retry ? 'Choose from these two' : 'Choose your answer'}</legend><div class="vocab-choice-grid">${options}</div></fieldset>`;
  }
  if (responseMode === 'matching') {
    // Meaning → Match is only ever the two-sided set above; it has no single-card fallback.
    if (question?.type === 'word_definition_match') throw new Error('Meaning Match needs its set of curated pairs.');
    // Other Stage 2 matches render Match Cards. There is no select, chip or drop-zone fallback for matching.
    const normalizedMatch = String(question?.matchCue ?? '').trim() && Array.isArray(question?.matchOptions) && question.matchOptions.length;
    if (normalizedMatch) return renderMatchCards(question,retry,support);
    throw new Error('This matching activity is missing its match cue.');
  }
  if (responseMode === 'drag_gap') {
    // Tap-to-fill: tap a word and it fills the gap in the sentence. No drop zone, no dropdown, no dragging. The answer is still one word
    // in the hidden `answer` field, so marking, evidence and saving are exactly as before. Check stays disabled until a word is chosen.
    const options = support?.kind === 'narrow_drag_gap' ? support.options : (question.draggables ?? question.wordBank ?? []);
    const chips = (options ?? []).map(option => `<button type="button" class="vocab-gap-chip" data-gap-choice="${escapeHtml(option)}" aria-pressed="false">${escapeHtml(option)}</button>`).join('');
    return `<fieldset class="vocab-drag-gap${retry ? ' is-retry' : ''}" data-gap-fill><legend>${retry ? 'Try the gap again' : 'Drag a word into the gap'}</legend><p class="vocab-gap-hint">Drag a word card onto the gap in the sentence. (Keyboard: focus a word and press Enter.)</p><div class="vocab-gap-bank">${chips}</div><input type="hidden" name="answer" value=""><button class="vocab-button vocab-button--primary" type="submit" data-gap-submit disabled aria-disabled="true">${retry ? 'Check supported answer' : 'Check answer'}</button></fieldset>`;
  }
  if (responseMode === 'slots') {
    // Multi-slot typed Mastery (type_in_passage, family_multi_form, upgrade_passage): one typed box per slot, no bank, no options.
    // The slot boxes are joined into one answer at submit time; the item is correct only when every slot is right.
    const rows = (question.slots ?? []).map((slot,index) => {
      const sentence = String(slot?.sourceText ?? '');
      const parts = sentence.split(/_{2,}/);
      const field = `<input class="vocab-slot-input" data-slot-input name="slot-${index}" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80" aria-label="${escapeHtml(slot?.label ?? `Gap ${index + 1}`)}">`;
      const body = parts.length > 1 ? `${escapeHtml(parts[0])}${field}${escapeHtml(parts.slice(1).join(''))}` : `${escapeHtml(sentence)}<br>${field}`;
      return `<li class="vocab-slot-row"><span class="vocab-slot-label">${escapeHtml(slot?.label ?? `Gap ${index + 1}`)}</span><p>${body}</p></li>`;
    }).join('');
    return `<fieldset class="vocab-slots${retry ? ' is-retry' : ''}" data-slots><legend>${retry ? 'Try each gap again' : 'Type your answer in every gap'}</legend><ol class="vocab-slot-list">${rows}</ol><p class="vocab-slot-notice" data-slot-notice role="alert"></p><button class="vocab-button vocab-button--primary" type="submit">${retry ? 'Check supported answer' : 'Check answers'}</button></fieldset>`;
  }
  if (responseMode === 'spelling') {
    return `<div class="vocab-spelling-pattern" aria-label="Spelling clue">${escapeHtml(question?.spellingPattern ?? '')}</div><label>${retry ? 'Try the spelling again' : 'Type the word'}<input name="answer" required autocomplete="off" maxlength="120" spellcheck="false" aria-describedby="vocab-support-hint"></label><button class="vocab-button vocab-button--primary" type="submit">${retry ? 'Check supported answer' : 'Check answer'}</button>`;
  }
  if (responseMode === 'tiles') {
    const fixed = support?.kind === 'partial_build' ? (support.fixedChunks ?? []) : [];
    const fixedAnswer = fixed.join(' ');
    const source = support?.kind === 'partial_build' ? support.remainingTiles : question.tiles;
    if (Array.isArray(question.missingTemplate) && !fixed.length) {
      const shown = question.missingTemplate.map(letter => letter ?? '_').join(' ');
      return `<div class="vocab-build-answer vocab-missing-letters" data-tile-build data-missing-template='${escapeHtml(JSON.stringify(question.missingTemplate))}' data-filled="[]" aria-live="polite">${escapeHtml(shown)}</div><div class="vocab-tile-bank">${(source ?? []).map(tile => `<button type="button" class="vocab-tile" data-tile-answer="${escapeHtml(tile)}">${escapeHtml(tile)}</button>`).join('')}</div><input type="hidden" name="answer" value=""><div class="vocab-answer-actions"><button type="button" class="vocab-button" data-action="clear-tile-answer" data-fixed-answer="">Clear answer</button><button class="vocab-button vocab-button--primary" type="submit">${retry ? 'Check supported answer' : 'Check answer'}</button></div><p class="vocab-inline-validation" data-tile-validation role="alert"></p>`;
    }
    const fixedHtml = fixed.length ? `<div class="vocab-build-answer"><span class="vocab-build-fixed">${fixed.map(escapeHtml).join(' ')}</span><span data-tile-build></span></div>` : '<div class="vocab-build-answer" data-tile-build aria-live="polite">Choose tiles to build your answer</div>';
    const tiles = (source ?? []).map(tile => `<button type="button" class="vocab-tile" data-tile-answer="${escapeHtml(tile)}">${escapeHtml(tile)}</button>`).join('');
    return `${fixedHtml}<div class="vocab-tile-bank">${tiles}</div><input type="hidden" name="answer" value="${escapeHtml(fixedAnswer)}"><div class="vocab-answer-actions"><button type="button" class="vocab-button" data-action="clear-tile-answer" data-fixed-answer="${escapeHtml(fixedAnswer)}">Clear answer</button><button class="vocab-button vocab-button--primary" type="submit">${retry ? 'Check supported answer' : 'Check answer'}</button></div>${question.type === 'spelling_rebuild' ? '<p class="vocab-inline-validation" data-tile-validation role="alert"></p>' : ''}`;
  }
  if (responseMode === 'evidence') {
    const source = support?.kind === 'narrow_evidence' ? support.options : question.evidenceOptions;
    const options = (source ?? []).map(option => `<button type="button" class="vocab-evidence-option" data-evidence-answer="${escapeHtml(option)}">${escapeHtml(option)}</button>`).join('');
    return `<fieldset class="vocab-choice-fieldset${retry ? ' is-retry' : ''}"><legend>${retry ? 'Look again and choose' : 'Select the evidence'}</legend><div class="vocab-evidence-grid">${options}</div></fieldset>`;
  }
  return `<label>${retry ? 'Try your answer again' : question?.answerLabel ? escapeHtml(question.answerLabel) : 'Your answer'}<input name="answer" required autocomplete="off" maxlength="500"${question?.answerLabel ? ' autocapitalize="off" spellcheck="false"' : ' aria-describedby="vocab-support-hint"'}></label><button class="vocab-button vocab-button--primary" type="submit">${retry ? 'Check supported answer' : 'Check answer'}</button>`;
}

function renderPathwaySessionProgress(pathwayId, pathwayStage) {
  const pathway = VOCABULARY_PATHWAYS.find(candidate => candidate.id === pathwayId);
  const stageIndex = PATHWAY_STAGES.findIndex(candidate => candidate.id === pathwayStage);
  if (!pathway || stageIndex < 0) return '';
  const identity = pathwayIdentity(pathway.id);
  const position = stageIndex + 1;
  const stageLabel = PATHWAY_STAGES[stageIndex].label;
  const progress = position * 20;
  return `<div class="vocab-pathway-session-progress" data-pathway-session-progress="${escapeHtml(pathway.id)}" data-pathway-stage="${escapeHtml(pathwayStage)}" data-study-accent="${escapeHtml(identity.accent)}"><div class="vocab-pathway-session-progress__copy"><span class="vocab-pathway-session-progress__identity">${renderStudyIcon(identity.icon)}<strong>${escapeHtml(pathway.label)}</strong></span><span>${escapeHtml(stageLabel)} · Stage ${position} of 5</span></div><div class="vocab-pathway-progress" role="progressbar" aria-label="${escapeHtml(pathway.label)} pathway progress: ${escapeHtml(stageLabel)}, stage ${position} of 5" aria-valuemin="1" aria-valuemax="5" aria-valuenow="${position}"><span class="vocab-pathway-progress__fill" style="--pathway-progress:${progress}%"></span></div></div>`;
}

const PARAPHRASE_TYPES = new Set(['phrase_match','build_paraphrase','complete_paraphrase','rewrite_phrase','rewrite_idea','improve_vocabulary','explain_another_way','same_idea','build_same_idea','spot_meaning_change']);
const RECALL_TYPES = new Set(['type_missing_word','spell_word','spell_in_context','type_word_from_definition','spelling_rebuild','gloss_in_context_type','type_in_passage','precision_type_cued','upgrade_passage','family_multi_form']);
export function questionLook(question) {
  const type = String(question?.type ?? '');
  if (/word_famil/.test(type)) return 'family';
  if (PARAPHRASE_TYPES.has(type)) return 'paraphrase';
  if (RECALL_TYPES.has(type) || question?.responseMode === 'spelling') return 'recall';
  if (question?.responseMode === 'choice') return 'choose';
  return 'other';
}

let lastQuestionKey = null;
function isFreshQuestion(question, term) {
  const key = [question?.type, question?.prompt, question?.sourceText, question?.sourceIdea, question?.sourcePhrase, term].join('|');
  const fresh = key !== lastQuestionKey;
  lastQuestionKey = key;
  return fresh;
}

// After a correct check the learner's word stays in the sentence, highlighted in gold (so the gap never springs back to empty).
function gapSlotHtml(gap, feedback) {
  const answer = feedback?.correct ? String(feedback.filledAnswer ?? '').trim() : '';
  if (!answer) return `<span class="vocab-gap-slot" data-gap-slot aria-label="Gap in the sentence">${escapeHtml(gap)}</span>`;
  return `<span class="vocab-gap-slot is-filled vocab-gap-filled is-correct-answer" data-gap-slot data-gap-correct aria-label="Correct answer: ${escapeHtml(answer)}">${escapeHtml(answer)}</span>`;
}

// Streak chip (from 3 in a row) and three star pips that light at 5 / 7 / 9 correct. One fixed-size slot: it never changes the header height.
function renderSessionFlair(streak, score, missionSize) {
  const pips = starPipsFor(score,missionSize);
  if (!pips) return '';
  const chip = Number(streak) >= STREAK_CHIP_FROM ? `<span class="vocab-streak-chip" data-streak-chip>${renderStudyIcon('spark')}<b>${escapeHtml(Math.floor(Number(streak)))}</b><span class="vocab-sr-only"> in a row</span></span>` : '';
  const stars = pips.thresholds.map((threshold,index) => `<span class="vocab-star-pip${index < pips.lit ? ' is-lit' : ''}" data-star-pip="${threshold}"></span>`).join('');
  return `<span class="vocab-session-flair" data-session-flair>${chip}<span class="vocab-star-pips" role="img" aria-label="${escapeHtml(pips.label)}" data-star-pips data-lit="${pips.lit}">${stars}</span></span>`;
}

export function renderVocabularyQuestion(root, { unitNumber, unitTitle, question, term, sessionLabel, learningStage = null, pathwayId = null, pathwayStage = null, sessionPosition = null, sessionTotal = 10, streak = 0, sessionScore = 0, missionSize = null, feedback = null, retry = false, support = null, milestone = null, matchSet = null, matchState = null, adaptive = null } = {}) {
  const matchView = matchSet && matchState ? { set:matchSet, state:matchState } : null;
  const fixedPathwayId = pathwayId ?? question?.pathwayId ?? null;
  const fixedPathwayStage = pathwayStage ?? question?.pathwayStage ?? null;
  const identity = pathwayIdentity(fixedPathwayId);
  const feedbackState = feedback?.correct ? 'correct' : feedback ? 'retry' : null;
  const feedbackHtml = feedback ? `<div class="vocab-feedback study-feedback ${feedback.correct ? 'is-positive study-success' : 'is-supportive study-error'}" data-study-feedback="${feedbackState}">${renderStudyIcon(feedback.correct ? 'check' : 'spark',{className:'study-icon--lg'})}<div><strong>${escapeHtml(feedback.message)}</strong>${feedback.momentum ? `<span class="study-momentum" data-study-momentum>${renderStudyIcon('spark')}${escapeHtml(feedback.momentum)}</span>` : ''}${feedback.detail ? `<p>${escapeHtml(feedback.detail)}</p>` : ''}</div></div>` : '';
  const supportText = matchView ? '' : supportMessage(support);
  const supportHtml = supportText ? `<div id="vocab-support-hint" class="vocab-support-hint study-feedback" data-study-support>${renderStudyIcon('bulb')}<span>${escapeHtml(supportText)}</span></div>` : '';
  const definition = activityDefinition(question?.type);
  const questionLabel = definition?.label ?? titleCase(question?.type ?? 'Practice');
  const presentation = adaptive?.presentation ?? questionPresentation(question);
  const source = presentation.source;
  const visibleTerm = !HIDE_TARGET_TYPES.has(question?.type) ? term : '';
  const matchCue = String(question?.matchCue ?? '').trim();
  const sourceDuplicatesMatchCue = source && matchCue && normalizedDisplayText(source.text) === normalizedDisplayText(matchCue);
  const sourceHtml = source ? stimulusHtml(source.text, { term:visibleTerm, dragGap:question?.responseMode === 'drag_gap', feedback }) : '';
  const questionContext = source && !sourceDuplicatesMatchCue && question?.responseMode !== 'slots' ? `<aside class="vocab-question-context vocab-source-text"><span>${escapeHtml(source.label)}</span><p>${sourceHtml}</p></aside>` : '';
  const rewriteContext = presentation.rewrite ? `<aside class="vocab-question-context vocab-rewrite-text"><span>Your rewrite</span><p>${stimulusHtml(presentation.rewrite)}</p></aside>` : '';
  const targetPill = term && !matchView && visibleTerm ? `<div class="vocab-target-pill" aria-label="Target word or phrase">${escapeHtml(term)}</div>` : '';
  const stageNumber = fixedPathwayStage === 'mastery' ? 2 : 1;
  const stageLabel = stageNumber === 2 ? 'Mastery' : 'Recall';
  const pathwayProgress = adaptive
    ? fixedPathwayStage && `<div class="vocab-adaptive-stage"><span>Stage ${stageNumber} of 2</span>${renderStudyProgress(stageNumber,2,`Stage ${stageNumber} of 2`)}</div>`
    : renderPathwaySessionProgress(fixedPathwayId,fixedPathwayStage);
  const stage = learningStage ?? question?.learningStage ?? null;
  const stageCue = !pathwayProgress && LEARNING_STAGES.includes(stage) ? `<span class="vocab-learning-stage" data-stage="${escapeHtml(stage)}"><strong>${escapeHtml(learningStageLabel(stage))}</strong><small>${learningStagePosition(stage)} of 5</small></span>` : '';
  const skillCue = pathwayProgress || `<span>${escapeHtml(definition?.skillFamily ? titleCase(definition.skillFamily) : '')}</span>${stageCue}`;
  const safeTotal = Math.max(1,Number(sessionTotal) || 10);
  const safePosition = Number.isFinite(Number(sessionPosition)) ? Math.max(1,Math.min(safeTotal,Number(sessionPosition))) : 1;
  const sessionProgress = `<div class="vocab-question-session-progress" data-study-session-progress data-study-accent="${escapeHtml(identity.accent)}"><span${adaptive ? ' data-challenge-progress' : ''}>${adaptive ? `${stageLabel} · ${safePosition} of ${safeTotal} · Set ${escapeHtml(adaptive.setNumber)}` : `${safePosition} / ${safeTotal}`}</span>${renderStudyProgress(safePosition,safeTotal,`Question ${safePosition} of ${safeTotal}`)}${renderSessionFlair(streak,sessionScore,missionSize)}</div>`;
  const answerForm = adaptive?.status
    ? `<div class="vocab-answer-form"><p role="status">${escapeHtml(adaptive.status.message)}</p>${adaptive.status.action ? `<button type="button" class="vocab-button vocab-button--primary" data-challenge-${adaptive.status.action === 'retry' ? 'retry' : 'return'}>${adaptive.status.action === 'retry' ? 'Reconnect' : 'Back to Unit'}</button>` : ''}</div>`
    : `<form data-form="${adaptive ? 'adaptive-answer' : 'vocabulary-answer'}" class="vocab-answer-form">${renderAnswerControl(question, adaptive ? null : feedback, retry, support, matchView)}</form>`;
  const responseArea = retry && !feedback?.correct
    ? `<section class="vocab-retry-stage study-enter">${feedbackHtml}${supportHtml}${answerForm}</section>`
    : `<section class="vocab-response-stage${feedback?.correct ? ' is-correct' : ''}">${feedbackHtml}${supportHtml}${answerForm}</section>`;
  const milestoneHtml = milestone ? `<section class="study-milestone-card study-milestone" data-study-milestone="${escapeHtml(milestone.kind)}">${milestoneArt(milestone.kind)}<strong>${escapeHtml(milestone.title ?? '')}</strong></section>` : '';
  root.innerHTML = `<main class="vocab-shell vocab-shell--session"${unitThemeAttr(unitNumber)} data-study-accent="${escapeHtml(identity.accent)}"><header class="vocab-topbar"${adaptive ? ' aria-label="Cambridge IGCSE ESL 0511 unit navigation"' : ''}>${backChip({ action:adaptive ? 'adaptive-exit' : 'leave-session', label:`Unit ${unitNumber}`, aria:`Leave this activity and go back to Unit ${unitNumber}` })}<span>${escapeHtml(sessionLabel ?? '')}</span></header><section class="vocab-question-card study-enter" data-study-question${adaptive ? ' data-adaptive-challenge' : ''} data-question-look="${questionLook(question)}"${isFreshQuestion(question,term) ? ' data-question-fresh' : ''}><div class="vocab-study-question-header"><div class="vocab-study-question-header__path">${renderStudyIcon(identity.icon,{className:'study-icon--lg'})}<div><strong>${escapeHtml(identity.label)}</strong><small>${escapeHtml(PATHWAY_STAGES.find(item => item.id === fixedPathwayStage)?.label ?? questionLabel)}</small></div></div>${!adaptive?.status ? sessionProgress : ''}</div><div class="vocab-question-meta"><p class="vocab-kicker">${adaptive ? `Adaptive Challenge · Set ${escapeHtml(adaptive.setNumber)}` : escapeHtml(questionLabel)}</p><div class="vocab-question-meta__right">${skillCue}</div></div><h1 class="vocab-question-prompt">${instructionHtml(matchView ? 'Match each word with its definition.' : presentation.instruction,question)}</h1>${targetPill}${question?.clue ? `<p class="vocab-clue" data-question-clue>${escapeHtml(question.clue)}</p>` : ''}${questionContext}${rewriteContext}${responseArea}${milestoneHtml}${adaptive?.status?.completed === true ? renderExamConnection(fixedPathwayId,'mastery','after') : !adaptive?.status ? renderExamConnection(fixedPathwayId,fixedPathwayStage,'during') : ''} </section><p class="vocab-session-unit">Unit ${escapeHtml(unitNumber)} — ${escapeHtml(unitTitle)}</p></main>`;
}

// Controlled variety for correct answers: the explanation stays exactly as before, only the short lead changes. `variant` is any
// integer (the app passes a per-question number); without it the lead is the plain "Correct".
const CORRECT_LEADS = Object.freeze(['Correct','Nice work','Exactly','Strong choice','That’s it','Nailed it']);
export function supportiveFeedback({ correct, misconceptionCategory, recovery, term, meaning, questionType, variant = null } = {}) {
  const lead = correct && Number.isInteger(variant) ? CORRECT_LEADS[Math.abs(variant) % CORRECT_LEADS.length] : 'Correct';
  const word = term ? `“${term}”` : 'the language';
  const clearMeaning = String(meaning ?? '').trim();
  if (correct && recovery) return 'Good recovery — you kept the meaning accurately this time.';
  if (correct && questionType === 'meaning_match' && clearMeaning) return `${lead} — ${word} means ${clearMeaning} here.`;
  if (correct && ['phrase_match','build_paraphrase','complete_paraphrase','rewrite_phrase'].includes(questionType)) return `${lead} — that version keeps the phrase meaning.`;
  if (correct && ['same_idea','build_same_idea','rewrite_idea','spot_meaning_change'].includes(questionType)) return `${lead} — you tracked the whole idea accurately.`;
  if (correct && ['question_text_bridge','find_evidence'].includes(questionType)) return `${lead} — that wording points to the same information in the text.`;
  if (correct) return `${lead} — that answer fits the meaning and context.`;
  const messages = {
    quantity_change:'Not quite — the quantity changed. Keep words such as some, many, most and all precise.',
    degree_change:'Not quite — the strength or certainty changed. Keep the original degree of meaning.',
    time_change:'Not quite — the timing changed. Keep the original time relationship.',
    cause_effect_change:'Not quite — the cause and result relationship changed.',
    contrast_change:'Not quite — the relationship between the ideas changed.',
    added_information:'Not quite — that version adds information that was not in the original.',
    omitted_information:'Not quite — an important part of the original meaning has disappeared.',
    unnatural_collocation:'The idea is close, but that word combination is not natural English.',
    too_vague:'The idea is related, but the wording is too vague to keep the meaning precisely here.',
    register_mismatch:'The meaning is close, but the register does not fit this context.',
    related_but_inaccurate:'Close — the meaning is related, but it is not precise enough here.',
    wrong_form:'Right idea — check the word form.'
  };
  if (messages[misconceptionCategory]) return `${messages[misconceptionCategory]} Try once more with support.`;
  if (clearMeaning && questionType === 'meaning_match') return `Not quite. Here, ${word} means ${clearMeaning}. Try once more with support.`;
  if (['spelling_choice','spelling_cue_match','spelling_rebuild','spell_word','spell_in_context','spot_the_error'].includes(questionType)) return 'Not quite. Check the spelling carefully and try once more with support.';
  return 'Not quite. Check the meaning carefully and try once more with support.';
}

function renderCompletionRing(score, total) {
  const fraction = total > 0 ? Math.max(0, Math.min(1, score / total)) : 0;
  const circumference = 2 * Math.PI * 54;
  const offset = (circumference * (1 - fraction)).toFixed(2);
  return `<svg class="vocab-finish-ring" viewBox="0 0 120 120" aria-hidden="true" focusable="false"><circle class="vocab-finish-ring__track" cx="60" cy="60" r="54"/><circle class="vocab-finish-ring__fill" cx="60" cy="60" r="54" style="--ring-circumference:${circumference.toFixed(2)};--ring-offset:${offset}"/></svg>`;
}

function renderFinishStars(stars) {
  const count = Number(stars);
  if (!Number.isFinite(count) || count <= 0) return '';
  const glyphs = Array.from({ length:3 },(_, index) => `<span aria-hidden="true"${index < count ? '' : ' class="is-empty"'}>★</span>`).join('');
  return `<div class="vocab-finish-stars" aria-label="${count} out of 3 stars earned">${glyphs}</div>`;
}

function renderFinishLadder(model = {}) {
  const completed = new Set(Array.isArray(model.completedStages) ? model.completedStages : []);
  const activeStage = model.variant === 'stage-complete' ? model.nextStageId : model.stageId;
  return PATHWAY_STAGES.map(stage => {
    let state = 'locked';
    if (model.variant === 'mastered' || completed.has(stage.id) || (model.variant === 'stage-complete' && stage.id === model.stageId)) state = 'complete';
    else if (stage.id === activeStage) state = 'current';
    const marker = state === 'complete' ? '✓' : state === 'current' ? '●' : '○';   // glyphs stay as text so the state is never colour-only
    return `<span class="vocab-finish-stage" data-state="${state}" data-stage="${escapeHtml(stage.id)}"><i aria-hidden="true">${marker}</i><small>${escapeHtml(stage.label)}</small></span>`;
  }).join('');
}

// Server-confirmed mission result. The slot is reserved (same height) from the first paint so filling it never shifts the card.
export function renderEngagementSlot() {
  return '<section class="vocab-engagement" data-engagement-slot data-engagement="pending" aria-live="polite" aria-busy="true"><p class="vocab-engagement__headline">Saving your mission…</p></section>';
}
export function renderEngagementStrip(info) {
  if (!info) return '';
  // Presentation only: the model's chips are unchanged. Mission count is a quiet label beside the headline; XP, streak and level are the stats.
  const chipValue = chip => {
    const label = String(chip.label ?? '');
    const level = label.match(/^(Level up: )?Level (\d+)$/);
    if (chip.id === 'level' && level) return { value:level[2], caption:level[1] ? 'Level up' : 'Level' };
    const xp = label.match(/^(\+?\d+) XP$/);
    if (chip.id === 'xp' && xp) return { value:xp[1], caption:'XP' };
    const streak = label.match(/^Best clean streak (\d+)$/);
    if (chip.id === 'streak' && streak) return { value:streak[1], caption:'Best clean streak' };
    return { value:'', caption:label };
  };
  const missionChip = info.chips.find(chip => chip.id === 'mission');
  const statChips = info.chips.filter(chip => chip.id !== 'mission');
  const mission = missionChip ? `<span class="vocab-engagement__mission" data-engagement-chip="mission">${escapeHtml(missionChip.label)}</span>` : '';
  const chips = statChips.map(chip => { const { value, caption } = chipValue(chip); return `<li data-engagement-chip="${escapeHtml(chip.id)}" aria-label="${escapeHtml(chip.label)}">${value ? `<b>${escapeHtml(value)}</b> ` : ''}<span>${escapeHtml(caption)}</span></li>`; }).join('');
  const unlockedLine = info.unlockedLine ? `<p class="vocab-engagement__unlocked" data-achievement-unlocked>${renderStudyIcon('trophy',{className:'study-icon'})}<span>${escapeHtml(info.unlockedLine)}</span></p>` : '';
  const next = info.challenge ? `<p class="vocab-engagement__next" data-next-challenge="${escapeHtml(info.challenge.kind)}"><strong>Next challenge</strong><span>${escapeHtml(info.challenge.text)}</span></p>` : '';
  return `<div class="vocab-engagement__top"><p class="vocab-engagement__headline">${info.isPersonalBest ? renderStudyIcon('spark',{className:'study-icon'}) : ''}<span>${escapeHtml(info.headline)}</span></p>${mission}</div>${chips ? `<ul class="vocab-engagement__chips">${chips}</ul>` : ''}${unlockedLine}${next}<span class="vocab-sr-only" data-engagement-spoken>${escapeHtml(info.spoken)}</span>`;
}

export function renderSessionSummary(root, { durationMinutes = null, summary = {}, practiceMode = 'adaptive', nextPractice = null, pathwayId = null, finishModel = null, engagementPending = false } = {}) {
  const engagementSlot = engagementPending ? renderEngagementSlot() : '';
  if (finishModel && pathwayId) {
    const identity = pathwayIdentity(pathwayId);
    const score = Number(finishModel.score ?? summary.strengthened ?? 0);
    const denominator = Number(finishModel.denominator ?? summary.practised ?? 0);
    const needsAnotherLook = Number(finishModel.needsAnotherLook ?? summary.needsAnotherLook ?? 0);
    const stars = renderFinishStars(finishModel.stars);
    const context = finishModel.pathwayLabel && finishModel.stageLabel
      ? `<div class="vocab-finish-context"><strong>${escapeHtml(finishModel.pathwayLabel)} · ${escapeHtml(finishModel.stageLabel)}</strong><span>${finishModel.setCount > 1 ? `Set ${escapeHtml(finishModel.setNumber)} of ${escapeHtml(finishModel.setCount)} · ` : ''}Stage ${escapeHtml(finishModel.stageNumber)} of ${PATHWAY_STAGES.length}</span></div>${finishModel.nextLine ? `<p class="vocab-finish-next" data-finish-next data-next-kind="${escapeHtml(finishModel.nextKind ?? '')}" data-next-stage="${escapeHtml(finishModel.nextStageId ?? '')}">${escapeHtml(finishModel.nextLine)}</p>` : ''}`
      : '';
    const burst = `<span class="vocab-burst" aria-hidden="true">${Array.from({ length:14 },(_, index) => `<i style="--a:${Math.round(index * 360 / 14)}deg;--d:${index % 2 ? 62 : 84}px"></i>`).join('')}</span>`;
    const unlock = finishModel.variant === 'stage-complete'
      ? `<div class="vocab-finish-unlock vocab-finish-unlock--stage" data-finish-celebration="stage"><span>${escapeHtml(finishModel.kicker)}</span><strong>${escapeHtml(String(finishModel.nextStageLabel ?? '').toUpperCase())} UNLOCKED</strong>${burst}</div>`
      : finishModel.variant === 'set-complete'
        ? `<div class="vocab-finish-unlock vocab-finish-unlock--stage" data-finish-celebration="set"><span>${escapeHtml(finishModel.kicker)}</span><strong>SET ${escapeHtml(finishModel.setNumber)} IN MAINTAIN</strong>${burst}</div>`
      : finishModel.variant === 'mastered'
        ? `<div class="vocab-finish-unlock vocab-finish-unlock--mastered" data-finish-celebration="mastered"><strong>${finishModel.setCount != null ? 'Every Set in Maintain' : 'All five stages complete'}</strong>${burst}</div>`
        : '';
    const primary = finishModel.primaryAction
      ? `<button class="vocab-button vocab-button--primary vocab-finish-cta" data-action="continue-practice">${escapeHtml(finishModel.primaryAction.label)} ${renderStudyIcon('arrow')}</button>`
      : finishModel.nextStep
        ? `<button class="vocab-button vocab-button--primary vocab-finish-cta" data-action="${escapeHtml(finishModel.nextStep.id)}" data-next-step>${escapeHtml(finishModel.nextStep.label)} ${renderStudyIcon('arrow')}</button>`
        : '';
    // One renderer for the completion screen: hero (result), progression (where you are / what is next), rewards (evidence, XP, unlocks), actions.
    const art = completionArt(finishModel.variant === 'mastered' ? 'mastered' : (finishModel.variant === 'stage-complete' || finishModel.variant === 'set-complete') ? 'stage_advanced' : 'completion');
    const secondary = pathwayId ? `<button class="vocab-button vocab-finish-secondary" data-action="choose-practice" data-pathway="${escapeHtml(pathwayId)}">Try another activity</button>` : '';
    root.innerHTML = `<main class="vocab-shell vocab-shell--finish" data-study-accent="${escapeHtml(identity.accent)}"><article class="vocab-summary-card vocab-finish-card study-milestone-card" data-study-completion data-completion-sequence="done" data-finish-variant="${escapeHtml(finishModel.variant)}" aria-label="${escapeHtml(finishModel.accessibleSummary ?? '')}"><header class="vocab-finish-hero">${art}<div class="vocab-summary-identity">${renderStudyIcon(identity.icon,{className:'study-icon--xl'})}<p class="vocab-kicker">${escapeHtml(finishModel.variant === 'session' ? 'SESSION COMPLETE' : finishModel.kicker)}</p></div><h1 data-session-finish-heading tabindex="-1">${escapeHtml(finishModel.heading)}</h1><div class="vocab-finish-score" data-completion-score data-score="${escapeHtml(score)}" data-total="${escapeHtml(denominator)}">${renderCompletionRing(score,denominator)}<div class="vocab-finish-score__text"><strong><span data-count-up>${escapeHtml(score)}</span> / ${escapeHtml(denominator)}</strong><span>correct</span></div></div>${stars}<p class="vocab-finish-support">${escapeHtml(finishModel.supportCopy)}</p></header><div class="vocab-finish-body"><section class="vocab-finish-progress" aria-label="Progression">${context}<div class="vocab-finish-ladder" aria-label="${escapeHtml(finishModel.pathwayLabel)} pathway stages">${renderFinishLadder(finishModel)}</div>${unlock}</section><section class="vocab-finish-rewards" aria-label="Reward"><div class="vocab-finish-evidence"><div><strong>${escapeHtml(score)}</strong><span>words strengthened</span></div><div><strong>${escapeHtml(needsAnotherLook)}</strong><span>need another look</span></div></div>${engagementSlot}</section></div>${renderExamConnection(pathwayId,finishModel.stageId,'after',{score,total:denominator})}<button type="button" class="vocab-completion-skip" data-action="skip-animation" hidden>Skip animation</button><div class="vocab-summary-actions vocab-finish-actions">${primary}${secondary}<button class="vocab-button vocab-finish-tertiary" data-action="back-unit">Finish for now</button></div></article></main>`;
    return;
  }

  const selected = focusDefinition(practiceMode);
  const identity = pathwayIdentity(pathwayId);
  const practised = Number(summary.practised ?? 0);
  const title = durationMinutes ? `${durationMinutes}-minute session complete` : `${selected.label} session complete`;
  const next = nextPractice ? `<p class="vocab-next-practice"><strong>Next useful practice:</strong> ${escapeHtml(focusDefinition(nextPractice).label)}</p>` : '';
  const mastered = Number(summary.mastered ?? 0);
  const masteredCard = mastered > 0 ? `<div><strong>${escapeHtml(mastered)}</strong><span>mastered</span></div>` : '';
  // Same slot size for every summary; only the ten-activity (untimed) completion gets the celebratory rays.
  const celebration = completionArt('completion', { rays:!durationMinutes && practised >= 10 });
  root.innerHTML = `<main class="vocab-shell" data-study-accent="${escapeHtml(identity.accent)}"><section class="vocab-summary-card study-milestone-card" data-study-completion>${celebration}<div class="vocab-summary-identity">${renderStudyIcon(identity.icon,{className:'study-icon--xl'})}<p class="vocab-kicker">Progress made</p></div><h1>${practised >= 10 ? 'Great work!' : escapeHtml(title)}</h1><p class="vocab-summary-subtitle">${escapeHtml(title)}</p><div class="vocab-summary-grid"><div><strong>${escapeHtml(practised)}</strong><span>activities completed</span></div><div><strong>${escapeHtml(summary.strengthened ?? 0)}</strong><span>successful activities</span></div>${masteredCard}<div><strong>${escapeHtml(summary.secure ?? 0)}</strong><span>moved to Secure</span></div></div><p>${escapeHtml(summary.needsAnotherLook ?? 0)} still need another look. They will return in a different form.</p>${engagementSlot}${next}${renderExamConnection(pathwayId,null,'after',{score:Number(summary.strengthened ?? 0),total:practised})}<div class="vocab-summary-actions"><button class="vocab-button vocab-button--primary vocab-finish-cta" data-action="continue-practice">Continue practising ${renderStudyIcon('arrow')}</button><button class="vocab-button" data-action="back-unit">Back to unit</button></div></section></main>`;
}

export function renderVocabularyError(root, message) {
  root.innerHTML = `<main class="vocab-shell"><section class="vocab-summary-card study-milestone-card" data-study-error-state>${renderStudyIcon('spark',{className:'study-icon--xl'})}<h1>Unable to continue</h1><p>${escapeHtml(message)}</p><a class="vocab-button" href="./">Back to Hub</a></section></main>`;
}
