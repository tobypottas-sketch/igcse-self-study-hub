// Hub learning connections, not official Cambridge grades or certification.
export const EXAM_CONNECTIONS = Object.freeze({
  meaning: { skill:'Reading and listening comprehension', purpose:'Recognise word meanings so you can understand information in texts and recordings.' },
  context: { skill:'Reading for meaning', purpose:'Use surrounding information to work out what words mean in a text.' },
  word_families: { skill:'Writing accuracy and range', purpose:'Choose the correct word form to express ideas accurately in your writing.' },
  paraphrasing: { skill:'Reading comprehension and writing range', purpose:'Recognise equivalent meanings and express ideas differently without changing the message.' },
  precision_use: { skill:'Writing vocabulary and register', purpose:'Choose precise, natural vocabulary that suits your purpose and audience.' },
  spelling_recall: { skill:'Independent vocabulary use', purpose:'Retrieve vocabulary independently and spell words accurately when writing.' }
});
const objectives = {
  recognise:'I can recognise the target language.',
  match:'I can connect language with its meaning or use.',
  apply:'I can practise choosing language in context.',
  recall:'I can practise retrieving language from memory.',
  mastery:'I can practise using language consistently.'
};
export function examConnection(pathwayId,stageId) {
  if (!Object.hasOwn(EXAM_CONNECTIONS,pathwayId)) return null;
  return {...EXAM_CONNECTIONS[pathwayId],objective:Object.hasOwn(objectives,stageId)?objectives[stageId]:null};
}
