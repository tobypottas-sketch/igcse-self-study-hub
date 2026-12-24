// The administrator switches between the real shared workspaces. All calls
// use an administrator-owned synthetic class scope in the hosted backend.
import {mountSandboxWritingStudent} from './writing-sandbox.js';
import {assessmentTransport,loadAssessmentStyles} from './transport.js?v=assessment-centre-v1';
import {mountAssessmentTeacher} from './teacher-view.js?v=assessment-centre-v1-phase3c-v1';
import {mountStudentAssessmentCentre} from './student-centre.js?v=assessment-centre-v1';
export async function mountAssessmentSandbox(root,{client,actorId,onBack,initialRole='teacher',backLabel='Back to Sandbox',isCurrent=()=>true}){
 const doc=root.ownerDocument,invoke=assessmentTransport(client);
 loadAssessmentStyles(doc);
 let disposed=false,cleanup=null,epoch=0,activeClass=null,activeLearner=null;
 const shell=doc.createElement('section');shell.className='assessment-sandbox-shell';
 const nav=doc.createElement('header');nav.className='assessment-sandbox-nav';
 const title=doc.createElement('div');title.className='assessment-sandbox-title';
 const eyebrow=doc.createElement('small');eyebrow.textContent='ADMINISTRATOR SANDBOX · SYNTHETIC DATA';
 const h=doc.createElement('h1');h.textContent='Assessment Centre';
 title.append(eyebrow,h);
 const tabs=doc.createElement('nav');tabs.setAttribute('aria-label','Assessment role');
 const mount=doc.createElement('div');
 const button=(label,fn)=>{const b=doc.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;};
 const teacher=button('Teacher workspace',()=>show('teacher'));
 const student=button('Student experience',()=>show('student'));
 const back=button(backLabel,()=>{dispose();onBack();});
 if(initialRole==='student'){h.textContent='Student assessment preview';tabs.append(back);}else tabs.append(teacher,student,back);nav.append(title,tabs);shell.append(nav,mount);root.replaceChildren(shell);
 const status=doc.createElement('p');status.textContent='Loading your isolated classes…';mount.append(status);
 let classes=[];
 function dispose(){disposed=true;epoch++;cleanup?.();cleanup=null;root.replaceChildren();}
 async function show(role){
  if(disposed||!isCurrent()||!classes.length)return;
  const run=++epoch;cleanup?.();cleanup=null;
  teacher.setAttribute('aria-pressed',String(role==='teacher'));student.setAttribute('aria-pressed',String(role==='student'));
  mount.replaceChildren();
  if(role==='teacher'){
   cleanup=mountAssessmentTeacher(mount,{invoke,classes,onBack:()=>show('teacher'),initialClassId:activeClass,onClassChange:id=>activeClass=id,sandbox:true});
  }else{
   const chooser=doc.createElement('label');chooser.textContent='Synthetic class ';
   const select=doc.createElement('select');select.setAttribute('aria-label','Synthetic class');for(const c of classes){const o=doc.createElement('option');o.value=c.id;o.textContent=c.name;select.append(o);}
   select.value=activeClass??classes[0]?.id??'';activeClass=select.value;
   const learners=classes.find(c=>c.id===activeClass)?.learners??[];
   const learnerLabel=doc.createElement('label');learnerLabel.textContent='Synthetic learner ';const ls=doc.createElement('select');ls.setAttribute('aria-label','Synthetic learner');for(const l of learners){const o=doc.createElement('option');o.value=l.id;o.textContent=l.name;ls.append(o);}ls.value=learners.some(l=>l.id===activeLearner)?activeLearner:learners[0]?.id??'';activeLearner=ls.value;learnerLabel.append(ls);learnerLabel.className='assessment-sandbox-class';
   chooser.append(select);chooser.className='assessment-sandbox-class';const studentRoot=doc.createElement('div');const writingRoot=doc.createElement('div');mount.append(chooser,learnerLabel,studentRoot,writingRoot);
   select.onchange=()=>{activeClass=select.value;void show('student');};
   ls.onchange=()=>{activeLearner=ls.value;void show('student');};
   const learnerId=activeLearner,classId=activeClass;
   const scoped=body=>invoke(body.action==='list'?{action:'sandbox-student-list',classId,learnerId}:{...body,sandboxLearnerId:learnerId});
   const stop=await mountStudentAssessmentCentre(studentRoot,{invoke:scoped,actorId:'sandbox:'+actorId+':'+learnerId,onBack:initialRole==='student'?()=>{dispose();onBack();}:()=>show('teacher')});
   if(disposed||!isCurrent()||run!==epoch)stop?.();else {const stopWriting=mountSandboxWritingStudent(writingRoot,{invoke,classId,learnerId,isCurrent:()=>!disposed&&run===epoch&&isCurrent()});cleanup=()=>{stop?.();stopWriting?.();};}
  }
 }
 async function initialise(){try{classes=await invoke({action:'sandbox-classes'});if(!Array.isArray(classes)||!classes.length)throw Error('No classes');if(disposed||!isCurrent())return dispose;activeClass=classes[0].id;await show(initialRole);}
 catch{if(disposed||!isCurrent())return dispose;status.textContent='Assessment workspace could not load. No genuine student records were changed.';mount.replaceChildren(status,button('Retry',()=>{mount.replaceChildren(status);status.textContent='Loading your isolated classes…';void initialise();}));}}
 await initialise();
 return dispose;
}
