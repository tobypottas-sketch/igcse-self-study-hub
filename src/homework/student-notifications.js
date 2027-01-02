import { escapeHtml as h } from '../views/html.js';

const date = value => new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(new Date(value));
const headings = {assigned:'New homework assigned',due:'Homework due within 24 hours',overdue:'Homework overdue',completed:'Homework completed',merit:'School merit awarded',writing_returned:'Marked work returned — open this writing activity and select My teacher feedback'};
const glyphs={assigned:'<path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5"/>',due:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',overdue:'<path d="M12 3 2 20h20L12 3zm0 6v4m0 3v1"/>',completed:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',merit:'<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>'};
const notificationArt={assigned:'assigned',due:'due',overdue:'overdue',completed:'completed',merit:'merit'};
const glyph=kind=>'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+(glyphs[kind]??glyphs.assigned)+'</svg>';
// Keep sibling actions; card clicks delegate to the existing homework action.
// Acknowledging a notification never opens homework.
function notificationCard({main:n,events,unread},index){
  const titleId='sn-item-title-'+index;
  const title=n.title||headings[n.kind]||'Update';
  const unreadLabel=unread.length?'<span class="sn-sr">Unread</span>':'';
  const deadline=n.due_at&&n.kind!=='completed'?'<span>Due '+h(date(n.due_at))+' · China time</span>':'';
  const received=(!n.due_at||n.kind==='completed'||Math.abs(Date.parse(n.due_at)-Date.parse(n.created_at))>=60000)?'<span>'+h(date(n.created_at))+'</span>':'';
  const art=['completed','writing_returned'].includes(n.kind)?'assets/homework/artwork-v3/completed.svg':'assets/homework/artwork-v2/'+(notificationArt[n.kind]??'assigned')+'.png';
  return '<article class="sn-item" data-kind="'+h(n.kind)+'" data-unread="'+Boolean(unread.length)+'" data-assignment="'+Boolean(n.assignment_id)+'" aria-labelledby="'+titleId+'">'+
    '<div class="sn-glyph" aria-hidden="true"><img class="sn-illustration" src="'+art+'" alt="" decoding="async"></div>'+
    '<div class="sn-copy"><strong id="'+titleId+'">'+h(title)+'</strong><p class="sn-kind">'+h(headings[n.kind]??'Update')+unreadLabel+'</p>'+
    '<small class="sn-meta">'+deadline+received+'</small>'+
    (events.length>1?'<div class="sn-related">'+events.filter(e=>e!==n).map(e=>'<span>'+h(headings[e.kind]??'Update')+'</span>').join('')+'</div>':'')+'</div>'+
    '<div class="sn-actions">'+
    (n.assignment_id?'<button type="button" class="sn-view" data-sn-view="'+h(n.key)+'" aria-label="View homework: '+h(title)+'"><span>View homework</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>':'')+
    (unread.length?'<button type="button" class="sn-read" data-sn-read="'+h(n.key)+'" aria-label="Mark as read: '+h(title)+'">Mark as read</button>':'<span class="sn-read-state">Read</span>')+'</div></article>';
}
export function startStudentNotifications({root,client,isCurrent,autoOpen=true}) {
  const button=root.querySelector('[data-student-notifications]');
  if (!button) return ()=>{};
  const dialog=document.createElement('dialog');
  dialog.className='sn-dialog';
  dialog.setAttribute('aria-labelledby','sn-title');
  root.append(dialog);
  let stopped=false, pending=false, items=[], autoOpened=false, writing=false, failed=false;
  const valid=()=>!stopped&&root.contains(button)&&isCurrent();
  const render=()=>{
    if(!valid())return;
    const unread=items.filter(n=>!n.read_at);
    const badge=button.querySelector('[data-sn-count]');
    badge.hidden=!unread.length;
    badge.textContent=unread.length>99?'99+':String(unread.length);
    button.setAttribute('aria-label','Notifications'+(unread.length?' ('+unread.length+' unread)':''));
    if(dialog.open)return;
  };
  const grouped=()=>{
    const groups=new Map();
    for(const n of items){
      const key=n.assignment_id?'assignment:'+n.assignment_id:'event:'+n.key;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(n);
    }
    const priority={overdue:0,due:1,assigned:2,writing_returned:3,completed:4,merit:5};
    return [...groups.values()].map(events=>{
      const unread=events.filter(n=>!n.read_at);
      const ranked=[...events].sort((a,b)=>(priority[a.kind]??9)-(priority[b.kind]??9));
      return {main:ranked[0],events,unread};
    }).sort((a,b)=>Number(!a.unread.length)-Number(!b.unread.length)||(priority[a.main.kind]??9)-(priority[b.main.kind]??9)||Date.parse(b.main.created_at)-Date.parse(a.main.created_at));
  };
  let filter='all';
  const paint=()=>{
    const unreadCount=items.filter(n=>!n.read_at).length;
    const groups=grouped().filter(g=>filter==='all'||g.unread.length);
    dialog.innerHTML='<header class="sn-header"><div><span>STUDENT HUB</span><h2 id="sn-title">Notifications</h2><p>Homework & learning updates</p></div><img class="sn-header-art" src="assets/homework/artwork-v2/notification-header.png" alt="" decoding="async"><button type="button" class="button" data-sn-close aria-label="Close notifications"><svg class="sn-close-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header><div class="sn-tools"><div class="sn-filters" aria-label="Filter notifications"><button type="button" data-sn-filter="all" aria-pressed="'+(filter==='all')+'">All</button><button type="button" data-sn-filter="unread" aria-pressed="'+(filter==='unread')+'">Unread · '+unreadCount+'</button></div><button class="button" data-sn-all '+(unreadCount?'':'disabled')+'>Mark all as read</button><span class="sn-sr">'+unreadCount+' unread</span></div><div class="sn-list">'+(groups.map(notificationCard).join('')||'<p class="sn-empty"><img src="assets/homework/artwork-v2/history.png" alt="" decoding="async">You’re all caught up.</p>')+'</div><p role="status" class="sn-status">'+(failed?'Notifications temporarily unavailable. Try reopening.':'')+'</p><footer><button class="button" data-sn-close>Remind me later</button></footer>';

  };
  const open=()=>{if(!valid()||dialog.open)return;paint();dialog.showModal();};
  const refresh=async()=>{
    if(!valid()||pending||writing||document.hidden)return;
    pending=true;
    try {
      const {data,error}=await client.rpc('student_notifications_read');
      if(!valid())return;
      if(error||!Array.isArray(data))throw Error('Unavailable');
      items=data;failed=false;render();
      if(autoOpen&&!autoOpened&&items.some(n=>n.kind==='assigned'&&!n.read_at)&&!document.querySelector('dialog[open]')){
        autoOpened=true;open();
      }
    } catch { if(valid())failed=true; }
    finally{pending=false;}
  };
  const acknowledge=async(keys)=>{
    if(!valid()||writing||!keys.length)return false;
    writing=true;
    try {
      const {error}=await client.rpc('student_notifications_ack',{p_keys:keys});
      if(error)throw Error('Unavailable');
      if(!valid())return false;
      const set=new Set(keys);
      items=items.map(n=>set.has(n.key)?{...n,read_at:new Date().toISOString()}:n);
      render();return true;
    } catch { if(valid())dialog.querySelector('.sn-status').textContent='Could not mark as read. Please retry.';return false; }
    finally{writing=false;}
  };
  dialog.addEventListener('click',async e=>{
    const target=e.target.closest('button')??e.target.closest('.sn-item[data-assignment="true"]')?.querySelector('[data-sn-view]');
    if(!target||writing)return;
    if(target.hasAttribute('data-sn-close')){dialog.close();return;}
    if(target.dataset.snFilter){filter=target.dataset.snFilter;paint();dialog.querySelector('[data-sn-filter="'+filter+'"]')?.focus();return;}
    const key=target.dataset.snRead??target.dataset.snView;
    if(target.hasAttribute('data-sn-all')||key){
      const selected=items.find(n=>n.key===key);
      const keys=key?items.filter(n=>!n.read_at&&(n.key===key||(selected?.assignment_id&&n.assignment_id===selected.assignment_id))).map(n=>n.key):items.filter(n=>!n.read_at).map(n=>n.key);
      if(!keys.length&&target.hasAttribute('data-sn-view')){dialog.close();root.querySelector('[data-action="homework-centre"]')?.click();return;}
      target.disabled=true;
      if(await acknowledge(keys)){
        if(target.hasAttribute('data-sn-view')){
          dialog.close();root.querySelector('[data-action="homework-centre"]')?.click();
        }else{paint();}
      }else if(target.isConnected)target.disabled=false;
    }
  });
  button.onclick=()=>{open();void refresh().then(()=>{if(valid()&&dialog.open&&!writing)paint();});};
  const timer=setInterval(refresh,60000);
  const visible=()=>{if(!document.hidden)void refresh();};
  document.addEventListener('visibilitychange',visible);
  void refresh();
  return ()=>{stopped=true;clearInterval(timer);document.removeEventListener('visibilitychange',visible);dialog.remove();};
}
