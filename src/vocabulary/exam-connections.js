// Hub learning connections, not official Cambridge grades or certification.
export const EXAM_CONNECTIONS = Object.freeze({
  meaning: { skill:'Reading & listening', headline:'Unlock the meaning', purpose:'Spot familiar meanings even when a reading text or listening recording uses unfamiliar wording.', transfer:'Find the information, not just the same word.' },
  context: { skill:'Reading comprehension', headline:'Read between the words', purpose:'Use the clues around an unfamiliar word to work out what the text is telling you.', transfer:'Use context to locate and understand evidence.' },
  word_families: { skill:'Writing accuracy & range', headline:'One word. More possibilities.', purpose:'Choose the right noun, verb, adjective or adverb for the sentence you want to write.', transfer:'Build accurate, varied sentences in Paper 1.' },
  paraphrasing: { skill:'Reading & writing', headline:'Same idea. New words.', purpose:'Spot the same meaning in different wording — and express an idea in your own words without changing it.', transfer:'Connect reading questions to evidence; vary your writing.' },
  precision_use: { skill:'Writing vocabulary & register', headline:'Make every word count', purpose:'Choose the word that fits your meaning, your audience and your purpose.', transfer:'Make your emails, articles and other exam responses more precise.' },
  spelling_recall: { skill:'Independent vocabulary use', headline:'From memory to the page', purpose:'Retrieve and spell the words you need without relying on a word bank.', transfer:'Use vocabulary independently when writing under exam conditions.' }
});
const objectives = Object.freeze({
  recognise:'I can recognise the target language.',
  match:'I can connect language with its meaning or use.',
  apply:'I can practise choosing language in context.',
  recall:'I can practise retrieving language from memory.',
  mastery:'I can practise using language consistently.'
});
export function examConnection(pathwayId,stageId) {
  if (!Object.hasOwn(EXAM_CONNECTIONS,pathwayId)) return null;
  return {...EXAM_CONNECTIONS[pathwayId],objective:Object.hasOwn(objectives,stageId)?objectives[stageId]:null};
}
