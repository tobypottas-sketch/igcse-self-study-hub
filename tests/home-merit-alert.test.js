import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHomeModel, renderHome, resetMeritPopup, meritEarnedLabel } from '../src/views/home.js';

const apps = [
  { app_key:'vocabulary', display_name:'Vocabulary Builder', launch_url:'https://example.com/vocabulary', enabled:true }
];

test('teacher home model exposes pending merit alerts from activity dashboard', () => {
  const profile = { display_name:'Teacher', role:'teacher' };
  const activityDashboard = {
    pendingMerits:3,
    students:[
      { studentId:'s1', displayName:'Amina K.', className:'Grade 9 ESL', pendingMerits:2, pendingMeritNumbers:[1,2] },
      { studentId:'s2', displayName:'Leo M.', className:'Grade 9 ESL', pendingMerits:0, pendingMeritNumbers:[] },
      { studentId:'s3', displayName:'Sora T.', className:'Grade 10 ESL', pendingMerits:1, pendingMeritNumbers:[1] }
    ]
  };

  const model = buildHomeModel(profile, apps, activityDashboard);

  assert.equal(model.pendingMerits, 3);
  assert.deepEqual(model.meritAlerts, [
    { studentId:'s1', displayName:'Amina K.', className:'Grade 9 ESL', meritNumbers:[1,2] },
    { studentId:'s3', displayName:'Sora T.', className:'Grade 10 ESL', meritNumbers:[1] }
  ]);
});

test('student home model does not expose teacher merit alerts', () => {
  const profile = { display_name:'Student', role:'student' };
  const activityDashboard = {
    pendingMerits:1,
    students:[{ studentId:'s1', displayName:'Amina K.', className:'Grade 9 ESL', pendingMerits:1, pendingMeritNumbers:[1] }]
  };

  const model = buildHomeModel(profile, apps, activityDashboard);

  assert.equal(model.pendingMerits, 0);
  assert.deepEqual(model.meritAlerts, []);
});

test('pending merits open a staff dialog once per session, without awarding them', () => {
  resetMeritPopup();
  let opens = 0, closes = 0, dismiss;
  const dialog = { showModal(){ opens++; }, close(){ closes++; }, querySelector(){ return { addEventListener(type, handler){ dismiss=handler; } }; } };
  const root = { innerHTML:'', querySelector(selector){ return selector === '[data-merit-dialog]' ? dialog : null; }, querySelectorAll(){ return []; } };
  const profile = { id:'staff', display_name:'Teacher', role:'teacher', active:true };
  const dashboard = { pendingMerits:1, students:[{ studentId:'s1', displayName:'Amina K.', className:'Grade 9 ESL', pendingMerits:1, pendingMeritNumbers:[1] }] };
  renderHome(root, profile, apps, dashboard);
  assert.equal(opens,1);
  assert.match(root.innerHTML,/1 merit ready to award/);
  assert.match(root.innerHTML,/data-action="teacher-notifications" data-notification-category="merits"[^>]*>Review merits/);
  dismiss();
  assert.equal(closes,1);
  renderHome(root, profile, apps, dashboard);
  assert.equal(opens,1);
  resetMeritPopup();
  renderHome(root, profile, apps, dashboard);
  assert.equal(opens,2);
  renderHome(root, { ...profile, role:'student' }, apps, dashboard);
  assert.equal(opens,2);
  assert.doesNotMatch(root.innerHTML,/data-merit-dialog/);
  renderHome(root, profile, apps, { pendingMerits:0, students:[] });
  assert.equal(opens,2);
  assert.match(root.innerHTML,/No outstanding merits/);
  assert.match(root.innerHTML,/data-tn-category="all"/);
  assert.doesNotMatch(root.innerHTML,/home-merit-bell__count/);
});

test('staff bell reopens dismissed dialog and shows empty state without a zero badge', () => {
  resetMeritPopup();
  let opens=0, click, dismiss;
  const dialog={open:false,showModal(){this.open=true;opens++;},close(){this.open=false;},querySelector(){return {addEventListener(_,fn){dismiss=fn;}};}};
  const bell={addEventListener(_,fn){click=fn;}};
  const root={innerHTML:'',querySelector(selector){return selector==='[data-merit-dialog]'?dialog:selector==='[data-merit-bell]'?bell:null;},querySelectorAll(){return [];}};
  const profile={id:'staff',display_name:'Teacher',role:'teacher',active:true};
  const dashboard={pendingMerits:1,students:[{studentId:'s1',displayName:'Amina K.',className:'Grade 9 ESL',pendingMerits:1,pendingMeritNumbers:[1]}]};
  renderHome(root,profile,apps,dashboard);
  assert.equal(opens,1);
  assert.match(root.innerHTML,/home-account-controls[\s\S]*data-merit-bell[\s\S]*home-logout/);
  assert.match(root.innerHTML,/home-merit-bell__count/);
  dismiss();click();assert.equal(opens,2);
  dismiss();renderHome(root,profile,apps,{pendingMerits:0,students:[]});
  assert.equal(opens,2);
  assert.doesNotMatch(root.innerHTML,/home-merit-bell__count/);
  click();assert.equal(opens,3);
  assert.match(root.innerHTML,/No outstanding merits/);
  assert.match(root.innerHTML,/data-tn-category="all"/);
  dismiss();renderHome(root,{...profile,role:'student'},apps,dashboard);
  assert.doesNotMatch(root.innerHTML,/data-merit-bell|data-merit-dialog/);
});

