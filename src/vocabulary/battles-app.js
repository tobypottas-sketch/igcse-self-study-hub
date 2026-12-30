import {avatarInitials,renderAvatarArtwork} from './rewards-avatars.js';
// Vocabulary Battles V2 — polished student UI over the existing server-authoritative
// challenge/ready/answer API. No client-side XP, mastery or result settlement.
import {renderIdentityAvatar} from './rewards-equipped-home.js';
import {escapeHtml} from '../views/html.js';

export function mountBattleArena(root, { service, backHref }) {
const listeners=new AbortController();
const simulated=Boolean(service.subscribe);
const listen=(node,type,handler)=>node.addEventListener(type,handler,{signal:listeners.signal});
const e=value=>escapeHtml(String(value??''));
const names=new Map();
const state={
 profile:null,classes:[],classId:'',unit:1,opponent:'',lobby:null,board:[],
 battleId:null,battle:null,busy:false,polling:false,error:'',flash:'',timer:null,clock:null,
 viewKey:'',requestEpoch:0,pollAgain:false,serverOffset:0,clockSample:null,boardAt:0,boundaryAt:0,rosterAt:0,readController:null,retryAt:0,failures:0
};
const seconds=date=>date?Math.max(0,Math.ceil((new Date(date).getTime()-(Date.now()+state.serverOffset))/1000)):0;
const avatar=(name,side='a',size='',id=null)=>'<span class="battle-avatar battle-avatar--'+side+(size?' battle-avatar--'+size:'')+'" aria-hidden="true">'+'<span>'+e(avatarInitials(name))+'</span>'+renderAvatarArtwork(id)+'</span>';
const portrait=(name,side,size,id)=>{
 const identity=service.identity?.(name);
 return identity?'<span class="battle-avatar battle-avatar--'+side+(size?' battle-avatar--'+size:'')+' battle-avatar--equipped">'+renderIdentityAvatar(identity)+'</span>':avatar(name,side,size,id);
};
const title=name=>{const value=service.identity?.(name)?.title;return value?'<small class="battle-identity-title">'+e(value)+'</small>':'';};
const btn=(label,action,extra='',disabled=false)=>'<button type="button" class="battle-btn" data-battle-act="'+action+'" '+extra+(disabled?' disabled':'')+'>'+label+'</button>';
const panel=(body,kind='')=>'<section class="battle-panel '+kind+'">'+body+'</section>';
const heading=(eyebrow,title,subtitle)=>'<header class="battle-heading"><p class="battle-kicker">'+e(eyebrow)+'</p><h1>'+e(title)+'</h1><p class="battle-heading__subtitle">'+e(subtitle)+'</p></header>';

// Prefer a fresh low-latency clock sample; do not let slow responses jerk the timer.
function synchroniseClock(serverNow,sentAt,receivedAt){
 const elapsed=receivedAt-sentAt;
 if(!Number.isFinite(serverNow)||elapsed<0||elapsed>10000)return;
 const sample=state.clockSample;
 if(sample&&sentAt<sample.sentAt)return;
 if(!sample||receivedAt-sample.receivedAt>15000||elapsed<=sample.elapsed+50){
  state.serverOffset=serverNow+elapsed/2-receivedAt;
  state.clockSample={sentAt,receivedAt,elapsed};
 }
}
async function api(payload,readController=null){
 const sentAt=Date.now();
 const controller=readController??new AbortController();
 let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{reject(new Error('Connection slow. Reconnecting…'));controller.abort();},10000);});
 let abortRead;
 const cancelled=new Promise((_,reject)=>{abortRead=()=>reject(new Error('Request superseded'));controller.signal.addEventListener('abort',abortRead,{once:true});});
 let response;
 try{response=await Promise.race([service.invoke(payload,controller.signal),deadline,cancelled]);}finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abortRead);}
 const {data,error}=response;
 if(!error&&!data?.error)synchroniseClock(data?.serverNow??data?.progress?.serverNow,sentAt,Date.now());
 if(error||data?.error){
  let reason=data?.error;
  if(!reason&&error?.context?.json)try{reason=(await error.context.json())?.error;}catch{}
  throw new Error(reason||'Could not contact the Battle Arena.');
 }
 return data;
}
function shell(){
 return '<header class="battle-top"><a href="'+(backHref??(state.profile?.role==='admin'?'./admin-sandbox.html':'./vocabulary.html'))+'" class="battle-back">'+(state.profile?.role==='admin'?'← Student Sandbox':'← Vocabulary Builder')+'</a><span class="battle-top__brand"><span aria-hidden="true">⚔️</span> CLASS BATTLES <span class="battle-top__edition">V3</span></span></header>';
}
function message(){
 return '<div class="battle-notices" aria-live="polite">'+(state.error?'<p class="battle-alert" role="alert">'+e(state.error)+'</p>':state.flash?'<p class="battle-alert battle-alert--ok" role="status">'+e(state.flash)+'</p>':'')+'</div>';
}
// Use ordinary HTML buttons instead of the OS-native select popup. Safari's
// native option menu can ignore the page's typeface. Keep the original select
// as the value/change-event source and a fallback if enhancement is unavailable.
function enhanceBattleSelects(){
 for(const select of root.querySelectorAll('select[data-battle-class],select[data-battle-unit],select[data-battle-opponent]')){
  const picker=document.createElement('details');picker.className='battle-picker';
  const summary=document.createElement('summary');summary.className='battle-picker__trigger';
  const label=select.getAttribute('aria-label')||(select.hasAttribute('data-battle-unit')?'Vocabulary unit':'Choose a classmate');
  summary.setAttribute('aria-label',label+': '+(select.selectedOptions[0]?.textContent??''));
  summary.textContent=select.selectedOptions[0]?.textContent??'Choose…';
  const menu=document.createElement('div');menu.className='battle-picker__menu';menu.setAttribute('role','group');menu.setAttribute('aria-label',label+' options');
  for(const option of select.options){
   const button=document.createElement('button');button.type='button';button.className='battle-picker__option';button.textContent=option.textContent;button.disabled=option.disabled;
   button.setAttribute('aria-pressed',String(option.selected));
   button.addEventListener('click',()=>{
    select.value=option.value;
    summary.textContent=option.textContent;
    summary.setAttribute('aria-label',label+': '+option.textContent);
    for(const [index,item] of [...menu.children].entries())item.setAttribute('aria-pressed',String(select.options[index].selected));
    picker.open=false;summary.focus();
    select.dispatchEvent(new Event('change',{bubbles:true}));
   });
   menu.append(button);
  }
  picker.append(summary,menu);
  picker.addEventListener('toggle',()=>{
   if(picker.open){for(const other of root.querySelectorAll('.battle-picker[open]'))if(other!==picker)other.open=false;}
   else if(simulated&&picker.isConnected)void refresh();
  });
  picker.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&picker.open){event.preventDefault();picker.open=false;summary.focus();return;}
   if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
   const buttons=[...menu.querySelectorAll('button:not(:disabled)')];if(!buttons.length)return;
   event.preventDefault();picker.open=true;
   const index=buttons.indexOf(document.activeElement);
   const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:event.key==='ArrowDown'?Math.min(index+1,buttons.length-1):index<0?buttons.length-1:Math.max(index-1,0);
   buttons[next].focus();
  });
  select.after(picker);select.hidden=true;
 }
}
function render(content,viewKey){
 if(!root)return;
 if(simulated&&viewKey!==state.viewKey&&(!viewKey.startsWith('match:')||viewKey.includes(':countdown:')||viewKey.includes(':finished:')))window.scrollTo(0,0);
 state.viewKey=viewKey;
 root.innerHTML='<main class="battle-shell'+(state.battleId?' battle-shell--match':' battle-shell--lobby')+'">'+shell()+message()+content+'</main>';
 enhanceBattleSelects();
 updateClock();
}
function pill(label,variant='') {return '<span class="battle-pill '+variant+'">'+e(label)+'</span>';}
function lobbyMarkup(){
 const lobby=state.lobby;
 const classSelect=state.classes.length===1
  ? '<div class="battle-class-static"><span class="battle-class-static__label">MY CLASS</span><span class="battle-class-static__value"><span class="battle-class-static__dot" aria-hidden="true"></span>'+e(state.classes[0].name)+'</span></div>'
  : '<label class="battle-select-label battle-class-select-label">MY CLASS <span class="battle-class-select-wrap"><select data-battle-class aria-label="Choose your class">'+state.classes.map(c=>'<option value="'+e(c.id)+'"'+(c.id===state.classId?' selected':'')+'>'+e(c.name)+'</option>').join('')+'</select><span class="battle-class-select-chevron" aria-hidden="true"></span></span></label>';
 if(!lobby)return '<section class="battle-lobby-hero"><img class="battle-lobby-shield" src="assets/vocabulary/battles/arena-shield.webp" alt="" width="150" height="81">'+heading('','Vocabulary Battles','10 questions · 60 seconds · Classmates only')+'</section><div class="battle-class-controls">'+classSelect+'</div><section class="battle-loading-state" role="status"><span class="battle-loading-spinner" aria-hidden="true"></span><span><strong>Loading the Arena…</strong><small>Finding your classmates</small></span></section>';
 const others=lobby.students??[];
 const selected=others.find(row=>row.id===state.opponent);
 const opponentSelect='<label class="battle-select-label">CHOOSE A CLASSMATE<select data-battle-opponent><option value="">Select your opponent…</option>'+others.map(row=>'<option value="'+e(row.id)+'"'+(row.id===state.opponent?' selected':'')+(row.availability==='Offline'?' disabled':'')+'>'+e(row.display_name)+(row.availability?' · '+e(row.availability):'')+'</option>').join('')+'</select></label>';
 const unitSelect='<label class="battle-select-label">VOCABULARY UNIT<select data-battle-unit>'+["Sports and Free Time","Digital Life","Food","Transport","Holidays","Learning and Study Skills","Interviews","Work","Communication","Education","Human Achievements","Organisations and Volunteers","Success and Fame","Medical Care"].map((title,i)=>'<option value="'+(i+1)+'"'+(state.unit===i+1?' selected':'')+'>Unit '+(i+1)+' · '+e(title)+'</option>').join('')+'</select></label>';
 const choice='<div class="battle-choice-grid">'+unitSelect+opponentSelect+'</div>';
 const versus='<div class="battle-challenge-versus"><div class="battle-challenge-player">'+portrait(state.profile?.display_name,'a','',lobby.avatarId)+'<span><small>YOU</small><strong>'+e(state.profile?.display_name)+'</strong>'+title(state.profile?.display_name)+'</span></div><span class="battle-vs" aria-label="versus">VS</span><div class="battle-challenge-player">'+portrait(selected?.display_name??'?','b','',selected?.avatarId)+'<span><small>OPPONENT</small><strong data-selected-opponent>'+e(selected?.display_name??'Choose a classmate')+'</strong><span data-selected-title>'+title(selected?.display_name)+'</span></span></div></div>';
 const pending=(lobby.pending??[]).map(b=>{
  const received=b.opponent_id===lobby.me;
  const opponent=names.get(received?b.challenger_id:b.opponent_id)??'Classmate';
  const actions=received?btn('Accept challenge','accept','data-id="'+e(b.id)+'" data-primary')+btn('Decline','decline','data-id="'+e(b.id)+'"'):btn('Cancel invite','cancel','data-id="'+e(b.id)+'"');
  return '<article class="battle-request">'+portrait(opponent,received?'b':'a','sm',others.find(row=>row.id===(received?b.challenger_id:b.opponent_id))?.avatarId)+'<div class="battle-request__info"><strong>'+e(opponent)+'</strong><small>Unit '+e(b.unit_number)+' · '+(received?'Invited you to battle':'Waiting for a reply')+'</small></div><div class="battle-request-actions">'+actions+'</div></article>';
 }).join('');
 const active=(lobby.active??[]).map(b=>{
  const rival=names.get(b.challenger_id===lobby.me?b.opponent_id:b.challenger_id)??'Classmate';
  return '<article class="battle-request battle-request--active">'+portrait(rival,'b','sm',others.find(row=>row.id===(b.challenger_id===lobby.me?b.opponent_id:b.challenger_id))?.avatarId)+'<div class="battle-request__info"><strong>'+e(rival)+'</strong><small>Unit '+e(b.unit_number)+' · '+(b.starts_at?'Battle in progress':'Enter the ready room')+'</small></div>'+btn('Enter duel →','enter','data-id="'+e(b.id)+'" data-primary')+'</article>';
 }).join('');
 const invitations=active+pending||'<div class="battle-empty-state"><img src="assets/vocabulary/battles/arena-mail.webp" alt="" width="45" height="38"><div><strong>No challenges yet</strong><p>Invite a classmate to start a battle!</p></div></div>';

 const rows=state.board.map((row,index)=>'<tr'+(row.id===lobby.me?' class="is-you"':'')+'><td><span class="battle-rank">'+(index<3?['🥇','🥈','🥉'][index]:index+1)+'</span></td><th scope="row">'+(row.avatarId?portrait(row.name,'b','sm',row.avatarId):'')+e(row.name)+(row.id===lobby.me?' <span class="battle-you">YOU</span>':'')+'</th><td>'+row.wins+'</td><td>'+row.played+'</td><td>'+row.score.toLocaleString('en')+'</td></tr>').join('')||'<tr><td colspan="5" class="battle-no-ranks">Complete the first duel to claim the top spot!</td></tr>';
 return '<section class="battle-lobby-hero">'+'<img class="battle-lobby-shield" src="assets/vocabulary/battles/arena-shield.webp" alt="" width="150" height="81">'+heading('','Vocabulary Battles','10 questions · 60 seconds · Classmates only')+'</section>'
 +'<div class="battle-class-controls">'+classSelect+pill(simulated?'Simulated opponents':state.profile?.role==='admin'?'Teacher sandbox · unranked':'No XP at stake','battle-pill--safe')+'</div>'
 +panel('<div class="battle-panel__head"><h2>⚡ New challenge</h2></div>'+versus+choice+'<div class="battle-challenge__footer"><p>Both players must be ready · Identical questions</p>'+btn('Send Challenge ⚔️','challenge','data-primary',!state.opponent||selected?.availability==='Offline'||state.busy)+'</div>','battle-panel--challenge')
 +'<div class="battle-two-column">'+panel('<div class="battle-panel__head"><h2>Challenges <span class="battle-count-chip">'+((lobby.pending??[]).length+(lobby.active??[]).length)+'</span></h2></div><div class="battle-request-list">'+invitations+'</div>','battle-panel--invitations')
 +panel('<div class="battle-panel__head"><h2>Weekly Champions <span aria-hidden="true">🏆</span></h2><p>Last seven days</p></div> <div class="battle-table-wrap"><table><thead><tr><th>RANK</th><th>CLASSMATE</th><th>WINS</th><th>PLAYED</th><th>POINTS</th></tr></thead><tbody>'+rows+'</tbody></table></div>','battle-panel--leaderboard')+'</div>';
}
function phaseFor(b){
 if(!b)return 'loading';
 if(b.status==='pending')return 'pending';
 if(b.status==='declined'||b.status==='cancelled')return 'closed';
 if(b.finished)return 'finished';
 if(!b.startsAt)return 'ready';
 if(seconds(b.startsAt)>0)return 'countdown';
 if(seconds(b.endsAt)===0)return 'timeout';
 if(b.question)return 'question';
 if(b.answered>=b.total)return 'answered';
 return 'countdown';
}
function matchSignature(b){
 const phase=phaseFor(b);
 // Opponent progress and scores are HUD data, not screen identity: updating them
 // must NEVER replace the active answer buttons or keyboard focus.
 return 'match:'+state.battleId+':'+phase+':'+(b?.answered??0)+':'+(b?.question?.id??'')+':'+(b?.ready??false)+':'+(b?.opponentReady??false)+':'+(b?.outcome??'');
}
const rivalProgress=b=>b.finished?b.opponentScore+' <span>PTS</span>':b.opponentAnswered+' / '+b.total+' <span>DONE</span>';
function matchup(b){
 const rival=b.challengerId===state.profile.id?b.opponentName:b.challengerName;
 return '<section class="battle-matchup" aria-label="Players and scores"><div class="battle-fighter battle-fighter--self">'+portrait(state.profile.display_name,'a','',b.avatarId)+'<div><small>YOU · PLAYER 1</small><strong>'+e(state.profile.display_name)+'</strong>'+title(state.profile.display_name)+'</div><b data-own-score>'+b.score+' <span>PTS</span></b></div><div class="battle-matchup__vs"><img class="battle-arena-shield" src="assets/vocabulary/battles/arena-shield.webp" alt="Versus" width="150" height="81"><small>UNIT '+e(b.unitNumber)+'</small></div><div class="battle-fighter battle-fighter--rival">'+portrait(rival,'b','',b.opponentAvatarId)+'<div><small>CLASSMATE · PLAYER 2</small><strong>'+e(rival)+'</strong>'+title(rival)+(simulated&&!b.finished?'<small><span data-rival-score>'+b.liveOpponentScore+'</span> PTS</small>':'')+'</div><b data-rival-progress>'+rivalProgress(b)+'</b></div></section>';
}
function readyCard(name,ready,side,avatarId){
 return '<div class="battle-ready-card battle-ready-card--'+side+'">'+portrait(name,side,'',avatarId)+'<strong>'+e(name)+'</strong><span class="battle-ready-status '+(ready?'is-ready':'')+'">'+(ready?'✓ READY':'◌ WAITING')+'</span></div>';
}
function battleContent(b,phase){
 const rival=b.challengerId===state.profile.id?b.opponentName:b.challengerName;
 if(phase==='pending')return '<div class="battle-wait battle-wait--invited"><img class="battle-invite-art" src="assets/vocabulary/battles/arena-mail.webp" alt="" width="91" height="76"><h2>Waiting for '+e(rival)+'</h2><p>Challenge sent · Awaiting acceptance</p><div class="battle-wait-dots" aria-hidden="true"><i></i><i></i><i></i></div>'+btn('Cancel invitation','cancel','data-id="'+e(b.id)+'"')+'</div>';
 if(phase==='closed')return '<div class="battle-wait"><div class="battle-scene-icon" aria-hidden="true">🛡️</div><h2>Invitation '+e(b.status)+'</h2><p>Head back to the Arena to start another challenge.</p></div>';
 if(phase==='finished'){
  const result=b.outcome==='won'?{icon:'🏆',label:'VICTORY!',message:'You won the duel!',theme:'win'}:b.outcome==='lost'?{icon:'🛡️',label:'GOOD BATTLE',message:'Your classmate takes this round.',theme:'loss'}:{icon:'🤝',label:'A DRAW!',message:'An evenly matched duel!',theme:'draw'};
  return '<div class="battle-finish battle-finish--'+result.theme+'"><div class="battle-finish__trophy" aria-hidden="true">'+result.icon+'</div><p class="battle-kicker">BATTLE RESULTS</p><h2>'+result.label+'</h2><p>'+result.message+'</p><div class="battle-final-scores"><div>'+portrait(state.profile.display_name,'a','',b.avatarId)+'<span>YOUR SCORE</span><strong>'+b.score+'</strong></div><span>VS</span><div>'+portrait(rival,'b','',b.opponentAvatarId)+'<span>OPPONENT</span><strong>'+b.opponentScore+'</strong></div></div>'+(simulated?'<p>'+b.score/100+' / '+b.total+' correct · '+b.answered+' answered · No XP gained or lost</p>'+btn('Rematch','rematch')+' ':'')+btn('Return to Arena →','back','data-primary')+'<p class="battle-finish__note">Every battle is practice. Keep improving and challenge again!</p></div>';
 }
 if(phase==='ready')return '<div class="battle-ready"><p class="battle-kicker">READY ROOM</p><h2>Ready for the showdown?</h2><p>The 60-second clock will only start when <strong>both players</strong> are ready.</p><div class="battle-ready-grid">'+readyCard(state.profile.display_name,b.ready,'a',b.avatarId)+'<span class="battle-vs battle-vs--large">VS</span>'+readyCard(rival,b.opponentReady,'b',b.opponentAvatarId)+'</div>'+(b.ready?'<p class="battle-ready__waiting" role="status">✓ You’re ready! Waiting for your classmate…</p>':btn('I’M READY ⚔️','ready','data-primary'))+'</div>';
 if(phase==='countdown')return '<div class="battle-countdown"><span class="battle-kicker">BATTLE STARTING</span><strong data-countdown>'+seconds(b.startsAt)+'</strong><h2>Get ready!</h2><p>Same questions. Same timer. Give it your best shot!</p></div>';
 if(phase==='timeout')return '<div class="battle-wait"><div class="battle-scene-icon" aria-hidden="true">⏳</div><h2>Time’s up!</h2><p>Checking the final scores…</p></div>';
 if(phase==='answered')return '<div class="battle-wait"><div class="battle-scene-icon" aria-hidden="true">✅</div><h2>All questions answered!</h2><p>Your score is in. Waiting for your opponent or the timer.</p></div>';
 const count=b.answered+1,total=b.total,remaining=seconds(b.endsAt);
 return '<div class="battle-question"><div class="battle-question__top"><div><span class="battle-kicker">LIVE DUEL · QUESTION '+count+' / '+total+'</span><div class="battle-progress" role="progressbar" aria-label="Questions answered" aria-valuemin="0" aria-valuemax="'+total+'" aria-valuenow="'+b.answered+'"><span style="width:'+(b.answered/total*100)+'%"></span></div></div><div class="battle-timer'+(remaining<=10?' is-urgent':'')+'" data-timer><span>TIME LEFT</span><strong data-time-left>'+remaining+'s</strong></div></div><h2>'+e(b.question.prompt)+'</h2><div class="battle-options">'+b.question.options.map((option,i)=>btn('<span class="battle-option-letter">'+String.fromCharCode(65+i)+'</span><span class="battle-option-text">'+e(option)+'</span><span class="battle-option-arrow" aria-hidden="true">↗</span>','answer','data-choice="'+i+'"')).join('')+'</div><p class="battle-question__tip">Pick the best answer · <strong>100 points</strong> per correct response</p></div>';
}
function matchMarkup(){
 const b=state.battle;
 if(!b)return '<section class="battle-loading-state" role="status"><span class="battle-loading-spinner" aria-hidden="true"></span><span><strong>Preparing your duel</strong><small>'+e(state.error?'Match connection interrupted. Retry or return to challenges.':'Loading match information…')+'</small></span></section>'+btn('Retry connection','retry')+' '+btn('← Back to challenges','back');
 const phase=phaseFor(b);
 return '<div class="battle-match-title">'+heading('','Word Blitz Battle','Unit '+b.unitNumber+' · '+b.className)+pill(phase==='finished'?'FINISHED':phase==='ready'?'READY ROOM':phase==='question'?'LIVE BATTLE':'MATCH SETUP','battle-pill--phase')+'</div>'
  +matchup(b)+panel(battleContent(b,phase),'battle-panel--play battle-panel--'+phase)
  +(b.sandboxMatch?'<p role="note">Teacher sandbox battle · not counted in weekly rankings.</p>':'')+'<footer class="battle-match-footer">'+btn('← Back to challenges','back')+'<small>'+(simulated?'Simulated opponent':'Private server scoring')+' · No XP gained or lost</small></footer>';
}
function updateClock(){
 if(!root||!state.battle)return;
 const b=state.battle,phase=phaseFor(b);
 const countdown=root.querySelector('[data-countdown]');
 if(countdown){const value=String(seconds(b.startsAt));if(countdown.textContent!==value)countdown.textContent=value;}
 const clock=root.querySelector('[data-time-left]');
 if(clock){
  const remaining=seconds(b.endsAt),value=remaining+'s';
  if(clock.textContent!==value)clock.textContent=value;
  clock.closest('[data-timer]')?.classList.toggle('is-urgent',remaining<=10);
 }
 // Request new phase when client clock crosses a phase boundary, without
 // replacing an in-progress question or its answer buttons every tick.
 if((phase==='timeout'||phase==='question'&&root.querySelector('[data-countdown]')||phase==='countdown'&&(!root.querySelector('[data-countdown]')||seconds(b.startsAt)===0))&&!state.polling&&!state.busy){
  if(Date.now()-state.boundaryAt>=1000&&!document.hidden){state.boundaryAt=Date.now();void refresh();}
 }
}
function patchMatchHud(b){
 const score=root.querySelector('[data-own-score]');
 if(score){const value=b.score+' <span>PTS</span>';if(score.innerHTML!==value)score.innerHTML=value;}
 const opp=root.querySelector('[data-rival-progress]');
 if(opp){const value=rivalProgress(b);if(opp.innerHTML!==value)opp.innerHTML=value;}
 const rivalScore=root.querySelector('[data-rival-score]');
 if(rivalScore&&rivalScore.textContent!==String(b.liveOpponentScore))rivalScore.textContent=b.liveOpponentScore;
 updateClock();
}
function lobbySignature(lobby,board){
 return JSON.stringify({classId:state.classId,
  avatarId:lobby?.avatarId,students:(lobby?.students??[]).map(s=>[s.id,s.display_name,s.avatarId]),
  pending:(lobby?.pending??[]).map(b=>[b.id,b.status,b.opponent_id]),
  active:(lobby?.active??[]).map(b=>[b.id,b.starts_at]),
  board});
}
async function refresh({force=false}={}){
 if(!state.profile||listeners.signal.aborted)return;
 if(state.busy||state.polling){if(force)state.pollAgain=true;return;}
 if(!force&&Date.now()<state.retryAt)return;
 const epoch=state.requestEpoch;
 const controller=new AbortController();
 state.readController=controller;
 state.polling=true;
 try{
  if(state.battleId){
   const id=state.battleId;
   const previous=state.battle?.id===id?state.battle:null;
   const includeAvatars=!previous||!Object.hasOwn(previous,'avatarId')||!Object.hasOwn(previous,'opponentAvatarId');
   const response=await api({action:'status',battleId:id,...(!includeAvatars?{includeAvatars:false}:{})},controller);
   const b={...previous,...response};
   if(epoch!==state.requestEpoch||id!==state.battleId||listeners.signal.aborted)return;
   state.failures=0;state.retryAt=0;
   if(simulated&&b.finished&&!state.battle?.finished)state.flash='';
   state.battle=b;
   if(state.error){state.error='';force=true;}
   if(b.startsAt || b.finished || b.status!=='accepted') {
    if(state.flash==='You’re ready! Waiting for the other player.')state.flash='';
   }
   const sig=matchSignature(b);
   if(state.viewKey!==sig)render(matchMarkup(),sig);
   else {patchMatchHud(b);if(force){const notices=root.querySelector('.battle-notices');if(notices)notices.outerHTML=message();}}
  }else if(state.classId){
   const classId=state.classId;
   const full=simulated||!state.lobby||Date.now()-state.rosterAt>=30000;
   const result=await (full?api({action:'lobby',classId},controller):api({action:'lobby_status',classId},controller).catch(error=>{
    if(controller.signal.aborted||error.message!=='Unknown action.')throw error;
    return api({action:'lobby',classId},controller);
   }));
   // Compatibility with a previous Edge deployment; do not discard cached roster.
   const lobby=full?result:{...state.lobby,...result};
   const board={ranking:state.board};
   if(epoch!==state.requestEpoch||classId!==state.classId||state.battleId||listeners.signal.aborted)return;
   state.failures=0;state.retryAt=0;if(full)state.rosterAt=Date.now();
   if(state.error){state.error='';force=true;}
   state.lobby=lobby;state.board=board.ranking??[];
   const accepted=(lobby.active??[]).find(b=>!b.starts_at&&b.id!==state.dismissedBattle);
   if(accepted){state.requestEpoch++;state.battleId=accepted.id;state.battle=null;render(matchMarkup(),'match-loading');state.pollAgain=true;return;}
   if(simulated){state.board=lobby.ranking;}
   else if(Date.now()-state.boardAt>20000){state.boardAt=Date.now();void api({action:'leaderboard',classId}).then(result=>{if(state.classId===classId&&!state.battleId){state.board=result.ranking??[];void refresh();}}).catch(()=>{});}
   for(const p of lobby.students??[])names.set(p.id,p.display_name);
   const sig=lobbySignature(lobby,state.board);
   // A teacher may have a student selecting a long name from the dropdown.
   // Never replace the focused select during background polling.
   const usingSelect=simulated?root.querySelector('.battle-picker[open]'):root?.querySelector('select:focus')||root?.querySelector('.battle-picker[open], .battle-picker:focus-within');
   if(!usingSelect&&(force||state.viewKey!==sig))render(lobbyMarkup(),sig);
  }
 }catch(err){
  if(epoch===state.requestEpoch&&!listeners.signal.aborted){state.error=err.message;
   state.failures++;state.retryAt=Date.now()+Math.min(8000,1000*2**Math.min(state.failures-1,3));
   if(!root.querySelector('.battle-alert'))root.querySelector('.battle-notices')?.insertAdjacentHTML('beforeend','<p class="battle-alert" role="alert">'+e(err.message)+'</p>');
  }
 }finally{if(state.readController===controller)state.readController=null;state.polling=false;if(state.pollAgain&&!state.busy){state.pollAgain=false;void refresh({force:true});}}
}
async function act(action,target){
 if(state.busy)return;
 if(action==='retry'){state.requestEpoch++;state.retryAt=0;state.readController?.abort();void refresh({force:true});return;}
 if(action==='back'){service.leave?.();state.flash='';state.dismissedBattle=state.battleId;state.requestEpoch++;state.readController?.abort();state.retryAt=0;state.battleId=null;state.battle=null;state.viewKey='';state.boardAt=0;render(lobbyMarkup(),'lobby-loading');void refresh({force:true});return;}
 if(action==='enter'){state.requestEpoch++;state.readController?.abort();state.retryAt=0;state.battleId=target.dataset.id;state.battle=null;render(matchMarkup(),'match-loading');void refresh({force:true});return;}
 let advanced=false;
 state.busy=true;state.requestEpoch++;state.readController?.abort();state.retryAt=0;state.error='';state.flash='';target.disabled=true;
  target.classList.add('is-battle-pending');target.setAttribute('aria-busy','true');
 try{
  if(action==='ready'){
   if(!state.battleId)return;
   const ready=await api({action:'ready',battleId:state.battleId});
   state.flash='You’re ready! Waiting for the other player.';
   if(state.battle&&typeof ready.ready==='boolean'){
    state.battle={...state.battle,ready:ready.ready,opponentReady:ready.opponentReady,startsAt:ready.startsAt,endsAt:ready.endsAt};
    render(matchMarkup(),matchSignature(state.battle));
   }
  }else if(action==='challenge'||action==='rematch'){
   if(action==='rematch'){state.opponent=state.battle.rivalId;state.unit=state.battle.unitNumber;}
   if(!state.opponent)throw new Error('Choose a classmate to challenge.');
   const created=await api({action:'challenge',classId:state.classId,opponentId:state.opponent,unitNumber:state.unit});
   if(listeners.signal.aborted)return;
   state.battleId=created.id;state.battle=null;render(matchMarkup(),'match-loading');
   state.flash='Challenge sent! Your classmate can accept it from the Arena.';
  }else if(['accept','decline','cancel'].includes(action)){
   const response=await api({action,battleId:target.dataset.id});
   if(action==='accept'){
    state.requestEpoch++;state.battleId=target.dataset.id;
    state.battle=response.match?.id===state.battleId?response.match:null;
    render(matchMarkup(),state.battle?matchSignature(state.battle):'match-loading');
   }
  }else if(action==='answer'){
   if(!state.battleId||!state.battle?.question)return;
   root.querySelectorAll('[data-battle-act="answer"]').forEach(el=>el.disabled=true);
   const result=await api({action:'answer',battleId:state.battleId,index:state.battle.answered,choice:Number(target.dataset.choice)});
   state.flash=result.correct?'Correct! +100 points':'Keep going — next question!';
   const progress=result.progress;
   if(progress?.id===state.battleId&&progress.answered===state.battle.answered+1){
    state.battle={...state.battle,...progress};
    render(matchMarkup(),matchSignature(state.battle));
    advanced=true;
   }
  }
 }catch(err){state.error=err.message;}
 finally{state.busy=false;target.disabled=false;target.classList.remove('is-battle-pending');target.removeAttribute('aria-busy');
  // Failed or legacy answers must remain retryable even if recovery is slow.
  if(action==='answer'&&!advanced)root.querySelectorAll('[data-battle-act="answer"]').forEach(el=>el.disabled=false);
 }
 if(listeners.signal.aborted)return;
 if(advanced){if(state.pollAgain){state.pollAgain=false;void refresh();}return;}
 state.viewKey='';
 await refresh({force:true});
}
async function start(){
 try{
  const profile=await service.profile();
  if(listeners.signal.aborted)return;
  state.profile=profile;
  const response=await api({action:'classes'});
  if(listeners.signal.aborted)return;
  state.classes=response.classes??[];
  if(!state.classes.length)throw new Error('You need an active class assignment to battle classmates.');
  state.classId=state.classes[0].id;
  const invite=simulated?null:new URLSearchParams(location.search).get('invite');
  if(invite){
   try{
    const match=await api({action:'status',battleId:invite});
    if(match.challengerId!==profile.id&&['pending','accepted'].includes(match.status)&&state.classes.some(c=>c.id===match.classId)){
     state.classId=match.classId;
     if(match.status==='accepted')state.battleId=match.id;
    }
   }catch{/* Expired or inaccessible invitation: show ordinary lobby. */}
  }
  render(lobbyMarkup(),'lobby-loading');
  await refresh({force:true});
  startTimers();
 }catch(err){
  if(listeners.signal.aborted)return;
  state.error=err.message;
  render(heading('BATTLE ARENA','Unable to start',err.message),'error');
 }
}
listen(root,'change',event=>{
 const target=event.target;
 if(target.matches?.('[data-battle-class]')){
  state.requestEpoch++;state.readController?.abort();state.retryAt=0;state.rosterAt=0;state.classId=target.value;state.boardAt=0;state.dismissedBattle=null;state.opponent='';state.lobby=null;state.board=[];
  render(lobbyMarkup(),'lobby-loading');void refresh({force:true});
 }else if(target.matches?.('[data-battle-unit]'))state.unit=Number(target.value);
 else if(target.matches?.('[data-battle-opponent]')){
  state.opponent=target.value;
  const peer=state.lobby?.students?.find(s=>s.id===state.opponent);
  const label=root.querySelector('[data-selected-opponent]');
  if(label)label.textContent=peer?.display_name??'Choose a classmate';
  const avatarLabel=root.querySelector('.battle-challenge-player:last-child .battle-avatar');
  if(avatarLabel)avatarLabel.outerHTML=portrait(peer?.display_name,'b','',peer?.avatarId);
  root.querySelector('[data-selected-title]').innerHTML=title(peer?.display_name);
  const send=root.querySelector('[data-battle-act="challenge"]');
  if(send)send.disabled=!state.opponent||peer?.availability==='Offline';
 }
});
listen(root,'click',event=>{
 const target=event.target.closest?.('[data-battle-act]');
 if(target)void act(target.dataset.battleAct,target);
});
listen(document,'click',event=>{for(const picker of root?.querySelectorAll('.battle-picker[open]')??[])if(!picker.contains(event.target))picker.open=false;});
function startTimers(){if(listeners.signal.aborted)return;if(!simulated&&!state.timer)state.timer=setInterval(()=>{if(!document.hidden&&!state.battle?.finished)void refresh();},2000);if(!state.clock)state.clock=setInterval(updateClock,250);}
listen(window,'pageshow',()=>{if(state.profile){startTimers();void refresh({force:true});}});
listen(window,'online',()=>void refresh({force:true}));
listen(document,'visibilitychange',()=>{if(!document.hidden)void refresh({force:true});});
function stopTimers(){
 if(state.timer)clearInterval(state.timer);
 if(state.clock)clearInterval(state.clock);
 state.timer=null;state.clock=null;
}
listen(window,'pagehide',stopTimers);
const unsubscribe=service.subscribe?.(()=>void refresh({force:true}));
void start();
return ()=>{
 listeners.abort();
 state.requestEpoch++;state.readController?.abort();
 unsubscribe?.();
 stopTimers();
 service.dispose?.();
};
}
