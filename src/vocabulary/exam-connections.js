// Original Hub teaching guidance, aligned to Cambridge 0511 (2027–2029), pp. 10, 18–21.
// Vocabulary activities support exam skills; they are not official exam questions or evidence of an exam grade.
export const EXAM_CONNECTIONS = Object.freeze({
 meaning: {skill:'Reading & listening',reference:'R1, R3, L1',headline:'Recognise equivalent meaning',purpose:'Match meaning rather than identical wording.',transfer:'Paper 1, Ex. 1–4 · Paper 2: recognise reworded details.'},
 context: {skill:'Reading comprehension',reference:'R1, R4',headline:'Interpret vocabulary in context',purpose:'Check the surrounding words before choosing an answer.',transfer:'Paper 1, Ex. 4: use context to interpret meaning.'},
 word_families: {skill:'Writing accuracy',reference:'W3',headline:'Select accurate word forms',purpose:'Check the grammatical role of the missing word.',transfer:'Paper 1, Ex. 5–6: use accurate, varied word forms.'},
 paraphrasing: {skill:'Reading, listening & writing',reference:'R1, R3, L1, W3',headline:'Preserve meaning when rewording',purpose:'Change the wording, not the original message.',transfer:'Paper 1, Ex. 2 and 4: match reworded details; Ex. 5–6: vary expression.'},
 precision_use: {skill:'Writing vocabulary & register',reference:'W3, W4',headline:'Choose precise vocabulary',purpose:'Check exact meaning and natural word combinations.',transfer:'Paper 1, Ex. 5–6: choose language for purpose and audience.'},
 spelling_recall: {skill:'Writing accuracy',reference:'W3',headline:'Retrieve and spell words accurately',purpose:'Recall the word, then check its spelling.',transfer:'Paper 1, Ex. 5–6: reduce spelling errors in written responses.'}
});
export const EXAM_OBJECTIVES=Object.freeze({
 meaning:Object.freeze({
 recognise:'I can recognise words from their meanings.',
 match:'I can match vocabulary to equivalent definitions.',
 apply:'I can select the meaning that fits the context.',
 recall:'I can retrieve a word from its definition.',
 mastery:'I can retrieve the correct word using contextual meaning.'
 }),
 context:Object.freeze({
 recognise:'I can identify a word that fits a sentence.',
 match:'I can match words to suitable sentence contexts.',
 apply:'I can use sentence clues to select missing words.',
 recall:'I can retrieve a missing word without options.',
 mastery:'I can supply vocabulary that fits a passage.'
 }),
 word_families:Object.freeze({
 recognise:'I can recognise words from the same word family.',
 match:'I can match related word forms.',
 apply:'I can select the word form required by a sentence.',
 recall:'I can produce the required related word form.',
 mastery:'I can produce different word forms accurately in context.'
 }),
 paraphrasing:Object.freeze({
 recognise:'I can identify expressions with equivalent meanings.',
 match:'I can match original phrases to equivalent expressions.',
 apply:'I can build a paraphrase that preserves meaning.',
 recall:'I can complete a paraphrase using recalled vocabulary.',
 mastery:'I can rewrite a phrase or idea without changing its meaning.'
 }),
 precision_use:Object.freeze({
 recognise:'I can recognise the most precise word for a context.',
 match:'I can match precise vocabulary to suitable meanings or uses.',
 apply:'I can replace general vocabulary with a more precise word.',
 recall:'I can retrieve a precise word using a clue.',
 mastery:'I can supply precise vocabulary to improve a passage.'
 }),
 spelling_recall:Object.freeze({
 recognise:'I can recognise the correct spelling of a word.',
 match:'I can identify spelling errors.',
 apply:'I can reconstruct a word using its correct letters.',
 recall:'I can spell a target word independently.',
 mastery:'I can spell the required word accurately in context.'
 })
});
export function examConnection(pathwayId,stageId) {
 if (!Object.hasOwn(EXAM_CONNECTIONS,pathwayId)) return null;
 const objectives=EXAM_OBJECTIVES[pathwayId];
 return {...EXAM_CONNECTIONS[pathwayId],objective:Object.hasOwn(objectives,stageId)?objectives[stageId]:null};
}
