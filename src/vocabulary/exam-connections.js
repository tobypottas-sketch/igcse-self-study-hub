// Hub learning connections, not official Cambridge grades or certification.
export const EXAM_CONNECTIONS = Object.freeze({
  meaning: { skill:'Reading & listening', headline:'Unlock the meaning', purpose:'Recognise meaning in unfamiliar wording.', transfer:'Find evidence in reading and listening.' },
  context: { skill:'Reading comprehension', headline:'Read between the words', purpose:'Work out meaning from surrounding clues.', transfer:'Locate evidence in reading texts.' },
  word_families: { skill:'Writing accuracy & range', headline:'One word. More possibilities.', purpose:'Choose the correct word form.', transfer:'Write accurate, varied sentences.' },
  paraphrasing: { skill:'Reading & writing', headline:'Same idea. New words.', purpose:'Recognise and express ideas in new words.', transfer:'Match evidence and vary your writing.' },
  precision_use: { skill:'Writing vocabulary & register', headline:'Make every word count', purpose:'Choose words that fit meaning and audience.', transfer:'Write precise exam responses.' },
  spelling_recall: { skill:'Independent vocabulary use', headline:'From memory to the page', purpose:'Recall and spell words independently.', transfer:'Write confidently without a word bank.' }
});
const objectives = Object.freeze({
  recognise:'I can recognise the language.',
  match:'I can match meaning and use.',
  apply:'I can choose words in context.',
  recall:'I can recall from memory.',
  mastery:'I can use language accurately.'
});
export function examConnection(pathwayId,stageId) {
  if (!Object.hasOwn(EXAM_CONNECTIONS,pathwayId)) return null;
  return {...EXAM_CONNECTIONS[pathwayId],objective:Object.hasOwn(objectives,stageId)?objectives[stageId]:null};
}
