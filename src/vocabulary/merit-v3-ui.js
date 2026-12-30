// Shared student, staff-preview and isolated public-demo presentation.
// Only the caller supplies authoritative data; this module never makes network calls.
const VERSION='school-merit-v3-2026-12';
const valid=balance=>balance?.policyVersion===3 &&
 Number.isSafeInteger(balance.creditUnits)&&balance.creditUnits>=0&&balance.creditUnits<120 &&
 Number.isSafeInteger(balance.awarded)&&balance.awarded>=0 &&
 Array.isArray(balance.pendingNumbers);
const escape=text=>String(text).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export const simulatedMeritV3Balance=Object.freeze({
  policyVersion:3,mode:'active',creditUnits:75,meritUnits:120,stageUnits:15,
  pendingNumbers:[3],awarded:2,earnedToday:1,newStagesToday:5,
  exceptionalActivity:false,meritIntroAcknowledged:false
});
export function meritV3Presentation(balance) {
  if(!valid(balance))return null;
  const units=balance.creditUnits;
  const percent=Math.round(100*units/120);
  const exact=units%15===0;
  return {units,percent,exact,stageCount:exact?units/15:null,
    pending:balance.pendingNumbers.length,confirmed:balance.awarded,
    label:exact?`${units/15} / 8 new stages`:`${percent}% toward your next merit`};
}
const meter=(progress,title)=>`<div class="mv3-meter" role="progressbar" aria-label="${escape(title)}"
 aria-valuemin="0" aria-valuemax="120" aria-valuenow="${progress.units}">
  <span class="mv3-meter__fill" style="width:${progress.units/120*100}%"></span>
 </div>`;
const symbol=`<svg viewBox="0 0 80 80" aria-hidden="true" focusable="false"><defs><linearGradient id="mv3gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff1b9"/><stop offset=".55" stop-color="#ecc16a"/><stop offset="1" stop-color="#aa7023"/></linearGradient></defs><path fill="#1b3f63" d="M15 5h17l8 18 8-18h17L53 36H27z"/><circle cx="40" cy="48" r="25" fill="url(#mv3gold)" stroke="#f8dfaa" stroke-width="3"/><circle cx="40" cy="48" r="19" fill="none" stroke="#9d691e" stroke-width="2"/><path fill="#fff5d5" d="m40 31 5.1 10.1 11.2 1.6-8.1 7.9 1.9 11.2L40 56.6l-10.1 5.2 1.9-11.2-8.1-7.9 11.2-1.6z"/></svg>`;
function dialogMarkup(progress,preview){
 return `<div class="mv3-dialog-layer" data-mv3-layer>
   <section class="mv3-dialog" role="dialog" aria-modal="true" aria-labelledby="mv3-heading" aria-describedby="mv3-intro" tabindex="-1">
    <div class="mv3-dialog__art">${symbol}</div>
    <p class="mv3-eyebrow">${preview?'DEMO · EXAMPLE ONLY':'CAMBRIDGE IGCSE ESL 0511 · VOCABULARY'}</p>
    <h2 id="mv3-heading">How to earn school merits</h2>
    <p id="mv3-intro">Your vocabulary learning can earn real school merits!</p>
    <div class="mv3-rule"><strong>8</strong><span>new learning stages<br><b>= 1 school merit</b></span></div>
    <p class="mv3-stage-intro">Successfully complete a new stage:</p>
    <div class="mv3-stages"><span>Recognise</span><span>Match</span><span>Apply</span><span>Recall</span><span>Mastery</span></div>
    <div class="mv3-personal"><div><strong>Your progress</strong><b>${escape(progress.label)}</b></div>
      ${meter(progress,'Progress to your next school merit')}
    </div>
    <p class="mv3-reminder"><strong>Remember:</strong> Progress carries forward every day. Repeating completed stages earns no extra merit credit. Your teacher confirms your merits. School merits are different from Hub XP.</p>
    <p class="mv3-adaptive-note">Verified adaptive challenges can credit the specific stages they demonstrate.</p>
    <button type="button" class="mv3-dismiss" data-mv3-dismiss>Got it!</button>
   </section>
 </div>`;
}
export function renderMeritV3Home({root,balance,studentId,preview=false,client=null,
  autoOpen=true,acknowledge=null}={}) {
 const progress=meritV3Presentation(balance);
 if(!progress || !root?.querySelector?.('.vocab-shell--home'))return null;
 const shell=root.querySelector('.vocab-shell--home');
 const html=`<section class="mv3-home" aria-label="School merit progress">
   <div class="mv3-home__art">${symbol}</div>
   <div class="mv3-home__main"><div class="mv3-home__top">
       <span class="mv3-eyebrow">SCHOOL MERIT PROGRESS ${preview?'· SIMULATED':''}</span>
       <strong>${escape(progress.label)}</strong>
     </div>
     ${meter(progress,'Progress towards your next school merit')}
     <p>${progress.pending} awaiting teacher confirmation · ${progress.confirmed} confirmed school merits</p>
   </div>
   <button class="mv3-help" type="button" data-mv3-help>How to Earn Merits</button>
 </section>`;
 const existing=shell.querySelector('.mv3-home');
 if(existing)existing.remove();
 const anchor=shell.querySelector('.vocab-progress-entry');
 if(anchor)anchor.insertAdjacentHTML('beforebegin',html);
 else shell.insertAdjacentHTML('afterbegin',html);
 const help=shell.querySelector('[data-mv3-help]');
 const key=`vocabulary-merit-intro:${VERSION}:${String(studentId||'demo')}`;
 let locallyAcknowledged=false;
 try{locallyAcknowledged=localStorage.getItem(key)==='1'}catch{}
 let rememberedFocus=null;
 const close=(persist)=>{
   const layer=root.querySelector('[data-mv3-layer]');
   if(!layer)return;
   layer.remove();
   shell.inert=false;
   rememberedFocus?.focus?.({preventScroll:true});
   if(persist){
     try{localStorage.setItem(key,'1')}catch{}
     if(!preview && typeof acknowledge==='function')
       Promise.resolve().then(()=>acknowledge()).catch(()=>{});
   }
 };
 const show=()=>{
   if(root.querySelector('[data-mv3-layer]'))return;
   rememberedFocus=document.activeElement instanceof HTMLElement?document.activeElement:help;
   shell.insertAdjacentHTML('afterend',dialogMarkup(progress,preview));
   const layer=root.querySelector('[data-mv3-layer]');
   shell.inert=true;
   const btn=layer.querySelector('[data-mv3-dismiss]');
   btn.addEventListener('click',()=>close(true));
   layer.addEventListener('keydown',event=>{
     if(event.key==='Escape'){event.preventDefault();close(true);}
     if(event.key==='Tab'){event.preventDefault();btn.focus();}
   });
   btn.focus({preventScroll:true});
 };
 help?.addEventListener('click',show);
 if(autoOpen && !balance.meritIntroAcknowledged && !locallyAcknowledged)
   show();
 return {show,close};
}
