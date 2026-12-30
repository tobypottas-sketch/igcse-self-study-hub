import {loadAssessmentStyles,assessmentTransport,ASSESSMENT_CENTRE_ENABLED} from './transport.js?v=assessment-centre-v1';
// Classroom access is fail-closed against the server approval list. Sandbox remains separate.
export function mountStaffAssessmentCentre(root,{client,profile,isCurrent=()=>true,onBack}){
 const allowed=()=>isCurrent()&&['teacher','admin'].includes(profile?.role)&&profile.active===true&&profile.must_change_password===false;
 if(!allowed())return ()=>{};
 loadAssessmentStyles(root.ownerDocument);
 const doc=root.ownerDocument;
 const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
 let disposed=false,cleanup=null;
 const page=el('section',null,'assessment-sandbox-shell');
 const nav=el('header',null,'assessment-sandbox-nav'),title=el('div',null,'assessment-sandbox-title');
 title.append(el('small','TEACHER WORKSPACE'),el('h1','Assessment Centre'));
 const back=el('button','Back to Teacher Hub');back.type='button';back.onclick=()=>onBack();
 nav.append(title,back);
 const body=el('section',null,'assessment-centre assessment-teacher');
 const liveStatus=el('div');body.append(liveStatus);
 const disabled=()=>liveStatus.replaceChildren(el('h2','Live student assessments are disabled'),el('p','Assessment creation, scheduling, monitoring, results, templates and Educational Impact will be available for genuine classes only after administrator approval.'));
 disabled();
 if(ASSESSMENT_CENTRE_ENABLED){
  const invoke=assessmentTransport(client);
  // The server's approved class list is the authority; a client flag never grants access.
  void invoke({action:'approved-classes'}).then(classes=>{
   if(disposed||!allowed())return;
   if(!Array.isArray(classes)||!classes.length){liveStatus.replaceChildren(el('h2','No approved classroom classes'),el('p','No approved classes are assigned to this account.'));return;}
   const live=el('button','Open classroom assessments','assessment-primary');live.type='button';liveStatus.replaceChildren(live);
   live.onclick=async()=>{if(disposed||!allowed())return;live.disabled=true;
    try{const {mountAssessmentTeacher}=await import('./teacher-view.js');if(disposed||!allowed())return;
     const area=el('div');root.replaceChildren(area);cleanup=mountAssessmentTeacher(area,{invoke,classes,onBack,sandbox:false});
    }catch{if(!disposed&&allowed()){live.disabled=false;liveStatus.append(el('p','Classroom assessments unavailable. Please try again.'));}}
   };
  }).catch(()=>{});
 }
 if(profile.role==='admin'){
  body.append(el('h2','Sandbox testing mode'),el('p','Use isolated synthetic classes and learners. Nothing in this workspace activates assessments for genuine students.'));
  const launch=el('button','Open assessment sandbox','assessment-primary');launch.type='button';
  launch.onclick=async()=>{
   if(disposed||!allowed())return;
   launch.disabled=true;
   try{
    const {mountAssessmentSandbox}=await import('./sandbox.js?v=teacher-hub-v1-phase3c-v1');
    if(disposed||!allowed())return;
    const area=el('div');root.replaceChildren(area);
    const stop=await mountAssessmentSandbox(area,{client,actorId:profile.id,onBack,isCurrent:()=>!disposed&&allowed(),backLabel:'Back to Teacher Hub'});
    if(disposed||!allowed())stop?.();else cleanup=stop;
   }catch{if(!disposed&&allowed()){root.replaceChildren(page);launch.disabled=false;body.append(el('p','Sandbox unavailable. Please try again.'));}}
  };
  body.append(launch);
 }else body.append(el('p','Sandbox testing is restricted to administrators. Contact your administrator for activation information.'));
 page.append(nav,body);root.replaceChildren(page);
 return ()=>{disposed=true;cleanup?.();root.replaceChildren();};
}
