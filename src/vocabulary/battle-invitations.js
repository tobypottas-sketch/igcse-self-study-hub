// One listener per document. Keep the current mission in its original tab.
let stopCurrent;
export function startBattleInvitations(client,profile){
  stopCurrent?.();
  if(profile?.role!=='student'||!profile.active||typeof document?.createElement!=='function'||!document.body?.append||!client?.functions?.invoke)return ()=>{};
  let stopped=false,suspended=false,polling=false,busy=false,epoch=0,timer,expiry,card,current,signature='',delay=8000,nextDue=0;
  const dismissed=new Set();
  const host=document.createElement('aside');
  host.setAttribute('aria-label','Vocabulary battle invitations');
  Object.assign(host.style,{position:'fixed',top:'max(12px, env(safe-area-inset-top))',right:'max(12px, env(safe-area-inset-right))',width:'min(392px, calc(100vw - 24px))',maxHeight:'calc(100dvh - 24px)',zIndex:'10000',pointerEvents:'none'});
  document.body.append(host);
  const clear=()=>{clearTimeout(expiry);host.replaceChildren();card=null;current=null;signature='';};
  const api=async body=>{
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    let response;
    try{response=await client.functions.invoke('vocabulary-battles',{body,signal:controller.signal});}finally{clearTimeout(timeout);}
    const {data,error}=response;
    if(error||!data?.ok)throw new Error('Battle service unavailable');
    return data;
  };
  function show(inv){
    const key=JSON.stringify([inv.id,inv.challengerName,inv.unitNumber,inv.expiresAt]);
    if(signature===key){clearTimeout(expiry);expiry=setTimeout(()=>{if(current?.id===inv.id)clear();},inv.remainingMs);return;}
    clear();signature=key;current=inv;
    card=document.createElement('section');
    card.setAttribute('aria-label','Incoming vocabulary battle');
    Object.assign(card.style,{pointerEvents:'auto',boxSizing:'border-box',overflow:'auto',maxHeight:'calc(100dvh - 24px)',background:'radial-gradient(ellipse at 100% 0%, #513c795e, transparent 65%), linear-gradient(140deg,#122f4b,#101b36 65%,#211c43)',color:'#f5faff',border:'1px solid #81d9e89c',borderTop:'3px solid #68ebdf',borderRadius:'20px',padding:'18px',boxShadow:'0 16px 40px #06102670, inset 0 1px #ffffff12',font:'15px/1.4 system-ui,-apple-system,BlinkMacSystemFont,sans-serif',textAlign:'left',colorScheme:'dark'});
    const heading=document.createElement('strong');heading.textContent='⚔  BATTLE INVITATION';
    Object.assign(heading.style,{display:'block',margin:'0 0 12px',fontSize:'12px',fontWeight:'850',letterSpacing:'.12em',color:'#83f5e6',lineHeight:'1.4'});
    const message=document.createElement('div');message.setAttribute('role','status');
    Object.assign(message.style,{display:'grid',gap:'5px',margin:'0 0 14px',minWidth:'0'});
    const name=document.createElement('strong');name.textContent=inv.challengerName;
    Object.assign(name.style,{display:'block',fontSize:'clamp(19px, 4.5vw, 24px)',lineHeight:'1.2',letterSpacing:'-.025em',fontWeight:'800',overflowWrap:'anywhere',color:'#fff'});
    const details=document.createElement('div');Object.assign(details.style,{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'8px',color:'#c8d9eb',fontSize:'14px'});
    const challenge=document.createElement('span');challenge.textContent='has challenged you';
    const unit=document.createElement('span');unit.textContent='UNIT '+inv.unitNumber;
    Object.assign(unit.style,{display:'inline-block',padding:'4px 9px',border:'1px solid #af9bfa85',background:'#513b7954',borderRadius:'999px',whiteSpace:'nowrap',color:'#e4d9ff',fontSize:'11px',fontWeight:'800',letterSpacing:'.06em'});
    details.append(challenge,unit);message.append(name,details);
    const note=document.createElement('p');note.textContent='Your practice stays open in this tab.';note.setAttribute('aria-live','polite');
    Object.assign(note.style,{margin:'0 0 14px',padding:'10px 12px',borderRadius:'10px',background:'#081c2c8c',border:'1px solid #79c6d133',color:'#bbd6e5',fontSize:'12px',lineHeight:'1.45'});
    const actions=document.createElement('div');Object.assign(actions.style,{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)',gap:'8px'});
    const button=(label,fn)=>{
      const el=document.createElement('button');el.type='button';el.textContent=label;
      const primary=label==='Accept challenge';const dismiss=label==='Dismiss';
      Object.assign(el.style,{appearance:'none',boxSizing:'border-box',width:'100%',minWidth:'0',minHeight:primary?'48px':'44px',gridColumn:primary?'1 / -1':'auto',margin:'0',padding:'10px 8px',borderRadius:'11px',border:primary?'1px solid #8cf3ed':dismiss?'1px solid transparent':'1px solid #819abf88',background:primary?'linear-gradient(115deg,#087f79,#1366a5)':dismiss?'transparent':'#283b5d',color:primary?'#fff':dismiss?'#c6d4e7':'#f0f6ff',font:'inherit',fontSize:primary?'15px':'13px',fontWeight:primary?'850':'650',lineHeight:'1.2',textAlign:'center',cursor:'pointer',boxShadow:primary?'0 4px 12px #001a3059':'none',touchAction:'manipulation'});
      el.addEventListener('click',fn);actions.append(el);return el;
    };
    button('Accept challenge',async()=>{
      if(busy)return;
      const tab=window.open('about:blank','_blank');
      if(!tab){note.textContent='Allow pop-ups to accept without leaving your practice.';return;}
      tab.opener=null;
      busy=true;epoch++;
      for(const el of actions.children)el.disabled=true;
      try{
        try{await api({action:'accept',battleId:inv.id});}catch(error){
          const status=await api({action:'status',battleId:inv.id});
          if(status.status!=='accepted')throw error;
        }
        if(stopped){tab.close();return;}
        tab.location.replace(new URL('./vocabulary-battles.html?invite='+encodeURIComponent(inv.id),location.href).href);
        dismissed.add(inv.id);clear();
      }catch{tab.close();note.textContent='Could not accept. Please try again.';}
      finally{busy=false;for(const el of actions.children)el.disabled=false;}
    });
    button('Decline',async()=>{
      if(busy)return;
      busy=true;epoch++;
      for(const el of actions.children)el.disabled=true;
      try{await api({action:'decline',battleId:inv.id});dismissed.add(inv.id);clear();}
      catch{note.textContent='Could not decline. Please try again.';}
      finally{busy=false;for(const el of actions.children)el.disabled=false;}
    });
    button('Dismiss',()=>{if(busy)return;epoch++;dismissed.add(inv.id);clear();});
    card.append(heading,message,note,actions);host.append(card);
    expiry=setTimeout(()=>{if(current?.id===inv.id)clear();},inv.remainingMs);
  }
  async function refresh(){
    if(stopped||suspended||busy||polling||document.hidden)return;
    polling=true;const generation=epoch;
    try{
      const data=await api({action:'incoming'});
      if(stopped||busy||generation!==epoch)return;
      const invitations=Array.isArray(data.invitations)?data.invitations:[];
      // The endpoint already filters expired invitations on the server. Prefer its clock when supplied.
      const serverNow=Number.isFinite(data.serverNow)?data.serverNow:null;
      const live=invitations.filter(i=>typeof i.id==='string'&&Number.isFinite(Date.parse(i.expiresAt)))
        .map(i=>({...i,remainingMs:serverNow===null?Math.max(1000,Math.min(60000,Date.parse(i.expiresAt)-Date.now())):Math.max(0,Date.parse(i.expiresAt)-serverNow)}))
        .filter(i=>i.remainingMs>0);
      for(const id of dismissed)if(!live.some(i=>i.id===id))dismissed.delete(id);
      const next=live.find(i=>i.id===current?.id&&!dismissed.has(i.id))??live.find(i=>!dismissed.has(i.id));
      if(next)show(next);else clear();
      delay=8000;
    }catch{delay=Math.min(delay*2,20000);}
    finally{polling=false;}
  }
  function schedule(){
    clearTimeout(timer);
    if(!stopped&&!suspended&&!document.hidden&&!polling)
      timer=setTimeout(tick,Math.max(0,nextDue-Date.now()));
  }
  async function tick(){
    if(stopped||suspended||document.hidden||polling)return;
    clearTimeout(timer);
    await refresh();
    nextDue=Date.now()+delay+Math.random()*2000;
    schedule();
  }
  // Focus and visibility often fire together. Preserve the existing due time
  // instead of initiating an extra request on every focus event.
  const visible=()=>{
    if(document.hidden){clearTimeout(timer);return;}
    if(stopped||suspended||polling)return;
    if(Date.now()>=nextDue)void tick();else schedule();
  };
  const online=()=>{nextDue=0;visible();};
  const hide=event=>{
    if(!event.persisted){stop();return;}
    suspended=true;epoch++;clearTimeout(timer);clear();
  };
  const restore=event=>{if(event.persisted&&!stopped){suspended=false;nextDue=0;clearTimeout(timer);void tick();}};
  let authSubscription;
  const stop=()=>{if(stopped)return;stopped=true;authSubscription?.unsubscribe();clearTimeout(timer);clear();host.remove();document.removeEventListener('visibilitychange',visible);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',restore);window.removeEventListener('focus',visible);window.removeEventListener('online',online);};
  document.addEventListener('visibilitychange',visible);
  window.addEventListener('pagehide',hide);window.addEventListener('pageshow',restore);
  window.addEventListener('focus',visible);
  window.addEventListener('online',online);
  authSubscription=client.auth?.onAuthStateChange?.((event,session)=>{
    if(event==='SIGNED_OUT'||(profile.id&&session?.user?.id&&session.user.id!==profile.id))stop();
  })?.data?.subscription;
  stopCurrent=stop;void tick();return stop;
}
