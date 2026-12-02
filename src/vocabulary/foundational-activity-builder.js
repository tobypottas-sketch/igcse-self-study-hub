import { formClass } from './question-quality-gate.js?v=meaning-recovery-v1';
import { shuffleAnswerOptions } from './answer-option-shuffle.js';
import { activityDefinition, isActivityLive } from './activity-catalogue.js';
import { languageBankContextForItem } from './language-bank.js';
import { applicationSituations } from './apply-situation.js';
import { DISTRACTOR_SOURCE, UnreviewedContentError, gapDistractorIndex } from './reviewed-content.js';

const STAGE_ORDER = Object.freeze({ new:0, building:1, secure:2, mastered:3 });
export const FOUNDATIONAL_ACTIVITY_TYPES = Object.freeze(new Set([
  'definition_to_word','word_definition_match','drag_word_definition','drag_definition_word',
  'gap_fill_bank','drag_word_sentence','type_missing_word','spell_word','choose_word_sentence','word_family_choice'
]));

function text(value) { return String(value ?? '').trim(); }
function array(value) { return Array.isArray(value) ? value : []; }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function uniqueText(values) {
  const seen = new Set();
  const output = [];
  for (const value of values) {
    const candidate = text(value);
    const key = candidate.toLocaleLowerCase('en');
    if (!candidate || seen.has(key)) continue;
    seen.add(key); output.push(candidate);
  }
  return output;
}
function hashSeed(seed) {
  let hash = 2166136261;
  for (const char of String(seed ?? '')) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
  return hash >>> 0;
}
function stableShuffle(values, seed) {
  const output = [...values];
  let state = hashSeed(seed) || 1;
  for (let index = output.length - 1; index > 0; index -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const swapIndex = state % (index + 1);
    [output[index], output[swapIndex]] = [output[swapIndex], output[index]];
  }
  return output;
}
function senseFor(item, occurrence = {}) {
  return array(item?.senses).find(sense => sense?.senseId === occurrence?.senseId) ?? array(item?.senses)[0] ?? {};
}
function definitionFor(item, occurrence = {}) {
  const sense = senseFor(item, occurrence);
  return text(sense.meaning) || text(item?.coreMeaning) || text(array(sense.acceptedParaphrases)[0]);
}
function grammarFormsFor(item, occurrence = {}) {
  return object(senseFor(item, occurrence)?.grammarForms);
}
function formEntries(item, occurrence = {}) {
  const forms = grammarFormsFor(item, occurrence);
  return ['thirdPerson','past','pastParticiple','ing','base']
    .map(key => [key,text(forms[key])])
    .filter(([,value]) => value)
    .sort((a,b) => b[1].length - a[1].length);
}
function wholeWordIndex(source, candidate) {
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const match = new RegExp(`(^|[^A-Za-z])(${escaped})(?=$|[^A-Za-z])`,'i').exec(source);
  if (!match) return -1;
  return match.index + match[1].length;
}
function surfaceFormInContext(context, item, occurrence = {}) {
  const source = text(context?.text);
  if (!source) return null;

  const rewrite = text(context?.targetRewrite);
  const accepted = array(context?.acceptedAnswers).map(text).filter(Boolean);
  const lemma = text(item?.term);
  const forms = formEntries(item,occurrence);

  if (context?.type === 'gap_fill' && rewrite && wholeWordIndex(source,rewrite) >= 0) {
    const answer = accepted[0] || rewrite;
    const matched = forms.find(([,value]) => value.toLocaleLowerCase('en') === answer.toLocaleLowerCase('en'));
    return { surface:rewrite, answer, formKey:matched?.[0] ?? (answer.toLocaleLowerCase('en') === lemma.toLocaleLowerCase('en') ? 'base' : null) };
  }

  if (context?.type === 'meaning_context') {
    for (const [formKey,value] of forms) {
      if (wholeWordIndex(source,value) >= 0) return { surface:value, answer:value, formKey };
    }
    if (lemma && wholeWordIndex(source,lemma) >= 0) return { surface:lemma, answer:lemma, formKey:'base' };
  }

  if (rewrite && wholeWordIndex(source,rewrite) >= 0 && accepted.length) {
    const answer = accepted[0];
    const matched = forms.find(([,value]) => value.toLocaleLowerCase('en') === answer.toLocaleLowerCase('en'));
    return { surface:rewrite, answer, formKey:matched?.[0] ?? (answer.toLocaleLowerCase('en') === lemma.toLocaleLowerCase('en') ? 'base' : null) };
  }
  return null;
}
function stageOf(mastery = {}) {
  const status = text(mastery?.status).toLocaleLowerCase('en');
  return STAGE_ORDER[status] == null ? 'new' : status;
}
function assertReady(definition, mastery, readinessStage = null) {
  const actual = stageOf(mastery);
  const stage = readinessStage && STAGE_ORDER[readinessStage] != null ? readinessStage : actual;
  if (STAGE_ORDER[stage] < STAGE_ORDER[definition.minimumStage]) throw new Error(`Learner is not ready for ${definition.label}; use a supported ${actual} activity first.`);
}
function baseActivity({ definition, occurrence, contentId, contentSource, prompt, markingReference, extra = {} }) {
  return {
    activityId:`${occurrence?.occurrenceId ?? 'unit'}:${contentId}:${definition.id}`,
    type:definition.id,
    responseMode:definition.responseMode,
    skillFamily:definition.skillFamily,
    family:definition.family,
    strands:[...definition.strands],
    evidenceStrength:definition.evidenceStrength,
    productive:definition.productive,
    vocabularyId:occurrence?.vocabularyId ?? null,
    occurrenceId:occurrence?.occurrenceId ?? null,
    contentId,
    contentSource,
    prompt,
    markingReference,
    ...extra
  };
}
function samePosCandidates(args) {
  const targetPos = text(args.item?.partOfSpeech).toLocaleLowerCase('en');
  return array(args.unitItems).filter(candidate => candidate?.vocabularyId !== args.item?.vocabularyId && text(candidate?.partOfSpeech).toLocaleLowerCase('en') === targetPos);
}
function authoredDistractors(args) {
  return uniqueText(array(senseFor(args.item,args.occurrence)?.misleadingDistractors));
}
function plausibleTermDistractors(args, count = 3) {
  const authored = authoredDistractors(args);
  const fallback = samePosCandidates(args).map(candidate => text(candidate.term)).filter(Boolean);
  const pool = uniqueText([...authored, ...fallback]);
  if (pool.length < count) throw new Error(`Activity requires ${count} plausible same-part-of-speech alternatives.`);
  if (authored.length >= count) return stableShuffle(authored, `${args.seed}:authored-term-distractors`).slice(0,count);
  return stableShuffle(pool, `${args.seed}:term-distractors`).slice(0,count);
}
// Definition → Word must present WORDS, not the meaning-description prose stored in
// misleadingDistractors. The curated gapDistractors contain lexical alternatives
// (e.g. guaranteed / doubted / denied / regretted). Reuse those first; if a
// multiword headword has too few similarly shaped alternatives, use same-POS
// unit headwords. Never serve a one-word answer among three long definitions.
// This compound has no three-word lexical alternatives in its published unit
// bank. Keep it playable with explicitly authored, non-synonymous photography
// terms rather than inventing random definitions or serving an obvious MCQ.
const SUPPLEMENTAL_MEANING_RECOGNISE_WORDS = Object.freeze({
  'angle of view':Object.freeze(['depth of field','point of focus','distance from subject'])
});
export function definitionWordDistractors(args, count = 3) {
  const target=text(args.item?.term);
  const sense=senseFor(args.item,args.occurrence);
  const wordCount=value=>text(value).split(/\s+/).filter(Boolean).length;
  const size=wordCount(target);
  const forbidden=new Set(uniqueText([
    target, ...array(sense.acceptedParaphrases),
    ...array(sense.contextDependentParaphrases)
  ]).map(value=>value.toLocaleLowerCase('en')));
  const valid=value=>{
    const candidate=text(value);
    return candidate && !forbidden.has(candidate.toLocaleLowerCase('en'))
      && wordCount(candidate)===size
      && !/[.!?]$/.test(candidate);
  };
  // Prefer a coherent authored distractor group rather than three unrelated
  // distractors selected from different situations.
  const groups=array(sense.gapDistractors).map(row=>
    uniqueText(array(row?.wrong)).filter(valid)
  );
  const complete=groups.filter(group=>group.length>=count);
  const curated=complete.length
    ? stableShuffle(complete,`${args.seed}:definition-word-group`)[0]
    : stableShuffle(uniqueText(groups.flat()).filter(valid),`${args.seed}:definition-word-curated`);
  const samePos=stableShuffle(uniqueText(samePosCandidates(args).map(row=>text(row.term))).filter(valid),
    `${args.seed}:definition-word-same-pos`);
  // Only if the gap bank and unit terms are insufficient, consider authored
  // misleading choices that are ALREADY short lexical labels of the same shape.
  // Long definition prose is categorically excluded by the word-count check.
  const authoredLabels=stableShuffle(authoredDistractors(args).filter(valid),
    `${args.seed}:definition-word-authored-labels`);
  const supplement=array(SUPPLEMENTAL_MEANING_RECOGNISE_WORDS[target.toLocaleLowerCase('en')]).filter(valid);
  const choices=uniqueText([...curated,...samePos,...authoredLabels,...supplement]).filter(valid);
  if(choices.length<count)throw new Error('Definition → Word needs three comparable vocabulary-word alternatives.');
  const selected=choices.slice(0,count);
  // Do not leave a participle or -ing adjective as the only matching form.
  // Example: processed vs fresh/raw/natural is an answer-shape giveaway;
  // saturated (another unit adjective) is a better contrasting option.
  const formEnding=/(ed|ing)$/i.exec(target)?.[1]?.toLowerCase();
  if(formEnding && selected.every(value=>!value.toLowerCase().endsWith(formEnding))){
    const sameForm=stableShuffle(samePosCandidates(args).map(row=>text(row.term)).filter(value=>
      valid(value)&&value.toLowerCase().endsWith(formEnding)),`${args.seed}:definition-word-form`);
    const replacement=sameForm.find(value=>!selected.some(chosen=>chosen.toLowerCase()===value.toLowerCase()));
    if(replacement)selected[count-1]=replacement;
  }
  if (size === 1) {
    const targetForm = formClass(target.toLowerCase());
    const firstDistractorForm = formClass(selected[0].toLowerCase());
    if (targetForm !== firstDistractorForm && selected.every(value => formClass(value.toLowerCase()) === firstDistractorForm)) {
      const replacement = choices.slice(count).find(value => formClass(value.toLowerCase()) === targetForm);
      if (replacement) selected[count - 1] = replacement;
    }
  }
  return {options:selected,source:selected.every(value=>curated.includes(value))
    ? DISTRACTOR_SOURCE.GENERATED_SEMANTIC:DISTRACTOR_SOURCE.GENERATED_SAFE};
}

