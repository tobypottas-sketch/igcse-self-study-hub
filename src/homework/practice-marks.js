import {escapeHtml as h} from '../views/html.js';
const done=s=>s==='completed'||s==='completed_late';
const hasInteger=v=>Number.isInteger(v)&&v>=0;
export function practiceResult(row,required){
 const maximum=required*10, completed=hasInteger(row?.mission_count)?row.mission_count:0;
 const selected=Number(row?.selected_count), verified=Number(row?.verified_count);
 const candidate=row?.evidence_status;
 const valid=hasInteger(row?.earned)&&hasInteger(selected)&&hasInteger(verified)&&selected===completed&&verified===selected&&selected>0&&selected<=required&&row.earned<=selected*10;
 const status=!row||candidate==='unavailable'?'unavailable':candidate==='not_started'&&completed===0?'not_started':valid&&candidate==='final'&&completed===required&&done(row.status)?'final':valid&&candidate==='provisional'&&!done(row.status)?'provisional':'insufficient';
 const score=status==='final'||status==='provisional'?row.earned:null;
 return {maximum,required,completed,verified:hasInteger(verified)?verified:0,status,score,final:status==='final'?score:null,
 accuracy:score===null?null:Math.round(100*score/(10*completed)),evidenceIds:Array.isArray(row?.evidence_ids)?row.evidence_ids:[]};
}
// Preserve exact integer inputs. Never round earned marks or the mean; show an ellipsis if the decimal continues.
function meanLabel(total,count){let whole=Math.floor(total/count),r=total%count,digits='';for(let i=0;i<2&&r;i++){r*=10;digits+=Math.floor(r/count);r%=count;}return String(whole)+(digits?'.'+digits:'')+(r?'…':'');}
export function practiceSummary(rows, maximum){
 const finals=rows.filter(r=>r.status==='final'), count=finals.length,total=finals.reduce((n,r)=>n+r.final,0);
 return {verified:count,unverified:rows.length-count,average:count?total/count:null,
 averageLabel:count?meanLabel(total,count):null,percentage:count?Math.round(100*total/(count*maximum)):null};
}
export const evidenceLabels={final:'Verified final',provisional:'Provisional',insufficient:'Insufficient evidence',not_started:'No completed missions',unavailable:'Marks unavailable',not_assigned:'Not assigned both'};
export const completionLabels={completed:'Complete (on time)',completed_late:'Complete (late)',in_progress:'Incomplete',not_started:'Not started',overdue:'Overdue',not_assigned:'Not assigned both'};
export function markCell(result){
 if(result.status==='final')return '<strong class="hw-practice-value">'+result.final+'/'+result.maximum+'</strong>';
 if(result.status==='provisional')return '<strong class="hw-practice-provisional">Provisional</strong><small>'+result.score+'/'+(result.completed*10)+' so far</small>';
 return '<span class="hw-practice-neutral">'+h(evidenceLabels[result.status]??'Insufficient evidence')+'</span>';
}
export function combinedPractice(assignments){
 if(!Array.isArray(assignments)||assignments.length!==2||assignments[0].id===assignments[1].id||assignments[0].class_id!==assignments[1].class_id||assignments.some(a=>a.module!=='vocabulary'||!Number.isInteger(a.mission_target)||a.mission_target<1))throw new Error('Select two different vocabulary assignments in the same class.');
 const [a,b]=assignments,required=a.mission_target+b.mission_target,maximum=required*10;
 const maps=assignments.map(a=>new Map((a.students??[]).map(s=>[s.student_id,s])));
 return [...new Set(maps.flatMap(m=>[...m.keys()]))].map(id=>{
  const parts=maps.map(m=>m.get(id)),student=parts.find(Boolean);
  const scores=parts.map((s,i)=>practiceResult(s,assignments[i].mission_target));
  const both=parts.every(Boolean),allIds=scores.flatMap(s=>s.evidenceIds),noOverlap=new Set(allIds).size===allIds.length;
  const complete=both&&parts.every(s=>done(s.status));
  const eligible=both&&parts.every((s,i)=>s.current_eligible!==false&&(assignments[i].archived_at||assignments[i].cancelled_at||s.active!==false&&!s.transferred_at));
  const completed=scores.reduce((n,s)=>n+s.completed,0);
  const evidenceComplete=scores.every(s=>s.completed===s.verified&&s.evidenceIds.length===s.completed&&['final','provisional','not_started'].includes(s.status));
  const score=both&&noOverlap&&evidenceComplete&&completed? scores.reduce((n,s)=>n+(s.score??0),0):null;
  const final=complete&&scores.every(s=>s.status==='final')&&score!==null?score:null;
  const status=!both?'not_assigned':!noOverlap||!evidenceComplete?'insufficient':final!==null?'final':score!==null?'provisional':'not_started';
  const completion= !both?'not_assigned':complete?(parts.some(s=>s.status==='completed_late')?'completed_late':'completed'):parts.some(s=>s.status==='overdue')?'overdue':completed?'in_progress':'not_started';
  const timestamp=complete?parts.map(s=>s.completed_at).filter(Boolean).sort().at(-1)??null:null;
  return {student:{...student,status:completion,completed_at:timestamp},eligible,parts:scores,result:{required,maximum,completed,status,score:status==='insufficient'?null:score,final,accuracy:score!==null&&status!=='insufficient'?Math.round(100*score/(completed*10)):null}};
 }).sort((x,y)=>x.student.display_name.localeCompare(y.student.display_name));
}
// Formula-like text in user-defined strings is escaped for spreadsheet safety; numeric values remain numeric.
function csvField(value){
 if(value===null||value===undefined)return '';
 let s=String(value);
 if(typeof value==='string'&&/^[\s\u0000-\u001f]*[=+@-]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export function practiceCSV(title,rows){
 const headers=['Student ID','Student number','Student name','Assignment title','Missions required','Missions completed','Final earned mark','Maximum possible mark','Accuracy percentage','Completion status','Evidence status','Completion timestamp','Recipient scope'];
 return '\uFEFF'+[headers,...rows.map(({student,result,eligible})=>[student.student_id,student.student_number,student.display_name,title,result.required,result.completed,result.final,result.maximum,result.accuracy,completionLabels[student.status]??student.status,evidenceLabels[result.status],student.completed_at,eligible?'Included':'Excluded / historical'])].map(row=>row.map(csvField).join(',')).join('\r\n')+'\r\n';
}
export function downloadPracticeCSV(title,rows,doc=document){
 const blob=new Blob([practiceCSV(title,rows)],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob),link=doc.createElement('a');
 link.href=url;link.download=title.replace(/[^\p{L}\p{N}_ -]/gu,'_').slice(0,100)+' - marks.csv';
 doc.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function combinedMarkup(assignments,rows){
 const maximum=assignments.reduce((n,a)=>n+a.mission_target*10,0),sum=practiceSummary(rows.filter(r=>r.eligible).map(r=>r.result),maximum);
 return '<div class="hw-page-tools"><div><h3>Combined formative practice marks /'+maximum+'</h3><p>'+assignments.map(a=>h(a.title)).join(' + ')+'</p><p>'+sum.verified+' verified final marks · '+sum.unverified+' not final'+(rows.some(r=>!r.eligible)?' · '+rows.filter(r=>!r.eligible).length+' historical/excluded':'')+(sum.average===null?'':' · Average '+sum.averageLabel+'/'+maximum+' ('+sum.percentage+'%)')+'</p></div><button type="button" class="button" data-hw-combined-export>Export combined marks (CSV)</button></div>'+
 '<div class="hw-mark-table-wrap"><table class="hw-table hw-combined-table"><thead><tr><th scope="col">Student</th>'+assignments.map(a=>'<th scope="col">'+h(a.title)+' (/'+a.mission_target*10+')</th>').join('')+'<th scope="col">Combined /'+maximum+'</th><th scope="col">Accuracy</th><th scope="col">Completion</th></tr></thead><tbody>'+rows.map(({student,parts,result,eligible})=>'<tr><th scope="row">'+h(student.display_name)+(!eligible?'<small>Outside combined recipient scope</small>':'')+'</th>'+parts.map(p=>'<td>'+markCell(p)+'</td>').join('')+'<td>'+markCell(result)+'</td><td>'+(result.accuracy===null?'—':result.accuracy+'%')+'</td><td>'+h(completionLabels[student.status]??student.status)+'</td></tr>').join('')+'</tbody></table></div>';
}
