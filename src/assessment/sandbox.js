// Admin-only synthetic journey uses the same hosted RPCs and student renderer.
// No mock marking, real class membership, rewards or learning records.
import {assessmentTransport,loadAssessmentStyles} from './transport.js?v=assessment-centre-v1';
import {createAssessmentSession,createAssessmentJournal} from './session.js?v=assessment-centre-v1';
import {mountAssessmentStudent} from './student-view.js?v=assessment-centre-v1';
export async function mountAssessmentSandbox(root,{client,actorId,onBack}){
 loadAssessmentStyles(root.ownerDocument);
 const doc=root.ownerDocument,invoke=assessmentTransport(client);
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;return n;};
 const btn=(label,fn)=>{const b=el('button',label);b.type='button';b.className='vocab-button vocab-button--primary';b.onclick=fn;return b;};
 let sessionId,disposeStudent=null,busy=false;
 const shell=el('section');shell.className='assessment-centre';root.replaceChildren(shell);
 function error(){shell.append(el('p','Synthetic assessment service unavailable. No real student data was changed.'),btn('Back',onBack));}
 async function report(){
  if(busy)return;busy=true;
  try{
   disposeStudent?.();disposeStudent=null;root.replaceChildren(shell);shell.replaceChildren(el('h1','Assessment Centre · Administrator Sandbox'),el('p','Synthetic evidence only. No school records or rewards.'),btn('Back',onBack));
   const r=await invoke({action:'teacher-report',sessionId});
   shell.append(el('h2','Teacher controls — '+r.state));
   for(const i of r.items)shell.append(el('p',i.ordinal+'. '+(i.teacherWord??i.prompt)+' | '+i.accepted.join(' / ')));
   const transition={draft:['ready','Confirm form'],ready:['live','Start supervised test'],live:['closed','Close test'],closed:['released','Release results']}[r.state];
   if(transition)shell.append(btn(transition[1],async()=>{if(busy)return;busy=true;try{await invoke({action:'manage',sessionId,transition:transition[0]});}catch{error();return;}finally{busy=false;}await report();}));
   for(const row of r.roster)shell.append(el('p','Synthetic learner: '+row.status+(row.score==null?'':' · '+row.score+'/'+row.total)));
   if(r.state==='released'){
    const impact=await invoke({action:'sandbox-impact',sessionId});
    shell.append(el('h3','Synthetic educational impact report'),el('p','Demonstration only. Not school evidence.'));
    for(const f of impact.forms){shell.append(el('p',f.completed+'/'+f.eligible+' complete · '+(f.average==null?'No score':f.average.toFixed(1)+'%')));
     for(const [family,b] of Object.entries(f.breakdown))shell.append(el('p',family+': '+b.correct+'/'+b.total));}
    for(const l of impact.limitations)shell.append(el('p',l));
   }
   if(['live','closed','released'].includes(r.state))shell.append(btn('Switch to synthetic student',()=>{
    let journal;try{journal=createAssessmentJournal(sessionStorage,'sandbox:'+actorId,sessionId);}catch{}
    const session=createAssessmentSession({sessionId,invoke,journal});
    disposeStudent=mountAssessmentStudent(root,{session,onBack:report});
   }));
  }catch{error();}finally{busy=false;}
 }
 shell.append(el('p','Creating an isolated synthetic assessment…'));
 try{sessionId=await invoke({action:'sandbox-init'});await report();}catch{error();}
 return ()=>{disposeStudent?.();root.replaceChildren();};
}