test('returning to home with newly pending merits does not interrupt the teacher', () => {
  resetMeritPopup();
  let opens=0;
  const dialog={showModal(){opens++;},close(){},querySelector(){return {addEventListener(){}};}};
  const root={innerHTML:'',querySelector(selector){return selector==='[data-merit-dialog]'?dialog:null;},querySelectorAll(){return [];}};
  const profile={id:'staff',display_name:'Teacher',role:'teacher',active:true};
  const dashboard={pendingMerits:1,students:[{studentId:'s1',displayName:'Synthetic Student',className:'Class 1',pendingMerits:1,pendingMeritNumbers:[1]}]};
  renderHome(root,profile,apps,dashboard,{autoOpenMerits:false});
  assert.equal(opens,0);
  assert.match(root.innerHTML,/home-merit-bell__count/);
});

test('compact merit markup retains live counts and accessible actions',()=>{const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};const profile={id:'staff',display_name:'Teacher',role:'teacher',active:true};renderHome(root,profile,apps,{pendingMerits:34,students:[{studentId:'s1',displayName:'Fixture',className:'Class 1',pendingMerits:34,pendingMeritNumbers:Array.from({length:34},(_,i)=>i+1)}]});assert.doesNotMatch(root.innerHTML,/merit-rosette-gradient/);assert.match(root.innerHTML,/34 merits ready to award/);assert.match(root.innerHTML,/data-merit-dismiss/);assert.match(root.innerHTML,/data-action="teacher-notifications" data-notification-category="merits"[^>]*>Review merits/);renderHome(root,profile,apps,{pendingMerits:0,students:[]});assert.doesNotMatch(root.innerHTML,/merit-dialog--celebration/);});

test('staff home separates classroom tools from learning library without exposing them to students',()=>{const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};const profile={id:'staff',display_name:'Teacher',role:'teacher',active:true};renderHome(root,profile,apps,{pendingMerits:0,students:[]});assert.match(root.innerHTML,/shell--staff-home/);assert.match(root.innerHTML,/Your classroom/);assert.match(root.innerHTML,/Explore learning apps/);assert.match(root.innerHTML,/data-action="writing-assessor"/);assert.doesNotMatch(root.innerHTML,/data-action="admin"/);renderHome(root,{...profile,role:'student'},apps);assert.doesNotMatch(root.innerHTML,/home-workspace-tile/);assert.match(root.innerHTML,/Choose a skill/);});

test('compact staff header shows assigned class count and personal merits without duplicate banner',()=>{const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};const profile={id:'staff',display_name:'Teacher',role:'admin',active:true};renderHome(root,profile,apps,{assignedClassCount:4,pendingMerits:12,students:[]});assert.match(root.innerHTML,/data-home-classroom/);assert.match(root.innerHTML,/<strong>4<\/strong><small>My classes/);assert.match(root.innerHTML,/<strong>12<\/strong><small>Pending merits/);assert.match(root.innerHTML,/home-account-menu/);assert.doesNotMatch(root.innerHTML,/data-merit-banner|Your activity is linked securely/);renderHome(root,profile,apps,null);assert.match(root.innerHTML,/<strong>—<\/strong><small>Pending merits/);renderHome(root,{...profile,role:'student'},apps);assert.doesNotMatch(root.innerHTML,/data-home-classroom|home-account-menu/);assert.match(root.innerHTML,/Your activity is linked securely/);});