function semanticSurfaceDistractors(args, formKey) {
  const authored = new Set(authoredDistractors(args).map(value => value.toLocaleLowerCase('en')));
  return samePosCandidates(args)
    .filter(candidate => authored.has(text(candidate.term).toLocaleLowerCase('en')))
    .map(candidate => text(grammarFormsFor(candidate)[formKey]))
    .filter(Boolean);
}
function targetFormNearMisses(args, accepted, formKey) {
  if (!formKey || formKey === 'base') return [];
  return formEntries(args.item,args.occurrence)
    .filter(([key,value]) => key !== formKey && value.toLocaleLowerCase('en') !== text(accepted).toLocaleLowerCase('en'))
    .map(([,value]) => value);
}
export function surfaceDistractors(args, formKey, count = 3) {
  if (!formKey || formKey === 'base') return plausibleTermDistractors(args,count);
  const accepted = text(grammarFormsFor(args.item,args.occurrence)[formKey]) || text(args.item?.term);
  const semantic = stableShuffle(uniqueText(semanticSurfaceDistractors(args,formKey)), `${args.seed}:${formKey}:semantic`);
  const sameFormFallback = stableShuffle(uniqueText(samePosCandidates(args)
    .map(candidate => text(grammarFormsFor(candidate)[formKey]))
    .filter(Boolean)), `${args.seed}:${formKey}:fallback`);
  const nearMisses = stableShuffle(uniqueText(targetFormNearMisses(args,accepted,formKey)), `${args.seed}:${formKey}:near-misses`);
  const preferred = uniqueText([...semantic, ...sameFormFallback, ...nearMisses]);
  if (preferred.length < count) throw new Error(`Activity requires ${count} plausible ${formKey} alternatives.`);
  return preferred.slice(0,count);
}
// Wrong options for a blanked curated sentence, with their provenance. The teacher-reviewed row for that sentence (none of its
// options can also fit the blank) is used when it is well formed; otherwise same-form words from the unit are generated, which are
// NOT reviewed and could in principle also fit. With `requireReviewed` the generated route is refused, and so is a word with any
// malformed reviewed row, so the question never rests on options nobody checked.
export function reviewedGapIndex(args) {
  const candidates = grammaticalBlankCandidates({ item:args.item, occurrence:args.occurrence, contexts:args.contexts });
  return gapDistractorIndex({ item:args.item, occurrence:args.occurrence, contexts:args.contexts, candidates });
}
export function blankDistractorsDetailed(args, picked, count = 3) {
  const index = reviewedGapIndex(args);
  const contextId = String(picked?.context?.contextId ?? '');
  const row = index.byContextId.get(contextId);
  if (args.requireReviewed) {
    if (index.problems.length) throw new UnreviewedContentError('gap-fill', index.problems.map(row => `${row.contextId ?? 'row'}: ${row.problem}`).join(' | '));
    if (!row) throw new UnreviewedContentError('gap-fill', `no reviewed options for ${contextId}`);
  }
  if (row) {
    const options = row.length === count ? [...row] : stableShuffle(row, `${args.seed}:gap-reviewed`).slice(0,count);
    return { options, source:DISTRACTOR_SOURCE.REVIEWED };
  }
  return { options:surfaceDistractors(args,picked?.formKey,count), source:DISTRACTOR_SOURCE.GENERATED_SEMANTIC };
}
export function blankDistractors(args, picked, count = 3) {
  return blankDistractorsDetailed(args,picked,count).options;
}
function definitionPairs(args, count = 4) {
  const targetDefinition = definitionFor(args.item, args.occurrence);
  if (!text(args.item?.term) || !targetDefinition) throw new Error('Matching requires a target word and curated definition.');
  const candidates = samePosCandidates(args)
    .map(candidate => ({ vocabularyId:candidate.vocabularyId, term:text(candidate.term), definition:definitionFor(candidate, {}) }))
    .filter(pair => pair.term && pair.definition);
  if (candidates.length < count - 1) throw new Error(`Matching requires at least ${count - 1} plausible unit alternatives.`);
  const others = stableShuffle(candidates, `${args.seed}:pairs`).slice(0,count - 1);
  return shuffleAnswerOptions([{ vocabularyId:args.item.vocabularyId, term:text(args.item.term), definition:targetDefinition }, ...others], `${args.seed}:pair-order`, args.optionNonce);
}
function itemContentId(args) {
  return `item:${args.item.vocabularyId}:${args.occurrence?.senseId ?? senseFor(args.item,args.occurrence)?.senseId ?? 'sense'}`;
}
function definitionToWord(args, definition) {
  const targetDefinition = definitionFor(args.item, args.occurrence);
  if (!targetDefinition || !text(args.item.term)) throw new Error('Definition → Word requires a curated definition and term.');
  const orderOptions = args.matchingPresentation ? (values, seed, nonce) => stableShuffle(values, `${seed}:${nonce ?? ''}`) : shuffleAnswerOptions;
  const wrong=definitionWordDistractors(args,3);
  const options = orderOptions([text(args.item.term), ...wrong.options], `${args.seed}:definition-word-options`, args.optionNonce);
  return baseActivity({ definition, occurrence:args.occurrence, contentId:itemContentId(args), contentSource:'item', prompt:`Which word means “${targetDefinition}”?`, markingReference:{ acceptedAnswers:[text(args.item.term)] }, extra:{ options, primaryEvidenceTargetId:args.item.vocabularyId, distractorSource:wrong.source } });
}
// Meaning → Match: the curated pairs for one tap-to-match set (words left, shuffled definitions right). The persisted
// answer stays the single answer for the primary target, so one set is one activity.
function matchingActivity(args, definition) {
  const pairs = definitionPairs(args,4);
  const target = pairs.find(pair => pair.vocabularyId === args.item.vocabularyId);
  return baseActivity({ definition, occurrence:args.occurrence, contentId:itemContentId(args), contentSource:'item', prompt:'Match each word with its definition.', markingReference:{ acceptedAnswers:[target.definition] }, extra:{ pairs, primaryEvidenceTargetId:args.item.vocabularyId, matchCue:target.term, matchOptions:pairs.map(pair => pair.definition), matchPresentation:'meaning_word_to_definition' } });
}
// Meaning → Apply (drag_word_definition, drag_definition_word). A short curated situation is shown and the student applies
// the meaning to it. These are single-decision recognition tasks, like Which Situation Fits?: one question, one answer,
// the same single-answer attempt as before. Neither shows a word ↔ definition pairing, a drop zone or a dropdown.
function situationApplication(args, definition) {
  const target = definitionPairs(args,4).find(pair => pair.vocabularyId === args.item.vocabularyId);
  const situations = applicationSituations(args.contexts, args.item, args.occurrence);
  if (!situations.length) throw new Error('Meaning Apply requires a curated situation that does not show the target word.');
  const used = new Set(array(args.usedContentIds));
  const fresh = situations.filter(context => !used.has(context.contextId));
  const pool = fresh.length ? fresh : situations;
  const preferred = pool.filter(context => context.type === pool[0].type);
  const situation = text(stableShuffle(preferred, `${args.seed}:application-situation`)[0].text);
  const toWord = definition.id === 'drag_definition_word';
  const answer = toWord ? target.term : target.definition;
  const wrong = toWord
    ? plausibleTermDistractors(args,3)
    : definitionPairs(args,4).filter(pair => pair.vocabularyId !== args.item.vocabularyId).map(pair => pair.definition).slice(0,3);
  if (wrong.length < 3) throw new Error('Meaning Apply requires three plausible alternatives.');
  const orderOptions = args.matchingPresentation ? (values, seed, nonce) => stableShuffle(values, `${seed}:${nonce ?? ''}`) : shuffleAnswerOptions;
  const options = orderOptions([answer, ...wrong], `${args.seed}:application-options`, args.optionNonce);
  const prompt = `${toWord ? 'Which word best fits this situation?' : 'Which meaning does this situation show?'}\n${situation}`;
  return baseActivity({ definition, occurrence:args.occurrence, contentId:itemContentId(args), contentSource:'item', prompt, markingReference:{ acceptedAnswers:[answer] }, extra:{ options, primaryEvidenceTargetId:args.item.vocabularyId, distractorSource:DISTRACTOR_SOURCE.GENERATED_SAFE } });
}
function replaceFirstIgnoreCase(source, needle, replacement) {
  const index = wholeWordIndex(source,needle);
  if (index < 0) return null;
  return `${source.slice(0,index)}${replacement}${source.slice(index + needle.length)}`;
}
// A blank may only be cut from a curated gap-fill sentence (written WITH the target word; its accepted answer is exactly the
// word form the sentence uses: "recommends", "denied"…, and the server marks it against that same stored answer).
// Paraphrase and production sentences are never blanked: they contain a synonym, so blanking them and answering with the
// base word produces ungrammatical questions ("The trainer ____ stretching" → "recommend").
export function grammaticalBlankCandidates({ item, occurrence = {}, contexts = [] } = {}) {
  return array(contexts).flatMap(context => {
    if (context?.type !== 'gap_fill') return [];
    const target = surfaceFormInContext(context,item,occurrence);
    if (!target?.surface || !target?.answer) return [];
    if (target.surface.toLocaleLowerCase('en') !== target.answer.toLocaleLowerCase('en')) return [];
    const sourceText = replaceFirstIgnoreCase(text(context.text),target.surface,'____');
    // A blank at the start of a sentence would force a capital letter on the answer and give it away among lower-case options.
    return sourceText?.includes('____') && !sourceText.startsWith('____') ? [{ context, sourceText, ...target }] : [];
  });
}
function blankableContext(args, needsReviewedOptions = false) {
  let candidates = grammaticalBlankCandidates({ item:args.item, occurrence:args.occurrence, contexts:args.contexts })
    .filter(candidate => candidate.formKey || candidate.surface.toLocaleLowerCase('en') === text(args.item?.term).toLocaleLowerCase('en'));
  if (!candidates.length) throw new Error('No curated context can form an accurate target-word blank for this activity.');
  if (needsReviewedOptions) {
    const index = reviewedGapIndex(args);
    if (index.problems.length) throw new UnreviewedContentError('gap-fill', index.problems.map(row => `${row.contextId ?? 'row'}: ${row.problem}`).join(' | '));
    candidates = candidates.filter(candidate => index.byContextId.has(String(candidate.context.contextId)));
    if (!candidates.length) throw new UnreviewedContentError('gap-fill', 'no blankable sentence has reviewed options');
  }
  const unused = candidates.filter(candidate => !array(args.usedContentIds).includes(candidate.context.contextId));
  return stableShuffle(unused.length ? unused : candidates, `${args.seed}:blank-context`)[0];
}
function bankRetrievalActivity(args, definition) {
  const record = languageBankContextForItem(args.item,args.usedContentIds,args.seed,args.unitActivities ?? []);
  if (!record) return null;
  const accepted = text(record.answer);
  const wrong = array(record.distractors).map(row => text(row?.text)).filter(Boolean);
  if (!accepted || wrong.length !== 3 || !text(record.text).includes('____')) throw new Error('Language-bank retrieval context is incomplete.');
  const contentId = `language-bank:${record.id}`;
  let prompt = 'Complete the sentence with the target word.';
  const extra = {
    sourceText:text(record.text),
    languageBankContextId:record.id,
    primaryEvidenceTargetId:args.item.vocabularyId,
    answerForm:'reviewed_surface'
  };
  if (definition.id === 'gap_fill_bank') {
    prompt = 'Choose the word that completes the sentence.';
    extra.options = shuffleAnswerOptions([accepted,...wrong], `${args.seed}:${record.id}:gap-bank`, args.optionNonce);
    extra.wordBank = [...extra.options];
    extra.distractorSource = DISTRACTOR_SOURCE.REVIEWED;
  } else if (definition.id === 'drag_word_sentence') {
    prompt = 'Drag the correct word into the gap.';
    extra.draggables = shuffleAnswerOptions([accepted,...wrong], `${args.seed}:${record.id}:drag-gap`, args.optionNonce);
    extra.wordBank = [...extra.draggables];
    extra.distractorSource = DISTRACTOR_SOURCE.REVIEWED;
  } else if (definition.id === 'choose_word_sentence') {
    prompt = 'Which word best completes this sentence?';
    extra.options = shuffleAnswerOptions([accepted,...wrong], `${args.seed}:${record.id}:sentence-choice`, args.optionNonce);
    extra.distractorSource = DISTRACTOR_SOURCE.REVIEWED;
  } else if (definition.id === 'type_missing_word') {
    prompt = 'Type the word or phrase that completes this sentence.';
  }
  return baseActivity({ definition, occurrence:args.occurrence, contentId, contentSource:'language_bank', prompt, markingReference:{ acceptedAnswers:[accepted] }, extra });
}
function retrievalActivity(args, definition) {
  const bankActivity = bankRetrievalActivity(args,definition);
  if (bankActivity && !array(args.usedContentIds).includes(bankActivity.contentId)) return bankActivity;
  let selected;
  const needsOptions = definition.id !== 'type_missing_word';
  try { selected = blankableContext(args, args.requireReviewed === true && needsOptions); }
  catch (error) { if (bankActivity) return bankActivity; throw error; }
  if (bankActivity && array(args.usedContentIds).includes(selected.context.contextId)) return bankActivity;
  const { context, sourceText, answer, formKey } = selected;
  let optionSource = null;
  const wrongOptions = () => { const picked = blankDistractorsDetailed(args,selected,3); optionSource = picked.source; return picked.options; };
  const accepted = answer;
  let prompt = 'Complete the sentence with the target word.';
  const extra = { sourceText, contextId:context.contextId, primaryEvidenceTargetId:args.item.vocabularyId, answerForm:formKey ?? 'exact' };
  if (definition.id === 'gap_fill_bank') {
    prompt = 'Choose the word that completes the sentence.';
    extra.options = shuffleAnswerOptions([accepted, ...wrongOptions()], `${args.seed}:gap-bank`, args.optionNonce);
    extra.wordBank = [...extra.options];
    extra.distractorSource = optionSource;
  } else if (definition.id === 'drag_word_sentence') {
    prompt = 'Drag the correct word into the gap.';
    extra.draggables = shuffleAnswerOptions([accepted, ...wrongOptions()], `${args.seed}:drag-gap`, args.optionNonce);
    extra.wordBank = [...extra.draggables];
    extra.distractorSource = optionSource;
  } else if (definition.id === 'choose_word_sentence') {
    prompt = 'Which word best completes this sentence?';
    extra.options = shuffleAnswerOptions([accepted, ...wrongOptions()], `${args.seed}:sentence-choice`, args.optionNonce);
    extra.distractorSource = optionSource;
  } else if (definition.id === 'type_missing_word') {
    prompt = 'Type the word that completes this sentence.';
  }
  return baseActivity({ definition, occurrence:args.occurrence, contentId:context.contextId, contentSource:'context', prompt, markingReference:{ acceptedAnswers:[accepted] }, extra });
}
function spellingActivity(args, definition) {
  const term = text(args.item.term);
  const targetDefinition = definitionFor(args.item,args.occurrence);
  if (!term || !targetDefinition) throw new Error('Spelling activity requires a target word and curated definition.');
  const visible = Array.from(term).map((char,index) => /[A-Za-z]/.test(char) ? (index === 0 ? char : '_') : char).join(' ');
  return baseActivity({ definition, occurrence:args.occurrence, contentId:itemContentId(args), contentSource:'item', prompt:`Type the word that means “${targetDefinition}”.`, markingReference:{ acceptedAnswers:[term] }, extra:{ spellingPattern:visible, primaryEvidenceTargetId:args.item.vocabularyId } });
}
function wordFamilyChoice(args, definition) {
  const records = array(args.unitActivities).filter(activity => activity?.contentType === 'writing_set' && activity?.activityData?.taskType === 'word_family' && array(activity.activityData?.linkedVocabularyIds).includes(args.item.vocabularyId));
  if (!records.length) throw new Error('No curated word-family content is available for this target.');
  // Which authored record is a seeded choice among the unused ones (the factory has already removed records this student has met),
  // so a new mission can show a different one. Every record is for this word, so the evidence target does not change.
  const record = stableShuffle(records, `${args.seed}:word-family-record`)[0];
  const data = object(record.activityData);
  const acceptedAnswers = uniqueText(array(data.acceptedAnswers));
  if (!acceptedAnswers.length) throw new Error('No curated word-family answers are available for this target.');
  const acceptedKeys = new Set(acceptedAnswers.map(value => value.toLocaleLowerCase('en')));
  // The skill is choosing the right FORM of this word, so the alternatives are this word's own other forms
  // ("prefer / preference / preferably"), never forms of unrelated words that can be rejected by part of speech alone.
  const ownForms = uniqueText([text(args.item?.term), ...array(args.item.wordFamily)]).filter(value => !acceptedKeys.has(value.toLocaleLowerCase('en')));
  const crossForms = uniqueText(array(args.unitItems).flatMap(candidate => array(candidate?.wordFamily))).filter(value => !acceptedKeys.has(value.toLocaleLowerCase('en')));
  const pool = ownForms.length >= 2 ? ownForms : uniqueText([...ownForms, ...crossForms]);
  if (pool.length < 2) throw new Error('Word Family Choice requires at least two plausible word-family alternatives.');
  const wrong = stableShuffle(pool, `${args.seed}:family-alternatives`).slice(0,3);
  const options = shuffleAnswerOptions([acceptedAnswers[0], ...wrong], `${args.seed}:family-options`, args.optionNonce);
  return baseActivity({ definition, occurrence:args.occurrence, contentId:record.activityContentId, contentSource:'unit_activity', prompt:text(data.prompt) || 'Choose the correct word-family form.', markingReference:{ acceptedAnswers }, extra:{ options, sourceText:text(data.sourceText) || null, activityContentId:record.activityContentId, taskType:'word_family', primaryEvidenceTargetId:data.primaryEvidenceTargetId ?? args.item.vocabularyId } });
}

