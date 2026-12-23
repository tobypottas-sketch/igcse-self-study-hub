import { fetchAllRows, fetchAllRowsForIds } from '../vocabulary/teacher-paging.js?v=bounded-reporting-pages-v1';
import {classifySetCompletion} from '../vocabulary/completion-classification.js?v=adaptive-v3-2c-v1';
export const PATHS={meaning:'Meaning',context:'Context',word_families:'Word Families',paraphrasing:'Paraphrasing',precision_use:'Precision & Use',spelling_recall:'Spelling & Recall'};
export function summarizeChecker(ids,members,sets,missions,period,adaptiveCompletions=[]){
 const counts={};
 const unitFromMembers=Number(members.find(r=>r.unit_number!=null)?.unit_number??4);
 for(const p of Object.keys(PATHS)){
  const rows=members.filter(r=>r.pathway_id===p), nums=[...new Set(rows.map(r=>r.set_number))].sort((a,b)=>a-b);
  counts[p]=nums.length&&nums.every((n,i)=>n===i+1&&new Set(rows.filter(r=>r.set_number===n).map(r=>r.occurrence_id)).size===10)?nums.length:0;
 }
 const inside=t=>Number.isFinite(t)&&t>=period.start&&t<period.end&&t<=period.asOf;
 return ids.map(id=>({id,paths:Object.fromEntries(Object.keys(PATHS).map(p=>{
  const n=counts[p], rows=sets.filter(r=>r.student_id===id&&r.pathway_id===p);
  const verified=adaptiveCompletions.filter(r=>r.student_id===id&&r.pathway_id===p
    && r.unit_number===unitFromMembers && r.classification==='verified_accelerated'&&r.route_version===1
    && Array.isArray(r.membership_snapshot)&&r.membership_snapshot.length===10
    && new Set(r.membership_snapshot).size===10
    && r.membership_snapshot.every(occ=>members.some(m=>m.pathway_id===p
      && m.set_number===r.set_number&&m.occurrence_id===occ)));
  const setProgress=Array.from({length:n},(_,i)=>{
    const setNumber=i+1;
    const standard=rows.find(r=>r.set_number===setNumber&&r.status==='maintain');
    const accelerated=verified.find(r=>r.set_number===setNumber);
    const membership=members.filter(m=>m.pathway_id===p&&m.set_number===setNumber)
      .map(m=>m.occurrence_id);
    const classification=classifySetCompletion({
      standardSet:standard,adaptiveCompletion:accelerated,currentMembership:membership,
      expectedUnitNumber:unitFromMembers,expectedPathwayId:p,expectedSetNumber:setNumber
    });
    const date=classification.completed?(standard?.completed_at??accelerated?.verified_at):null;
    return {setNumber,classification,date:date?Date.parse(date):NaN};
  });
  const dates=setProgress.map(row=>row.date);
  const done=n>0&&dates.every(Number.isFinite)?Math.max(...dates):NaN;
  const activity=missions.some(r=>r.student_id===id&&r.pathway_id===p&&inside(Date.parse(r.completed_at)))||dates.some(inside);
  const verifiedAcceleratedSets=new Set(verified.filter(r=>r.set_number>=1&&r.set_number<=n)
    .map(r=>r.set_number)).size;
  const standardMaintainSets=rows.filter(r=>r.status==='maintain'&&r.set_number>=1&&r.set_number<=n).length;
  const actualMissions=missions.filter(r=>r.student_id===id&&r.pathway_id===p).length;
  return [p,{status:!n?'Unavailable':inside(done)?'Complete':done<period.start?'Previously completed':activity?'Incomplete':'No recorded activity',
   completedAt:Number.isFinite(done)&&done<=Math.min(period.asOf,period.end-1)?done:null,
   verifiedAcceleratedSets,standardMaintainSets,actualMissions,
   setCompletionClasses:setProgress.map(row=>({setNumber:row.setNumber,kind:row.classification.kind}))}];
 }))}));
}
export async function loadChecker(client,ids,unit,period){
 const [members,sets,missions,adaptiveCompletions]=await Promise.all([
 fetchAllRows(()=>client.from('vocabulary_set_members') .select('unit_number,pathway_id,set_number,occurrence_id',{count:'exact'}).eq('unit_number',unit).order('pathway_id').order('set_number').order('occurrence_id'),{label:'set membership'}),
 fetchAllRowsForIds(ids,b=>client.from('vocabulary_pathway_sets').select('student_id,pathway_id,set_number,status,completed_at',{count:'exact'}).in('student_id',b).eq('unit_number',unit).order('student_id').order('pathway_id').order('set_number'),{label:'pathway sets'}),
 fetchAllRowsForIds(ids,b=>client.from('vocabulary_missions').select('student_id,pathway_id,completed_at,mission_id',{count:'exact'}).in('student_id',b).eq('unit_number',unit).eq('mission_kind','pathway').gte('completed_at',new Date(period.start).toISOString()).lt('completed_at',new Date(period.end).toISOString()).order('mission_id'),{label:'pathway missions'}),
 (async()=>{
   if(unit!==4)return [];
   try {
     return await fetchAllRowsForIds(ids,b=>client.from('vocabulary_verified_adaptive_evidence')
       .select('student_id,unit_number,pathway_id,set_number,classification,route_version,verified_at,membership_snapshot',{count:'exact'})
       .in('student_id',b).eq('unit_number',unit).order('student_id').order('pathway_id').order('set_number'),
       {label:'activity checker adaptive completions'});
   } catch(error) {
     if(['PGRST205','42P01'].includes(error?.code))return [];
     throw error;
   }
 })()
 ]);
 return summarizeChecker(ids,members,sets,missions,period,adaptiveCompletions);
}
