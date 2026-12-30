import { escapeHtml as e } from '../views/html.js';

const fields='submission_id,content,language,total,strengths,priorities,next_steps,released,revision,updated_at,released_at';
const table='writing_formative_feedback';
function model(row){return row?{content:row.content,language:row.language,total:row.total,strengths:row.strengths,priorities:row.priorities,nextSteps:row.next_steps,released:row.released,revision:row.revision}:null;}
function fail(){throw new Error('Teacher feedback is unavailable or has changed. Reopen the submission and try again.');}
export function createFormativeAssessment(client){
 return {
  async get(id){const {data,error}=await client.from(table).select(fields).eq('submission_id',id).maybeSingle();if(error)fail();return model(data);},
  async save(id,value,previous){
   const payload={content:value.content,language:value.language,strengths:value.strengths,priorities:value.priorities,next_steps:value.nextSteps};
   if(value.released&&!previous)fail();
   if(previous?.released)fail();
   const query=previous
    ?client.from(table).update(value.released?{released:true}:payload).eq('submission_id',id).eq('revision',previous.revision).eq('released',false)
    :client.from(table).insert({submission_id:id,...payload});
   const {data,error}=await query.select(fields).single();
   if(error||!data)fail();
   return model(data);
  }
 };
}
// Students read only released feedback for their own original submissions via RLS.
export async function getReleasedFormativeFeedback(client,appKey){
 const result=[];
 for(let offset=0;;offset+=100){
  const {data,error}=await client.from(table).select(fields+',student_writing_submissions!inner(app_key,task,submitted_at)').eq('released',true).eq('student_writing_submissions.app_key',appKey).order('released_at',{ascending:false}).order('submission_id').range(offset,offset+99);
  if(error)fail();
  result.push(...(data??[]));if((data??[]).length<100)break;
 }
 return result;
}
export function renderReleasedFeedback(host,rows){
 host.innerHTML=rows.length?rows.map(row=>'<article class="sf-panel"><h3>'+e(row.student_writing_submissions.task)+'</h3><p>Submitted '+e(new Date(row.student_writing_submissions.submitted_at).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'}))+' (China)</p><p><strong>Content '+e(row.content)+'/6 · Language '+e(row.language)+'/9 · Total '+e(row.total)+'/15</strong></p><p><strong>Strengths</strong><br>'+e(row.strengths)+'</p><p><strong>Priorities for improvement</strong><br>'+e(row.priorities)+'</p><p><strong>Next steps</strong><br>'+e(row.next_steps)+'</p></article>').join(''):'<p>No released teacher feedback for this writing category.</p>';
}
