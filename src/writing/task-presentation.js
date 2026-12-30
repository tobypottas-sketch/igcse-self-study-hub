import {mountExamTask,parseExamTask} from './exam-task.js';
import {emailTaskText} from '../assessor/writing-app-adapters.js';
function after(win,name,apply){const fn=win[name];if(typeof fn!=='function'||fn.__examTaskPresentation)return;win[name]=function(...args){const result=fn.apply(this,args);apply();return result;};win[name].__examTaskPresentation=true;}
export function installEmailTaskPresentation(win=window){
 const doc=win.document,box=doc.getElementById('taskDisplay'),question=doc.getElementById('taskQuestion'),bullets=doc.getElementById('taskBullets');if(!box||!question||!bullets||typeof win.getConfig!=='function'||box.querySelector('[data-exam-task-presentation]'))return;
 const host=doc.createElement('div');host.dataset.examTaskPresentation='';box.prepend(host);const summary=doc.getElementById('targetDisplay')?.closest('p');
 function sync(){const c=win.getConfig(),task=emailTaskText(c),show=Boolean(task);host.hidden=!show;question.style.display=show?'none':'';bullets.style.display=show?'none':'';if(summary)summary.style.display=show?'none':'';
 if(show){mountExamTask(host,task,'email_writing',{wordRange:[Number(c.minWords)||120,Number(c.maxWords)||160]});box.style.background='#f4f6f7';box.style.borderColor='#dce6e8';box.style.padding='0';}else box.style.padding='16px 18px';}
 after(win,'updateTaskDisplay',sync);sync();
}
export function installReviewTaskPresentation(win=window){
 const node=win.document.getElementById('promptDisplay');if(!node||node.dataset.examTaskPresentation)return;node.dataset.examTaskPresentation='true';
 function sync(){if(node.firstElementChild?.classList.contains('wa-original-task'))return;const task=node.textContent;if(task.trim()){mountExamTask(node,task,'review_writing');node.style.background='#f4f6f7';node.style.padding='0';node.style.border='0';}}
 const observer=new win.MutationObserver(sync);observer.observe(node,{childList:true,characterData:true,subtree:true});sync();
}
export function installEssayTaskPresentation(win=window){
 const doc=win.document,node=doc.getElementById('taskQuestionDisplay'),banner=doc.getElementById('taskBanner');if(!node||!banner||node.dataset.examTaskPresentation)return;node.dataset.examTaskPresentation='true';
 function sync(){if(node.firstElementChild?.classList.contains('wa-original-task'))return;const original=node.textContent;if(!original.trim()||/^No essay question chosen/i.test(original))return;
 const meta=doc.getElementById('taskMeta'),target=[...(meta?.querySelectorAll('span')??[])].find(s=>/^Target:/.test(s.textContent)),match=target?.textContent.match(/(\d+)\s*[–-]\s*(\d+)/);
 const options={wordRange:match?[+match[1],+match[2]]:[120,160]},p=parseExamTask(original,'essay_writing',options);mountExamTask(node,original,'essay_writing',options);
 if(p.recognized){if(target)target.style.display='none';banner.style.background='#f4f6f7';banner.style.borderColor='#dce6e8';node.style.color='#103440';node.style.fontWeight='500';}}
 after(win,'applyTaskDisplay',sync);sync();
}