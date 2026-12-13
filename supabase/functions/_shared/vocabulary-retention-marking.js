// Candidate server-side typed recall adapter. No live endpoint or database access.
import {normalizeVocabularyAnswer} from './vocabulary-engine.js';
const clean=x=>typeof x==='string'?x.trim():'';
async function digest(values){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(values)));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
// Only trusted, currently published catalogue rows may be passed here.
export async function buildRetentionRecall({occurrence,item}){
 if(!occurrence||occurrence.active!==true||occurrence.status!=='live'||
 !clean(occurrence.occurrence_id)||!clean(occurrence.sense_id)||!clean(item?.vocabulary_id)||
 item.vocabulary_id!==occurrence.vocabulary_id)return null;
 const senses=Array.isArray(item.senses)?item.senses.filter(s=>s?.senseId===occurrence.sense_id):[];
 if(senses.length!==1)return null;
 const prompt=clean(senses[0].meaning),answer=clean(item.term);
 if(!normalizeVocabularyAnswer(prompt)||!normalizeVocabularyAnswer(answer)||
 normalizeVocabularyAnswer(prompt).includes(normalizeVocabularyAnswer(answer)))return null;
 const contentId=await digest(['retention-definition-v1',occurrence.occurrence_id,occurrence.sense_id,prompt,answer]);
 return {privateMaterial:{occurrenceId:occurrence.occurrence_id,contentId,contentVersion:1,answer},
 publicPrompt:{prompt,questionType:'type_word_from_definition'}};
}
// The caller must load the immutable assignment, verify its owner and lock its
// first-response state. The pilot offers no hint/reveal before settlement.
// Typed lexical retrieval is classified as productive for RETENTION only;
// it is not legacy productive mastery or evidence of spontaneous writing.
export async function markRetentionRecall({assignment,material,rawAnswer,attemptContext}){
 if(!assignment||!material||assignment.occurrenceId!==material.occurrenceId||
 assignment.contentId!==material.contentId||assignment.contentVersion!==material.contentVersion||
 material.contentVersion!==1||!clean(material.answer))throw new Error('REVIEW_CONTENT_CHANGED');
 if(typeof rawAnswer!=='string'||!normalizeVocabularyAnswer(rawAnswer)||rawAnswer.length>500)
 throw new Error('REVIEW_ANSWER_INVALID');
 if(attemptContext?.firstAttempt!==true||attemptContext?.supportLevel!=='none'||
 attemptContext?.retryUsed!==false||attemptContext?.recovery!==false)
 throw new Error('REVIEW_FIRST_RESPONSE_REQUIRED');
 return {active:true,occurrenceId:material.occurrenceId,contentId:material.contentId,
 contentVersion:material.contentVersion,correct:normalizeVocabularyAnswer(rawAnswer)===normalizeVocabularyAnswer(material.answer),
 firstAttempt:true,supportLevel:'none',retryUsed:false,recovery:false,productive:true,
 responseFingerprint:await digest([assignment.reviewId,rawAnswer])};
}
