import {loadAssessmentStyles} from './transport.js?v=assessment-centre-v1';
import {createAssessmentSession,createAssessmentJournal} from './session.js?v=assessment-centre-v1';
import {mountAssessmentStudent} from './student-view.js?v=assessment-centre-v1';
export async function mountStudentAssessmentCentre(root,{invoke,actorId,onBack}){
 let cleanup=null;
 loadAssessmentStyles(root.ownerDocument);
 const doc=root.ownerDocument;
 async function list(){
  cleanup?.();cleanup=null;root.replaceChildren();
  const section=doc.createElement('section');section.className='assessment-centre';
  const heading=doc.createElement('h1');heading.textContent='My assessments';
  const back=doc.createElement('button');back.textContent='Back to Hub';back.onclick=onBack;
  const status=doc.createElement('p');status.setAttribute('role','status');status.textContent='Loading assessments…';
  section.append(heading,back,status);root.append(section);
  let rows;try{rows=await invoke({action:'list'});}catch{status.textContent='Assessments unavailable. You can return to the Hub and continue learning.';return;}
  status.textContent=rows.length?'Complete your assessments when your teacher asks.':'No assessments are currently available.';
  for(const row of rows){
   const button=doc.createElement('button');button.type='button';button.textContent=row.title+' · '+(row.submitted?'Submitted':row.state==='ready'?'Compulsory · waiting for teacher':row.state==='live'?'Compulsory · open':row.state)+(row.deadlineAt&&row.state==='live'?' · '+new Date(row.deadlineAt).toLocaleString('en-GB'):'');button.className='vocab-button vocab-button--primary';
   button.onclick=()=>{
    let journal;try{journal=createAssessmentJournal(sessionStorage,actorId,row.id);}catch{}
    const session=createAssessmentSession({sessionId:row.id,invoke,journal});
    cleanup=mountAssessmentStudent(root,{session,onBack:list});
   };section.append(button);
  }
 }
 await list();return ()=>{cleanup?.();root.replaceChildren();};
}
