import { openWritingActivity } from '../writing/teacher-report.js';
import { mountStudentFeedback } from '../assessor/student-feedback.js';
import { FeedbackError } from '../assessor/student-client.js?v=review-score-notes-v1';
import { renderReleasedFeedback } from '../writing/formative-feedback.js';
export const fixtureTask='Write an email to a friend about a new school club. Explain why you joined, describe an activity you enjoyed, and invite your friend to try it. Write 120–160 words.';
export const fixtureResponse='Hi Jamie,\n\nHow are you? I wanted to tell you about the photography club I joined last week. I decided to join because I love taking pictures and wanted to meet people who enjoy the same hobby.\n\nOn Thursday we visited the school garden and learnt how to take photographs in natural light. My favourite part was trying different angles to make ordinary flowers look really interesting. Our teacher explained how to use shadows, which made a huge difference to my pictures.\n\nI think you would enjoy the club too, especially because you always take great photos on our trips. Why don’t you come along next Thursday? We meet in the art room after school and you can borrow a camera if you need one.\n\nLet me know what you think!\nAlex';
export function createWritingSandbox(now=Date.now()){
 const day=new Date(now-3600000).toISOString(), started=new Date(now-90*86400000).toISOString();
 const classes=[{id:'synthetic-class-1',class_name:'G9 ESL 1 · Sample'},{id:'synthetic-class-2',class_name:'G9 ESL 2 · Sample'}];
 const students=['Alex Morgan','Bea Park','Charlie Quinn','Drew Lin','Ellis Fox'].map((display_name,i)=>({id:'synthetic-student-'+i,display_name}));
 const members=students.map((s,i)=>({student_id:s.id,class_id:classes[i===4?0:1].id,started_at:started}));
 const entry=(id,app_key,task,response,submitted_at=day)=>({id,student_id:students[0].id,app_key,task,response,submitted_at});
 const submissions=[entry('sample-email-1','email_writing',fixtureTask,fixtureResponse),entry('sample-email-2','email_writing',fixtureTask,'Hi Jamie,\n\nI joined the club because I enjoy photography. Why not come along next Thursday?',new Date(now-7200000).toISOString()),entry('sample-review-1','review_writing','Write a review of a museum for your school magazine.','The science museum was fascinating. I recommend its interactive exhibits.'),entry('sample-essay-1','essay_writing','Should schools offer more outdoor activities? Explain your views.','Outdoor activities support learning and help students build confidence.')];
 const tables={classes,profiles:students,student_class_memberships:members,student_writing_submissions:submissions};
 const requests=[];
 const client={from(table){if(!Object.hasOwn(tables,table))throw new Error('Synthetic read only');let rows=[...tables[table]];const q={select(){return q;},eq(k,v){if(k!=='active'&&k!=='role')rows=rows.filter(r=>r[k]===v);return q;},is(){return q;},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return q;},gte(k,v){rows=rows.filter(r=>r[k]>=v);return q;},lt(k,v){rows=rows.filter(r=>r[k]<v);return q;},order(){return q;},async range(a,b){if(table==='student_writing_submissions')requests.push(rows.map(s=>s.id));return {data:rows.slice(a,b+1),error:null};}};return q;}};
 const marks=new Map();
 const assessment={get:id=>marks.get(id),async save(id,value){if(!submissions.some(s=>s.id===id))throw new Error('Unknown synthetic submission');const result={...value,releasedAt:value.released?new Date().toISOString():null};marks.set(id,result);return result;}};
 const feedbackFor=studentId=>submissions.filter(s=>s.student_id===studentId&&marks.get(s.id)?.released).map(s=>({submission:s,assessment:marks.get(s.id)}));
 return {client,assessment,feedbackFor,classes,students,submissions,requests,context:{classId:classes[1].id,appKey:'email_writing',period:{start:now-7*86400000,end:now+1,asOf:now}}};
}
export function mountWritingWorkflowSandbox(root,{onBack}){
 const fixture=createWritingSandbox();let ai=null;
 const menu=()=>{ai?.dispose();ai=null;root.innerHTML='<section class="shell wa-page wa-classroom"><header class="wa-hero"><div><h1>Writing workflow sandbox</h1><p>Synthetic submissions only · session-only marks · no inference or production writes</p></div><button class="wa-back" data-close>Back to Sandbox</button></header><section class="wa-panel"><div class="wa-category-tabs"><button class="wa-primary" data-teacher>Teacher writing review</button><button data-student>Student feedback</button><button data-cooldown>AI cooldown</button><button data-unavailable>AI unavailable</button></div><div data-demo></div></section></section>';
 root.querySelector('[data-close]').onclick=onBack;
 root.querySelector('[data-teacher]').onclick=()=>openWritingActivity(root,fixture.client,{context:fixture.context,syntheticAssessment:fixture.assessment,onBack:menu});
 const host=root.querySelector('[data-demo]');
 root.querySelector('[data-student]').onclick=()=>{ai?.dispose();ai=null;const feedback=fixture.feedbackFor(fixture.students[0].id);host.innerHTML='<h2>My teacher feedback</h2><div data-feedback></div>';renderReleasedFeedback(host.querySelector('[data-feedback]'),feedback.map(({submission,assessment:a})=>({student_writing_submissions:submission,content:a.content,language:a.language,total:a.total,strengths:a.strengths,priorities:a.priorities,next_steps:a.nextSteps,annotations:a.annotations??[]})));};
 const showAI=code=>{ai?.dispose();host.replaceChildren();ai=mountStudentFeedback(host,{app:'email',getTask:()=>fixtureTask,getResponse:()=>fixtureResponse,getClient:()=>null,request:async()=>{throw new FeedbackError(code==='rate_too_soon'?'Please wait before asking again.':'AI service unavailable. Your writing is still here.',code,code==='rate_too_soon'?45:0);}});};
 root.querySelector('[data-cooldown]').onclick=()=>showAI('rate_too_soon');root.querySelector('[data-unavailable]').onclick=()=>showAI('unavailable');
 };menu();return fixture;
}