test('merit popup groups classes naturally and sorts students with class subtotals', () => {
  const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};
  const profile={id:'staff',display_name:'Teacher',role:'teacher',active:true};
  const student=(studentId,displayName,className,n)=>({studentId,displayName,className,pendingMerits:n,pendingMeritNumbers:Array.from({length:n},(_,i)=>i+1)});
  renderHome(root,profile,apps,{pendingMerits:7,students:[
    student('1','Zara','G9 ESL 4',2),student('2','Chris','G11 ESL 2',1),
    student('3','Amina','G9 ESL 4',3),student('4','Ben','G9 ESL 10',1),
    student('5','No merits','G9 ESL 4',0)
  ]});
  const list=root.innerHTML.match(/<ul class="merit-dialog__list">([\s\S]*?)<\/ul>/)[1];
  assert.match(list,/G9 ESL 4<\/strong><span>5 merits<\/span>/);
  assert.match(list,/G11 ESL 2<\/strong><span>1 merit<\/span>/);
  assert.ok(list.indexOf('G9 ESL 4')<list.indexOf('Amina'));
  assert.ok(list.indexOf('Amina')<list.indexOf('Zara'));
  assert.ok(list.indexOf('Zara')<list.indexOf('G9 ESL 10'));
  assert.ok(list.indexOf('G9 ESL 10')<list.indexOf('G11 ESL 2'));
  assert.equal(list.match(/G9 ESL 4/g).length,1);
  assert.doesNotMatch(list,/No merits/);
});


test('popup clear binds exact displayed merit numbers and excludes unearned rows',()=>{
 const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};
 renderHome(root,{id:'staff',role:'teacher',active:true},apps,{pendingMerits:2,students:[{studentId:'s1',displayName:'Fixture',className:'Class',pendingMerits:2,pendingMeritNumbers:[2,4]},{studentId:'s2',displayName:'None',className:'Class',pendingMerits:0,pendingMeritNumbers:[]}]});
 assert.match(root.innerHTML,/data-action="merit-popup-clear" data-student-id="s1" data-merit-numbers="\[2,4\]"/);
 assert.doesNotMatch(root.innerHTML,/data-action="merit-popup-clear" data-student-id="s2"/);
});

test('bulk clear displays outstanding count and is absent when caught up',()=>{
 const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};
 const profile={id:'staff',role:'teacher',active:true};
 renderHome(root,profile,apps,{pendingMerits:3,students:[{studentId:'s1',displayName:'Fixture',className:'Class',pendingMerits:3,pendingMeritNumbers:[1,2,3]}]});
 assert.match(root.innerHTML,/data-action="merit-popup-clear-all">Mark all awarded \(3\)/);
 renderHome(root,profile,apps,{pendingMerits:0,students:[]});
 assert.doesNotMatch(root.innerHTML,/data-action="merit-popup-clear-all"/);
});


test('merit popup sends one exact server selection and rejects changed authentication', async()=>{
 const {markMeritsAwardedBatch}=await import('../src/admin/activity-data.js');
 const calls=[];
 const client={functions:{invoke:async(name,{body})=>{
  calls.push({name,body});
  return body.expectedActorId==='staff' ? {data:{ok:true,recordedCount:body.entries.length}} : {error:new Error('Authentication changed')};
 }}};
 const entries=Array.from({length:64},(_,i)=>({studentId:'s'+(i%8),number:i+1}));
 await markMeritsAwardedBatch(client,[...entries,entries[0]],'staff');
 assert.deepEqual(calls,[{name:'vocabulary-merit-atomic',body:{expectedActorId:'staff',entries}}]);
 await assert.rejects(markMeritsAwardedBatch(client,entries,'other'),/could not be confirmed/);
});

test('earning labels use China midnight, actual ledger times and honest unknowns',()=>{
 const now=new Date('2026-12-11T00:00:00Z');
 assert.equal(meritEarnedLabel({earnedAt:'2026-12-10T17:42:00Z',source:'earned'},now),'Earned today, 01:42');
 assert.equal(meritEarnedLabel({earnedAt:'2026-12-10T08:25:00Z',source:'earned'},now),'Earned yesterday, 16:25');
 assert.equal(meritEarnedLabel({earnedAt:'2026-12-08T06:30:00Z',source:'earned'},now),'Earned 8 Dec, 14:30');
 assert.equal(meritEarnedLabel({earnedAt:'2026-12-08T06:30:00Z',source:'reconciled'},now),'Reconciled 8 Dec, 14:30');
 assert.equal(meritEarnedLabel({earnedAt:null},now),'Earning time unavailable');
});
test('merit popup only shows pending earning dates, with expandable multiple entries',()=>{
 const root={innerHTML:'',querySelector(){return null;},querySelectorAll(){return [];}};
 renderHome(root,{id:'staff',role:'teacher',active:true},apps,{pendingMerits:2,students:[{studentId:'s1',displayName:'Fixture',className:'Class',pendingMerits:2,pendingMeritNumbers:[2,4],pendingMeritEarnings:[{number:1,earnedAt:'2020-01-01T00:00:00Z',source:'earned'},{number:2,earnedAt:'2026-12-08T06:30:00Z',source:'earned'},{number:4,earnedAt:null,source:'unknown'}]}]});
 assert.match(root.innerHTML,/<details class="merit-dialog__earned"><summary>Earning dates \(2\)/);
 assert.match(root.innerHTML,/Earning time unavailable/);
 assert.doesNotMatch(root.innerHTML,/1 Jan 2020/);
});
