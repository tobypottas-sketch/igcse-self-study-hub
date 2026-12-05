import { escapeHtml as h } from '../views/html.js';

const date = value => new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(new Date(value));
const headings = {assigned:'New homework assigned',due:'Homework due within 24 hours',overdue:'Homework overdue',completed:'Homework completed',merit:'School merit awarded'};
const glyphs={assigned:'<path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5"/>',due:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',overdue:'<path d="M12 3 2 20h20L12 3zm0 6v4m0 3v1"/>',completed:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',merit:'<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>'};
const glyph=kind=>'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+(glyphs[kind]??glyphs.assigned)+'</svg>';
export function startStudentNotifications({root,client,isCurrent}) {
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
  const paint=()=>{
    dialog.innerHTML='<header class="sn-header"><div><span>STUDENT HUB</span><h2 id="sn-title">Notifications</h2><p>Your homework and learning updates</p></div><button type="button" class="button" data-sn-close aria-label="Close notifications">×</button></header><div class="sn-tools"><strong>'+items.filter(n=>!n.read_at).length+' unread</strong><button class="button" data-sn-all '+(items.some(n=>!n.read_at)?'':'disabled')+'>Mark all as read</button></div><div class="sn-list">'+(items.map(n=>'<article class="sn-item" data-kind="'+h(n.kind)+'" data-unread="'+String(!n.read_at)+'"><div class="sn-glyph" aria-hidden="true">'+glyph(n.kind)+'</div><div class="sn-copy"><strong>'+h(headings[n.kind]??'Update')+'</strong><p>'+h(n.title)+'</p>'+(n.due_at&&n.kind!=='completed'?'<small>Due '+h(date(n.due_at))+' · China time</small>':'')+'<small>'+h(date(n.created_at))+'</small><div class="sn-actions">'+(n.assignment_id?'<button class="button button--primary" data-sn-view="'+h(n.key)+'">View homework</button>':'')+(!n.read_at?'<button class="button" data-sn-read="'+h(n.key)+'">Mark as read</button>':'<span>Read</span>')+'</div></div>'+(!n.read_at?'<span class="sn-dot" aria-label="Unread"></span>':'')+'</article>').join('')||'<p class="sn-empty">You’re all caught up.</p>')+'</div><p role="status" class="sn-status">'+(failed?'Notifications temporarily unavailable. Try reopening.':'')+'</p><footer><button class="button" data-sn-close>Remind me later</button></footer>';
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
      if(!autoOpened&&items.some(n=>n.kind==='assigned'&&!n.read_at)&&!document.querySelector('dialog[open]')){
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
    const target=e.target.closest('button');
    if(!target||writing)return;
    if(target.hasAttribute('data-sn-close')){dialog.close();return;}
    const key=target.dataset.snRead??target.dataset.snView;
    if(target.hasAttribute('data-sn-all')||key){
      const keys=key?[key]:items.filter(n=>!n.read_at).map(n=>n.key);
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
