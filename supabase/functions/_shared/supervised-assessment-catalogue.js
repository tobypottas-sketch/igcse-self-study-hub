// Resolve only live catalogue material. The resulting draft must still be
// moderated by the teacher before launch; practice prompts are not unseen transfer.
import {generateSupervisedAssessment} from './supervised-assessment-generation.js';
const norm=x=>String(x??'').normalize('NFC').trim().toLowerCase();
const escapeRegex=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function catalogueCandidates(occurrences,contexts,agesByUnit){
 return occurrences.flatMap(o=>{
  const item=o.vocabulary_items;
  const sense=item?.senses?.find(s=>s.senseId===o.sense_id);
  const term=item?.term;
  if(o.active!==true||o.status!=='live'||item?.status!=='live'||typeof term!=='string'||!norm(term)||!sense)return [];
  const meaning=sense.meaning;
  const questions={spelling:{teacherWord:term,accepted:[term]}};
  if(typeof meaning==='string'&&meaning.trim()&&!norm(meaning).includes(norm(term)))questions.meaning={prompt:meaning,accepted:[term],reviewedUnambiguous:true};
  // Use only pre-authored gap contexts with an explicitly accepted canonical
  // target. Teacher preview remains mandatory; do not invent distractors.
  for(const c of contexts){
   if(c.occurrence_id!==o.occurrence_id||c.sense_id!==o.sense_id||c.status!=='live'||c.context_type!=='gap_fill'||!Array.isArray(c.accepted_answers)||!c.accepted_answers.some(a=>norm(a)===norm(term)))continue;
   const prompt=c.prompt_text;
   if(typeof prompt!=='string')continue;
   const pattern=new RegExp('(?<![\\p{L}\\p{N}])'+escapeRegex(term)+'(?![\\p{L}\\p{N}])','giu');
   const hits=[...prompt.matchAll(pattern)];
   const gap=hits.length===1?prompt.replace(pattern,'_____'):hits.length===0&&prompt.includes('_____')?prompt:null;
   if(gap&&!norm(gap).includes(norm(term))){questions.context={prompt:gap,accepted:[term],reviewedUnambiguous:true};break;}
  }
  return [{occurrenceKey:o.occurrence_id,catalogueVersion:[o.updated_at,item.updated_at].join('/'),active:true,moderated:true,age:agesByUnit[o.unit_number],questions}];
 });
}
export async function resolveAssessmentDraft({adminClient,selection,counts,weights,benchmark,idFactory}){
 const units=Object.keys(selection).map(Number);
 if(!units.length||units.some(n=>!Number.isInteger(n)||n<1||n>20)||Object.values(selection).some(a=>!['recent','previous','older'].includes(a)))throw Error('INVALID_SELECTION');
 const rows=await adminClient.from('vocabulary_unit_occurrences').select('occurrence_id,sense_id,unit_number,active,status,updated_at,vocabulary_items(term,senses,status,updated_at)').in('unit_number',units).eq('active',true).eq('status','live').limit(1000);
 if(rows.error)throw Error('CATALOGUE_UNAVAILABLE');
 const ids=rows.data.map(o=>o.occurrence_id);
 const context=[];
 for(let i=0;i<ids.length;i+=80){
  const r=await adminClient.from('vocabulary_contexts').select('occurrence_id,sense_id,status,context_type,prompt_text,accepted_answers').in('occurrence_id',ids.slice(i,i+80)).eq('context_type','gap_fill').eq('status','live');
  if(r.error)throw Error('CATALOGUE_UNAVAILABLE');context.push(...r.data);
 }
 const bank=catalogueCandidates(rows.data,context,selection);
 return generateSupervisedAssessment({bank,counts,weights,benchmark,idFactory});
}
