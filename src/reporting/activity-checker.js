import { fetchAllRows, fetchAllRowsForIds } from '../vocabulary/teacher-paging.js';
export const PATHS={meaning:'Meaning',context:'Context',word_families:'Word Families',paraphrasing:'Paraphrasing',precision_use:'Precision & Use',spelling_recall:'Spelling & Recall'};
export function summarizeChecker(ids,members,sets,missions,period){
 const counts={};
 for(const p of Object.keys(PATHS)){
  const rows=members.filter(r=>r.pathway_id===p), nums=[...new Set(rows.map(r=>r.set_number))].sort((a,b)=>a-b);
  counts[p]=nums.length&&nums.every((n,i)=>n===i+1&&new Set(rows.filter(r=>r.set_number===n).map(r=>r.occurrence_id)).size===10)?nums.length:0;
 }
 const inside=t=>Number.isFinite(t)&&t>=period.start&&t<period.end&&t<=period.asOf;
 return ids.map(id=>({id,paths:Object.fromEntries(Object.keys(PATHS).map(p=>{
  const n=counts[p], rows=sets.filter(r=>r.student_id===id&&r.pathway_id===p);
  const dates=Array.from({length:n},(_,i)=>{const r=rows.find(r=>r.set_number===i+1);return r?.status==='maintain'?Date.parse(r.completed_at):NaN});
  const done=n>0&&dates.every(Number.isFinite)?Math.max(...dates):NaN;
  const activity=missions.some(r=>r.student_id===id&&r.pathway_id===p&&inside(Date.parse(r.completed_at)))||dates.some(inside);
  return [p,{status:!n?'Unavailable':inside(done)?'Complete':done<period.start?'Previously completed':activity?'Incomplete':'No recorded activity',completedAt:Number.isFinite(done)&&done<=Math.min(period.asOf,period.end-1)?done:null}];
 }))}));
}
export async function loadChecker(client,ids,unit,period){
 const [members,sets,missions]=await Promise.all([
 fetchAllRows(()=>client.from('vocabulary_set_members').select('pathway_id,set_number,occurrence_id',{count:'exact'}).eq('unit_number',unit).order('pathway_id').order('set_number').order('occurrence_id'),{label:'set membership'}),
 fetchAllRowsForIds(ids,b=>client.from('vocabulary_pathway_sets').select('student_id,pathway_id,set_number,status,completed_at',{count:'exact'}).in('student_id',b).eq('unit_number',unit).order('student_id').order('pathway_id').order('set_number'),{label:'pathway sets'}),
 fetchAllRowsForIds(ids,b=>client.from('vocabulary_missions').select('student_id,pathway_id,completed_at,mission_id',{count:'exact'}).in('student_id',b).eq('unit_number',unit).eq('mission_kind','pathway').gte('completed_at',new Date(period.start).toISOString()).lt('completed_at',new Date(period.end).toISOString()).order('mission_id'),{label:'pathway missions'})
 ]);
 return summarizeChecker(ids,members,sets,missions,period);
}
