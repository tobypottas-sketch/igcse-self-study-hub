import {escapeHtml as e} from './html.js';
const states=new WeakMap();
const categoryNames={all:'All notifications',writing:'Writing',homework:'Homework',merits:'Merits'};
const icon={all:'◉',writing:'✎',homework:'✓',merits:'★'};
const date=value=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
export function groupHomeworkUpdates(rows){
  const groups=new Map();
  for(const row of rows){
    const key=row.assignment_id;
    if(!groups.has(key))groups.set(key,{assignmentId:key,title:row.title,className:row.class_name,rows:[]});
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].map(g=>({...g,rows:g.rows.sort((a,b)=>Date.parse(b.completed_at)-Date.parse(a.completed_at))}));
}
export function notificationState(root,actor){
  let state=states.get(root);
  if(!state||actor!==undefined&&state.actor!==actor){
    state={actor,category:'all',homework:{status:'loading',rows:[],count:0},writing:{status:'loading',rows:[]},expanded:new Set()};
    states.set(root,state);
  }
  return state;
}
export function resetTeacherNotifications(root){states.delete(root);}
export function setHomeworkUpdates(root,actor,homework){
  notificationState(root,actor).homework=homework;paintTeacherNotifications(root);
}
export function setWritingUpdates(root,writing){notificationState(root).writing=writing;paintTeacherNotifications(root);}
export function notificationNav(){
  return '<nav class="tn-nav" aria-label="Notification categories">'+Object.entries(categoryNames).map(([key,label])=>`<button type="button" data-tn-category="${key}" aria-pressed="${key==='all'}"><span class="tn-nav-icon tn-${key}" aria-hidden="true">${icon[key]}</span><span>${label}</span><strong data-tn-count="${key}">—</strong></button>`).join('')+'</nav>';
}
export function selectNotificationCategory(root,category='all'){
  if(!Object.hasOwn(categoryNames,category))return;
  const state=notificationState(root);state.category=category;paintTeacherNotifications(root);
  const feed=root.querySelector('[data-tn-feed]');if(feed)feed.scrollTop=0;
}
export function openTeacherNotifications(root,category='all'){
  const dialog=root.querySelector('[data-merit-dialog]');if(!dialog)return;
  selectNotificationCategory(root,category);
  if(!dialog.open)dialog.showModal();
}
export function bindNotificationCentre(root,actor){
  const state=notificationState(root,actor),dialog=root.querySelector('[data-merit-dialog]');
  if(!dialog?.querySelectorAll)return;
  dialog.addEventListener('click',event=>{
    const tab=event.target.closest('[data-tn-category]');
    if(tab){selectNotificationCategory(root,tab.dataset.tnCategory);return;}
    if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}
  });
  dialog.addEventListener('toggle',event=>{
    const detail=event.target.closest?.('[data-tn-group]');if(detail){if(detail.open)state.expanded.add(detail.dataset.tnGroup);else state.expanded.delete(detail.dataset.tnGroup);}
  },true);
  paintTeacherNotifications(root);
}
export function paintTeacherNotifications(root){
  const dialog=root.querySelector?.('[data-merit-dialog]'),bell=root.querySelector?.('[data-merit-bell]');
  if(!dialog?.querySelectorAll||!bell||!dialog.querySelector('[data-tn-feed]'))return;
  const state=notificationState(root),hw=state.homework,w=state.writing;
  const merits=Number(bell.dataset.meritCount??0),writing=w.status==='ready'?w.rows.length:0,homework=hw.status==='ready'?hw.count:hw.count??0,total=merits+writing+homework;
  const counts={all:total,writing,homework,merits};
  for(const [key,count] of Object.entries(counts)){
    const el=dialog.querySelector('[data-tn-count="'+key+'"]');if(el)el.textContent=key==='homework'&&hw.status!=='ready'||key==='writing'&&w.status!=='ready'?'—':String(count);
    dialog.querySelector('[data-tn-category="'+key+'"]')?.setAttribute('aria-pressed',String(key===state.category));
  }
  let badge=bell.querySelector('.home-merit-bell__count');
  if(total){if(!badge){badge=root.ownerDocument.createElement('span');badge.className='home-merit-bell__count';badge.setAttribute('aria-hidden','true');bell.append(badge);}badge.textContent=String(total);}else badge?.remove();
  bell.setAttribute('aria-label','Notifications'+(total?' · '+total+' pending':'')+(hw.status==='error'?' · homework updates unavailable':''));
  const panel=dialog.querySelector('[data-tn-homework]');
  const rows=hw.rows??[];
  const groups=groupHomeworkUpdates(rows);
  if(panel){
    panel.innerHTML=hw.status==='loading'?'<p role="status">Loading homework updates…</p>':hw.status==='error'?'<p role="alert">Homework updates unavailable. <button class="button" data-action="tn-refresh">Retry</button></p>':groups.length?`<header class="tn-section-head"><h3>Homework updates</h3><button class="button" data-action="tn-ack-all" ${hw.busy?'disabled':''}>Mark updates as read</button></header>${hw.count>rows.length?`<p class="tn-note">Showing ${rows.length} of ${hw.count} unread updates. Acknowledge this batch to see more.</p>`:''}${groups.map(g=>`<article class="tn-homework-row"><div class="tn-row-icon tn-homework" aria-hidden="true">✓</div><div class="tn-row-body"><strong>${e(g.title)}</strong><small>${e(g.className)} · ${g.rows.length} new completion${g.rows.length===1?'':'s'}</small><small>Latest: ${e(date(g.rows[0].completed_at))}</small><details data-tn-group="${e(g.assignmentId)}" ${state.expanded.has(g.assignmentId)?'open':''}><summary>Students (${g.rows.length})</summary><ul>${g.rows.map(r=>`<li><span>${e(r.display_name)} <small>${e(date(r.completed_at))}</small></span><button class="button" data-action="tn-ack-one" data-homework-id="${e(r.assignment_id)}" data-student-id="${e(r.student_id)}" ${hw.busy?'disabled':''}>Mark read</button></li>`).join('')}</ul><button class="button" data-action="tn-ack-group" data-homework-id="${e(g.assignmentId)}" ${hw.busy?'disabled':''}>Mark group read</button></details></div><span class="tn-unread" aria-label="Unread"></span><button class="button" data-action="homework-centre" data-notification-homework="true" data-homework-id="${e(g.assignmentId)}">View assignment →</button></article>`).join('')}`:'<header class="tn-section-head"><h3>Homework updates</h3></header><p class="tn-empty">No unread homework updates.</p>';
    if(hw.message)panel.insertAdjacentHTML('afterbegin','<p role="status">'+e(hw.message)+'</p>');
  }
  for(const [key,selector] of Object.entries({writing:'[data-pending-writing-notifications]',homework:'[data-tn-homework]',merits:'[data-merit-notification-section]'})){
    const section=dialog.querySelector(selector);if(section)section.hidden=state.category!=='all'&&state.category!==key;
  }
  const actions=dialog.querySelector('[data-tn-merit-actions]');if(actions)actions.hidden=state.category!=='all'&&state.category!=='merits';
  const empty=dialog.querySelector('[data-tn-empty]');if(empty)empty.hidden=!(state.category==='all'&&total===0&&w.status==='ready'&&hw.status==='ready');
}
export function homeworkAcknowledgementRows(root,action,target){
  const rows=notificationState(root).homework.rows??[];
  return rows.filter(r=>action==='tn-ack-all'||r.assignment_id===target.dataset.homeworkId&&(action==='tn-ack-group'||r.student_id===target.dataset.studentId)).map(r=>({assignment_id:r.assignment_id,student_id:r.student_id}));
}
