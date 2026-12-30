import { escapeHtml as e } from './html.js';
import { WRITING_APPS } from '../writing/submissions.js';
const date=value=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Shanghai',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',year:'numeric'});
const pendingState=new WeakMap();
const css=`
.hw-marking-queue{background:#fff;border:1px solid #dce6e8;border-radius:18px;padding:16px 18px;margin:14px 0;color:#103440;box-shadow:0 2px 12px #153b4808}
.hw-marking-queue[hidden]{display:none}.hw-marking-heading{display:flex;align-items:center;gap:10px;margin-bottom:8px}.hw-marking-heading h2{font-size:1.17rem;font-weight:750;margin:0}.hw-marking-count{background:#fff0d2;color:#83550b;border-radius:999px;padding:4px 9px;font-size:.8rem;font-weight:750}.hw-marking-heading p{margin:3px 0 0;color:#45616e;font-size:.84rem}.hw-pending-list{margin:0;padding:0;list-style:none}.hw-pending-row{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr) auto auto;align-items:center;gap:14px;border-top:1px solid #dce6e8;padding:9px 0}.hw-pending-row strong{display:block;font-size:.93rem;font-weight:750}.hw-pending-row small,.hw-pending-meta{display:block;font-size:.8rem;color:#45616e;line-height:1.4}.hw-mark-status{font-size:.77rem;font-weight:650;color:#83550b;background:#fff0d2;border-radius:6px;padding:5px 8px;white-space:nowrap}.hw-mark-status.draft{color:#45616e;background:#f4f6f7}.hw-mark-action{border:0;border-radius:8px;background:#087f83;color:#fff;padding:9px 13px;font:650 .84rem system-ui;cursor:pointer;white-space:nowrap}.hw-mark-action:hover{background:#0e5f61}.hw-mark-action:focus-visible,.hw-mark-more:focus-visible{outline:3px solid #2e73d6;outline-offset:2px}.hw-mark-more{border:none;background:none;color:#087f83;font-weight:700;padding:8px 0 0;cursor:pointer}.hw-marking-tile{color:#83550b;font-weight:700;font-size:.78rem}.hw-marking-notifications{border-top:1px solid #dce6e8;padding-top:12px;margin:12px 0}.hw-marking-notifications h3{margin:0 0 8px;font-size:1rem}.hw-marking-notifications .hw-pending-row{grid-template-columns:minmax(0,1fr) auto;gap:6px}.hw-marking-notifications .hw-pending-meta,.hw-marking-notifications .hw-mark-status{grid-column:1}.hw-marking-notifications .hw-mark-action{grid-column:2;grid-row:1/4}.hw-marking-error{font-size:.86rem;color:#45616e;margin:0}.hw-marking-error button{margin-left:8px}@media(max-width:720px){.hw-pending-row{grid-template-columns:1fr auto;gap:6px}.hw-mark-status{justify-self:start}.hw-mark-action{grid-column:2;grid-row:1/3}.hw-pending-meta{grid-column:1}.hw-marking-queue{padding:12px}}
`;
function install(doc){if(doc.querySelector('#hw-marking-style'))return;const style=doc.createElement('style');style.id='hw-marking-style';style.textContent=css;doc.head.append(style);}
const row=r=>'<li class="hw-pending-row"><div><strong>'+e(r.display_name)+'</strong><small>'+e(r.class_name)+' · '+e(WRITING_APPS[r.app_key])+'</small></div><span class="hw-pending-meta">'+e(date(r.submitted_at))+' · '+e(r.word_count)+' words</span><span class="hw-mark-status'+(r.draft_saved?' draft':'')+'">'+(r.draft_saved?'Draft saved':'Awaiting marking')+'</span><button class="hw-mark-action" type="button" data-action="mark-writing" data-submission-id="'+e(r.submission_id)+'">Mark writing →</button></li>';
function more(rows,expanded){return rows.length>5?'<button type="button" class="hw-mark-more" data-action="pending-writing-more" aria-expanded="'+expanded+'">'+(expanded?'Show fewer':'View all pending writing ('+rows.length+')')+'</button>':'';}
export function setPendingWriting(root,state){
 pendingState.set(root,state);paintPendingWriting(root);
}
export function getPendingWriting(root){return pendingState.get(root)??null;}
export function paintPendingWriting(root){
 const state=pendingState.get(root),panel=root.querySelector('[data-pending-writing]');if(!panel||!state)return;
 install(root.ownerDocument);
 const {rows=[],status,expanded=false}=state,ready=status==='ready',n=rows.length,countText=n+' writing submission'+(n===1?'':'s')+' awaiting marking or release';
 panel.hidden=ready&&!n;
 panel.innerHTML=ready?(n?'<div class="hw-marking-heading"><div><h2>Awaiting marking <span class="hw-marking-count">'+n+'</span></h2><p>'+e(countText)+'</p></div></div><ul class="hw-pending-list">'+rows.slice(0,expanded?rows.length:5).map(row).join('')+'</ul>'+more(rows,expanded):''):status==='loading'?'<p class="hw-marking-error" role="status">Checking pending writing…</p>':'<p class="hw-marking-error" role="alert">Pending writing could not be loaded. <button class="button" type="button" data-action="pending-writing-retry">Try again</button></p>';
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
 if(ready&&n){const heading=dialog.querySelector('#merit-dialog-title');if(!old&&heading)heading.textContent='Notifications';section.innerHTML='<h3>Pending writing · '+n+'</h3><ul class="hw-pending-list">'+rows.slice(0,expanded?rows.length:5).map(row).join('')+'</ul>'+more(rows,expanded);}
 else if(!ready)section.innerHTML='<p role="status">'+(status==='loading'?'Checking pending writing…':'Writing status unavailable. Reopen the homepage or retry.')+'</p>';
 if(section.childNodes.length)dialog.querySelector('.merit-dialog__actions')?.before(section);
}
