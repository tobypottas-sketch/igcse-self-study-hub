// Student's own version history. No AI calls and no teacher draft feedback.
const date=v=>new Date(v).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'});
const label=(n,max)=>n==null?'Not assessed':n+'/'+max;
export function mountWritingHistory(host,{client,appKey,allowed=()=>true,onSelectRevision=null}){
 const doc=host.ownerDocument,section=doc.createElement('section');section.className='student-feedback';
 const toggle=doc.createElement('button');toggle.className='sf-button button';toggle.type='button';toggle.textContent='My submitted writing';toggle.setAttribute('aria-expanded','false');
 const result=doc.createElement('div');result.hidden=true;result.setAttribute('aria-live','polite');section.append(toggle,result);host.append(section);
 let current=0,cursor=null,disposed=false;
 const p=(parent,text)=>{const el=doc.createElement('p');el.textContent=text;parent.append(el);return el;};
 const button=(parent,text,fn)=>{const b=doc.createElement('button');b.className='button';b.type='button';b.textContent=text;b.onclick=fn;parent.append(b);return b;};
 async function load(append=false){if(!allowed()||disposed)return;const token=++current;if(!append){cursor=null;result.replaceChildren();}const loading=p(result,'Loading submissions…');
 try{const {data,error}=await client.rpc('writing_student_versions',{p_app:appKey,p_before:cursor?.submitted_at??null,p_before_id:cursor?.submission_id??null,p_limit:20});if(error)throw Error();if(token!==current||disposed)return;loading.remove();
 if(!data.length)p(result,'No more submitted versions.');
 for(const version of data){const card=doc.createElement('article');p(card,date(version.submitted_at)+(version.parent_submission_id?' · Revision':' · Practice'));p(card,'AI estimate: '+label(version.ai_total,15)+(version.has_returned_feedback?' · Teacher feedback returned':''));const view=doc.createElement('div');
 button(card,'View this version',async()=>{const detailToken=current;view.replaceChildren();p(view,'Loading…');try{const {data:d,error}=await client.rpc('writing_version_detail',{p_submission:version.submission_id});if(error||disposed||current!==detailToken||!allowed())throw Error();view.replaceChildren();p(view,d.submission.task);const response=p(view,d.submission.response);response.style.whiteSpace='pre-wrap';p(view,'AI Content '+label(d.assessment.content,6)+' · Language '+label(d.assessment.language,9)+' · Total '+label(d.assessment.total,15));for(const r of d.reviews??[]){if(r.returned)p(view,'Teacher feedback: '+r.feedback+' · Content '+r.content+'/6 · Language '+r.language+'/9');}if(onSelectRevision)button(view,'Link next draft as revision',()=>{if(onSelectRevision(d.submission))p(view,'Revision linked. Continue writing in the current task.');else p(view,'Choose the same original question before linking.');});}catch{view.textContent='This version is unavailable.';}});card.append(view);result.append(card);}
 cursor=data.length===20?data.at(-1):null;if(cursor)button(result,'Load more',()=>{result.lastElementChild.remove();void load(true);});
 }catch{if(token===current)loading.textContent='Could not load your writing. Close and reopen to retry.';}}
 toggle.onclick=()=>{if(!allowed())return;result.hidden=!result.hidden;toggle.setAttribute('aria-expanded',String(!result.hidden));if(!result.hidden)void load();else{current++;result.replaceChildren();}};
 return {dispose(){disposed=true;current++;section.remove();}};
}