const BUILDERS = Object.freeze({ definition_to_word:definitionToWord, word_definition_match:matchingActivity, drag_word_definition:situationApplication, drag_definition_word:situationApplication, gap_fill_bank:retrievalActivity, drag_word_sentence:retrievalActivity, type_missing_word:retrievalActivity, spell_word:spellingActivity, choose_word_sentence:retrievalActivity, word_family_choice:wordFamilyChoice });

export function buildFoundationalActivity({ activityType, occurrence, item, contexts = [], unitActivities = [], unitItems = [], unitContexts = [], unitOccurrences = [], mastery = {}, readinessStage = null, usedContentIds = [], seed = '', optionNonce = '', matchingPresentation = false, requireReviewed = false } = {}) {
  if (!FOUNDATIONAL_ACTIVITY_TYPES.has(activityType)) throw new Error('Not a foundational vocabulary activity type.');
  if (!occurrence || !item) throw new Error('Vocabulary occurrence and item are required.');
  const definition = activityDefinition(activityType);
  if (!definition || !isActivityLive(definition.id)) throw new Error('Foundational vocabulary activity is unavailable.');
  assertReady(definition, mastery, readinessStage);
  const builder = BUILDERS[definition.id];
  if (!builder) throw new Error(`No foundational builder exists for ${definition.id}.`);
  return builder({ activityType, occurrence, item, contexts, unitActivities, unitItems, unitContexts, unitOccurrences, mastery, usedContentIds, seed, optionNonce, matchingPresentation, requireReviewed }, definition);
}
