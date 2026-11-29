// Build only challenges that can be marked by the existing authoritative engine.
// Pure content checks; no student information and NO answers in issued prompts.
import { glossInContextMarking, typeInPassageMarking } from './vocabulary-stage-marking.js';
import { masteryPassageList, glossBlank } from './vocabulary-typed-forms.js';

const text = x => String(x ?? '').trim();
const norm = x => text(x).toLocaleLowerCase('en');
const escapeRegex = x => x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const contains = (haystack, needle) => Boolean(needle) && norm(haystack).includes(norm(needle));

function maskExactlyOnce(sentence, answer) {
  const raw = text(sentence), term = text(answer);
  if (!raw || !term) return null;
  const re = new RegExp('(?<![\\p{L}])' + escapeRegex(term) + '(?![\\p{L}])','giu');
  const hits = [...raw.matchAll(re)];
  if (hits.length !== 1) return null;
  const masked = raw.replace(re,'_____');
  return contains(masked,term) ? null : masked;
}
const unique = list => list.length === new Set(list).size;
async function fingerprint(stage, family, prompt) {
  const data = new TextEncoder().encode([stage,family,prompt].join('|'));
  const hash = await crypto.subtle.digest('SHA-256',data);
  return [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2,'0')).join('');
}

/**
 * Member rows are ordered vocabulary_set_members; occurrences, items and contexts
 * must be obtained server-side from live released content.
 * No arbitrary assignments or accepted answers enter from the browser.
 */
export async function buildAdaptiveMaterial({pathway,members,occurrences,items,contexts}) {
  if (!['meaning','context'].includes(pathway) || members?.length !== 10
      || !unique(members) || !Array.isArray(occurrences)
      || !Array.isArray(items) || !Array.isArray(contexts))
    return {eligible:false,reason:'invalid_membership'};
  const occurrencesById = new Map(occurrences.map(o => [o.occurrence_id,o]));
  const itemsById = new Map(items.map(i => [i.vocabulary_id,i]));
  const contextsById = new Map();
  for (const c of contexts) {
    const previous = contextsById.get(c.occurrence_id) ?? [];
    previous.push(c);
    contextsById.set(c.occurrence_id,previous);
  }
  const assignments = [], prompts = [];
  for (let index=0;index<members.length;index++) {
    const occurrenceId = members[index];
    const occurrence = occurrencesById.get(occurrenceId);
    const item = occurrence && itemsById.get(occurrence.vocabulary_id);
    const sense = Array.isArray(item?.senses)
      ? item.senses.find(s => s?.senseId === occurrence.sense_id) : null;
    if (!item || !sense || !text(item.term) || !text(sense.meaning))
      return {eligible:false,reason:'missing_curated_sense',target:occurrenceId};
    const term = text(item.term);
    const ctx = (contextsById.get(occurrenceId) ?? [])
      .filter(row => row.status === 'live')
      .sort((a,b) => String(a.context_id).localeCompare(String(b.context_id)));
    let recall, mastery;
    if (pathway === 'meaning') {
      const meaning = text(sense.meaning);
      if (contains(meaning,term))
        return {eligible:false,reason:'definition_leaks_answer',target:occurrenceId};
      recall = {stage:'recall',question_family:'type_word_from_definition',
        content_source:'item',context_id:null,activity_content_id:null,prompt:meaning};
      const available = ctx.filter(row => ['meaning_context','paraphrase_context'].includes(row.context_type));
      for (const row of available) {
        const marking = glossInContextMarking({item,sense,contextRow:row});
        const authored = (sense.masteryContexts ?? []).find(c => c.contextId===row.context_id);
        const blank = glossBlank({item,sense,masteryContext:authored});
        const prompt = blank ? `${blank.gloss}\n${blank.sourceText}` : '';
        if (marking?.acceptedAnswers?.length && prompt
            && !marking.acceptedAnswers.some(answer => contains(prompt,answer))) {
          mastery = {stage:'mastery',question_family:'gloss_in_context_type',
            content_source:'context',context_id:row.context_id,activity_content_id:null,prompt};
          break;
        }
      }
    } else {
      const gaps = ctx.filter(row => row.context_type === 'gap_fill');
      const passages = masteryPassageList({term},sense);
      for (const row of gaps) {
        const answers = Array.isArray(row.accepted_answers) ? row.accepted_answers : [];
        const prompt = answers.some(a => norm(a)===norm(term))
          ? maskExactlyOnce(row.prompt_text,term) : null;
        if (prompt) {
          recall = {stage:'recall',question_family:'type_missing_word',content_source:'context',
            context_id:row.context_id,activity_content_id:null,prompt};
          break;
        }
      }
      for (const row of gaps) {
        if (row.context_id===recall?.context_id) continue;
        const passage = passages.find(p => p.contextId===row.context_id);
        const marking = typeInPassageMarking({item,sense,contextRow:row});
        const prompt = text(passage?.sourceText);
        if (marking?.acceptedAnswers?.length === 1 && prompt.includes('____')
            && !contains(prompt,term) && !marking.acceptedAnswers.some(a => contains(prompt,a))) {
          mastery = {stage:'mastery',question_family:'type_in_passage',content_source:'context',
            context_id:row.context_id,activity_content_id:null,prompt};
          break;
        }
      }
    }
    if (!recall || !mastery || recall.prompt===mastery.prompt)
      return {eligible:false,reason:'insufficient_distinct_prompts',target:occurrenceId};
    for (const q of [recall,mastery]) {
      const {prompt,...assignment}=q;
      assignments.push({...assignment,occurrence_id:occurrenceId,position:index+1,
        prompt_fingerprint:await fingerprint(q.stage,q.question_family,prompt)});
      prompts.push({stage:q.stage,occurrenceId,position:index+1,prompt,
        questionFamily:q.question_family});
    }
  }
  if (assignments.length !== 20 || !unique(assignments.map(a => a.prompt_fingerprint)))
    return {eligible:false,reason:'duplicate_prompts'};
  return {eligible:true,assignments,prompts};
}
