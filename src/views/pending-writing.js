import { escapeHtml as e } from './html.js';
import { WRITING_APPS } from '../writing/submissions.js';
const date=value=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Shanghai',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',year:'numeric'});
const pendingState=new WeakMap();
const clipboardPen='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="8" y="3" width="8" height="4" rx="1.5"/><path d="M8 5H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M16 5h1a2 2 0 0 1 2 2v2M7 11h6M7 15h3M12 19l1-4 6-6a1.8 1.8 0 0 1 2.5 2.5l-6 6-3.5 1.5z"/></svg>';
const css=`
.hw-marking-queue,.hw-marking-notifications{background:#FFF9EF;border:1px solid #E5C58B;color:#103440}
.hw-marking-queue{border-radius:18px;padding:14px 18px;margin:14px 0}
.hw-marking-queue[hidden]{display:none}
.hw-marking-heading{display:flex;align-items:center;gap:12px;padding-bottom:12px}
.hw-marking-icon{display:grid;place-items:center;flex:0 0 44px;height:44px;border-radius:12px;background:#FCE9C7;color:#83550B}
.hw-marking-heading>div{flex:1;min-width:0}
.hw-marking-heading h2,.hw-marking-heading h3{font-size:1.17rem;font-weight:750;margin:0;color:#83550B;line-height:1.25}
.hw-marking-count{display:grid;place-items:center;min-width:38px;height:38px;box-sizing:border-box;background:#FCE9C7;color:#83550B;border-radius:10px;padding:0 9px;font-size:1.25rem;line-height:1;font-weight:750;font-variant-numeric:tabular-nums}
.hw-marking-heading p{margin:4px 0 0;color:#45616E;font-size:.84rem}
.hw-pending-list{margin:0;padding:0;list-style:none}
.hw-pending-row{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr) 144px auto;align-items:center;gap:14px;border-top:1px solid #EADBC3;padding:10px 0}
.hw-pending-row:last-child{padding-bottom:0}
.hw-pending-row>div,.hw-pending-meta{min-width:0;overflow-wrap:anywhere}
.hw-pending-row strong{display:block;font-size:.93rem;font-weight:750;color:#103440}
.hw-pending-row small,.hw-pending-meta{display:block;font-size:.8rem;color:#45616E;line-height:1.4}
.hw-mark-status{justify-self:start;font-size:.77rem;font-weight:650;color:#83550B;background:#FCE9C7;border-radius:6px;padding:5px 8px;white-space:nowrap}
.hw-mark-status.draft{color:#45616E;background:#f0f3f4}
.hw-mark-action{border:0;border-radius:8px;background:#087F83;color:#fff;padding:9px 13px;font:650 .84rem system-ui;cursor:pointer;white-space:nowrap}
.hw-mark-action:hover{background:#0e5f61}
.hw-mark-action:focus-visible,.hw-mark-more:focus-visible{outline:3px solid #2e73d6;outline-offset:2px}
.hw-mark-more{border:none;background:none;color:#087F83;font-weight:700;padding:8px 0 0;cursor:pointer}
.hw-marking-tile{color:#83550B;font-weight:700;font-size:.78rem}
.merit-dialog--writing{max-height:65vh;max-height:65dvh;overflow:auto;overscroll-behavior:contain}
.hw-marking-notifications{border-radius:12px;padding:10px 12px;margin:0 0 10px}
.hw-marking-notifications .hw-marking-heading{gap:9px;padding-bottom:10px}
.hw-marking-notifications .hw-marking-icon{flex-basis:34px;height:34px;border-radius:9px}
.hw-marking-notifications .hw-marking-icon svg{width:20px;height:20px}
.hw-marking-notifications .hw-marking-heading h3{font-size:1rem}
.hw-marking-notifications .hw-marking-count{min-width:32px;height:32px;font-size:1.1rem;border-radius:8px}
.hw-marking-notifications .hw-pending-row{grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;padding:7px 0}
.hw-marking-notifications .hw-pending-meta{grid-column:1;font-size:.76rem}
.hw-marking-notifications .hw-mark-action{grid-column:2;grid-row:1/3;padding:7px 10px}
.hw-marking-notifications .hw-mark-more{display:block;width:100%;border-top:1px solid #EADBC3;margin-top:5px;padding:8px 0 2px;text-align:center;font-size:.84rem}
.hw-marking-notifications .hw-pending-draft{font-weight:700;color:#45616E}
/* Homepage preview only: retain the approved notification popup styles above. */
.hw-marking-queue{padding:10px 16px}
.hw-marking-queue .hw-marking-heading{gap:10px;padding-bottom:8px}
.hw-marking-queue .hw-marking-icon{flex-basis:36px;height:36px;border-radius:10px}
.hw-marking-queue .hw-marking-icon svg{width:21px;height:21px}
.hw-marking-queue .hw-marking-count{min-width:34px;height:34px;font-size:1.1rem}
.hw-marking-queue .hw-pending-row{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) auto;gap:10px;padding:5px 0}
.hw-marking-queue .hw-pending-row:last-child{padding-bottom:0}
.hw-marking-queue .hw-mark-action{padding:7px 11px}
.hw-marking-queue .hw-pending-draft{font-weight:700;color:#45616E}
.hw-marking-queue .hw-marking-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border-top:1px solid #EADBC3;margin-top:2px;padding-top:4px}
.hw-marking-queue .hw-marking-footer small{font-size:.78rem;color:#45616E}
.hw-marking-queue .hw-marking-footer .hw-mark-more{margin-left:auto;padding:6px 0;font-size:.84rem}
@media(max-width:720px){.hw-marking-queue .hw-pending-row{grid-template-columns:minmax(0,1fr) auto;gap:3px 8px}.hw-marking-queue .hw-mark-action{grid-column:2;grid-row:1/3}.hw-marking-queue .hw-pending-meta{grid-column:1}}
.hw-marking-error,.hw-marking-notifications>p{font-size:.86rem;color:#45616E;margin:0}
.hw-marking-error button{margin-left:8px}
@media(max-width:720px){.hw-pending-row{grid-template-columns:minmax(0,1fr) auto;gap:6px}.hw-mark-status{grid-column:1}.hw-mark-action{grid-column:2;grid-row:1/4}.hw-pending-meta{grid-column:1}.hw-marking-queue{padding:12px}}
`;
function heading(n,notification=false){
 const tag=notification?'h3':'h2',title=notification?'Writing awaiting marking':'Awaiting marking';
 const countText=n+' writing submission'+(n===1?' requires':'s require')+' your attention';
 return '<div class="hw-marking-heading"><span class="hw-marking-icon">'+clipboardPen+'</span><div><'+tag+'>'+title+'</'+tag+'>'+(notification?'':'<p>'+e(countText)+'</p>')+'</div><span class="hw-marking-count" aria-label="'+e(n+' pending writing submission'+(n===1?'':'s'))+'">'+n+'</span></div>';
}
function install(doc){if(doc.querySelector('#hw-marking-style'))return;const style=doc.createElement('style');style.id='hw-marking-style';style.textContent=css;doc.head.append(style);}
const row=(r,compact=false)=>'<li class="hw-pending-row"><div><strong>'+e(r.display_name)+'</strong><small>'+e(r.class_name)+' · '+e(WRITING_APPS[r.app_key])+'</small></div><span class="hw-pending-meta">'+e(date(r.submitted_at))+' · '+e(r.word_count)+' words'+(compact&&r.draft_saved?' · <span class="hw-pending-draft">Draft saved</span>':'')+'</span>'+(compact?'':'<span class="hw-mark-status'+(r.draft_saved?' draft':'')+'">'+(r.draft_saved?'Draft saved':'Awaiting marking')+'</span>')+'<button class="hw-mark-action" type="button" data-action="mark-writing" data-submission-id="'+e(r.submission_id)+'">Mark writing →</button></li>';
function more(n){return `<div class="hw-marking-footer">${n>3?`<small>Showing 3 of ${n} submissions</small>`:''}<button type="button" class="hw-mark-more" data-action="writing-activity" data-writing-filter="awaiting-marking">View all ${n} submission${n===1?'':'s'} →</button></div>`;}
export function setPendingWriting(root,state){
 pendingState.set(root,state);paintPendingWriting(root);
}
export function getPendingWriting(root){return pendingState.get(root)??null;}
export function paintPendingWriting(root){
 const state=pendingState.get(root),panel=root.querySelector('[data-pending-writing]');if(!panel||!state)return;
 install(root.ownerDocument);
 const {rows=[],status}=state,ready=status==='ready',n=rows.length;
 panel.hidden=ready&&!n;
 panel.innerHTML=ready?(n?heading(n)+'<ul class="hw-pending-list">'+rows.slice(0,3).map(r=>row(r,true)).join('')+'</ul>'+more(n):''):status==='loading'?'<p class="hw-marking-error" role="status">Checking pending writing…</p>':'<p class="hw-marking-error" role="alert">Pending writing could not be loaded. <button class="button" type="button" data-action="pending-writing-retry">Try again</button></p>';
 const tile=root.querySelector('[data-pending-writing-tile]');
 if(tile){tile.hidden=!ready||!n;tile.textContent=n+' awaiting marking';}
 const bell=root.querySelector('[data-merit-bell]'),dialog=root.querySelector('[data-merit-dialog]');
 if(!bell||!dialog)return;
 const existing=bell.querySelector('.home-merit-bell__count');const old=Number(bell.dataset.meritCount??0),total=old+(ready?n:0);
 if(total){let count=existing;if(!count){count=root.ownerDocument.createElement('span');count.className='home-merit-bell__count';count.setAttribute('aria-hidden','true');bell.append(count);}count.textContent=total>99?'99+':String(total);}else existing?.remove();
 bell.setAttribute('aria-label','Notifications'+(total?' · '+total+' pending':'')+(!ready?' · writing status unavailable':''));
 bell.title='Notifications';
 dialog.querySelector('[data-pending-writing-notifications]')?.remove();
 const section=root.ownerDocument.createElement('section');section.dataset.pendingWritingNotifications='';section.className='hw-marking-notifications';
 const hasWriting=ready&&n>0,hadWriting=dialog.classList.contains('merit-dialog--writing');
 dialog.classList.toggle('merit-dialog--writing',hasWriting);
 // Start a capped writing dialog at its heading rather than auto-scrolling to the footer.
 const title=dialog.querySelector('#merit-dialog-title'),dismiss=dialog.querySelector('[data-merit-dismiss]');
 if(hasWriting){title?.setAttribute('tabindex','-1');title?.setAttribute('autofocus','');dismiss?.removeAttribute('autofocus');}
 else{title?.removeAttribute('tabindex');title?.removeAttribute('autofocus');dismiss?.setAttribute('autofocus','');}
 if(hasWriting){
   section.innerHTML=heading(n,true)+'<ul class="hw-pending-list">'+rows.slice(0,3).map(r=>row(r,true)).join('')+'</ul>'+(n>3?'<button type="button" class="hw-mark-more" data-pending-writing-view-all data-action="writing-activity" data-writing-filter="awaiting-marking">View all '+n+' submissions →</button>':'');

 }
 else if(!ready)section.innerHTML='<p role="status">'+(status==='loading'?'Checking pending writing…':'Writing status unavailable. Reopen the homepage or retry.')+'</p>';
 if(section.childNodes.length){
   const merits=dialog.querySelector('[data-merit-notification-section]');
   if(ready&&n&&merits)merits.before(section);
   else if(merits)merits.after(section);
   else dialog.querySelector('.merit-dialog__actions')?.before(section);
   if(hasWriting&&!hadWriting&&dialog.open){title?.focus({preventScroll:true});dialog.scrollTop=0;}
 }
}
