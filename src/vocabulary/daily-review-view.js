// Pilot view: only uses the injected server-backed session, never sample answers.
// Not mounted in production until backend release gates pass.
export function mountDailyReview(root,{session,onBack,sandbox=false}){
 let disposed=false,draft='';
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function draw(){
  if(disposed)return;
  const v=session.view();
  const disabled=v.busy?' disabled':'';
  const excluded=v.genuine&&v.invalidated?'<p class="sandbox-note">'+v.invalidated+' review(s) unavailable because eligibility or content changed. Not counted as incorrect.</p>':'';
  const error=v.error?'<p role="alert">'+esc(v.error)+'</p>':'';
  let body='';
  if(v.phase==='idle')body='<h2>Ready to review?</h2><p>Retrieve vocabulary you have previously learned. Up to ten targets per school day.</p><button type="button" class="button button--primary" data-load'+disabled+'>'+(v.busy?'Loading…':v.error?'Try again':'Start Daily Review')+'</button>';
  if(v.phase==='empty')body='<h2>You are up to date</h2><p>No eligible reviews are due today.</p>';
  if(v.phase==='question'||v.phase==='feedback'){
   body='<p class="sandbox-review-progress">Question '+Math.min(v.total,v.completed+(v.phase==='question'?1:0))+' of '+v.total+'</p><progress max="'+v.total+'" value="'+v.completed+'" aria-label="Review progress"></progress><h2>'+esc(v.question?.prompt)+'</h2>';
   if(v.phase==='feedback')body+='<div role="status" class="sandbox-review-feedback"><strong>'+(v.feedback.correct?'Correct — well recalled.':'Not quite. The word is '+esc(v.feedback.correctWord)+'. It will return for reinforcement.')+'</strong></div><button class="button button--primary" type="button" data-next>Continue</button>';
   else if(v.canRetry)body+='<p>Your first response is awaiting confirmation.</p><button type="button" class="button button--primary" data-retry'+disabled+'>'+(v.busy?'Confirming…':'Retry submission')+'</button>';
   else body+='<form data-answer><label for="daily-review-answer">Type the word</label><input id="daily-review-answer" name="answer" required maxlength="500" autocomplete="off" autocapitalize="none" spellcheck="false" value="'+esc(draft)+'"'+disabled+'><button type="submit" class="button button--primary"'+disabled+'>Check answer</button></form>';
  }
  if(v.phase==='complete')body='<h2>Review complete</h2><p role="status"><strong>'+v.correct+' / '+v.total+'</strong> independently recalled ('+Math.round(v.correct/v.total*100)+'%)</p><p>'+ (v.total-v.correct)+' require reinforcement.</p><p>'+ (v.reinforcement?.length?'Words to reinforce: '+esc(v.reinforcement.join(', ')):'')+'</p><p>These results reflect this review session, not overall vocabulary mastery.</p>';
  root.innerHTML='<section class="sandbox-hub sandbox-review"><button type="button" class="sandbox-tool" data-back'+(v.busy||v.canRetry&&!v.genuine?' disabled':'')+'>← Back</button><header class="sandbox-hero"><div><h1>Your Daily Review</h1><p>Strengthen what you have learned.</p>'+ (sandbox?'<p>Administrator test mode · synthetic questions and results only</p>':'')+'</div></header><section class="sandbox-review-panel" aria-busy="'+v.busy+'">'+error+body+excluded+'</section></section>';
  const bind=(selector,fn)=>{const el=root.querySelector(selector);if(el)el.onclick=fn;};
  async function act(fn){const p=fn();draw();try{await p;}finally{draw();}}
  bind('[data-back]',()=>{disposed=true;onBack?.();});
  bind('[data-load]',()=>void act(session.load));
  bind('[data-retry]',()=>void act(session.retry));
  bind('[data-next]',()=>{draft='';session.next();draw();});
  const form=root.querySelector('[data-answer]');
  if(form){form.onsubmit=e=>{e.preventDefault();draft=form.elements.answer.value;void act(()=>session.submit(draft));};if(!v.busy)form.elements.answer.focus();}
 }
 draw();return ()=>{disposed=true;};
}
