import { WRITING_APPS } from './submissions.js';
const PAGE_SIZE=250;
export async function fetchPendingWriting(client,submissionId=null){
 const rows=new Map();
 for(let start=0;;start+=PAGE_SIZE){
  const {data,error}=await client.rpc('pending_writing_for_staff',{p_submission_id:submissionId}).range(start,start+PAGE_SIZE-1);
  if(error||!Array.isArray(data))throw Error('Pending writing unavailable');
  for(const row of data){if(!row.submission_id||!Object.hasOwn(WRITING_APPS,row.app_key))throw Error('Invalid writing metadata');rows.set(row.submission_id,row);}
  if(data.length<PAGE_SIZE)break;
 }
 return [...rows.values()].sort((a,b)=>Date.parse(b.submitted_at)-Date.parse(a.submitted_at)||a.submission_id.localeCompare(b.submission_id));
}
export async function openPendingWriting(root,client,submissionId,{onBack,backLabel='Homepage'}){
 root.innerHTML='<section class="shell wa-page"><button type="button" class="wa-back"></button><p role="status">Loading writing…</p></section>';
 const page=root.firstElementChild;page.querySelector('button').textContent='← '+backLabel;page.querySelector('button').onclick=onBack;
 try{
  const [meta]=await fetchPendingWriting(client,submissionId);
  if(!meta||meta.submission_id!==submissionId)throw Error('Unavailable');
  const {data:submission,error}=await client.from('student_writing_submissions').select('id,student_id,app_key,task,response,submitted_at').eq('id',submissionId).maybeSingle();
  if(error||!submission||submission.id!==submissionId||submission.student_id!==meta.student_id||submission.app_key!==meta.app_key)throw Error('Unavailable');
  const [{openTeacherWorkspace},{createFormativeAssessment}]=await Promise.all([import('./teacher-workspace.js'),import('./formative-feedback.js')]);
  if(!page.isConnected)return;
  const row={studentId:meta.student_id,classId:meta.class_id,displayName:meta.display_name,submissions:[submission]};
  await openTeacherWorkspace(page,{row,submission,className:meta.class_name,assessment:createFormativeAssessment(client),onBack,onSelect:()=>{}});
 }catch{if(page.isConnected)page.querySelector('[role=status]').textContent='This pending submission is no longer available. Go back and refresh.';}
}
