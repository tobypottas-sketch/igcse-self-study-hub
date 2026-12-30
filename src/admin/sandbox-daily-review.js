// Local-only fictional review preview. No network, storage, XP or merits.
const samples=Object.freeze([
 ['congestion','A situation in which roads are crowded and traffic moves slowly.'],
 ['commute','Travel regularly between home and work or school.'],
 ['efficient','Achieving a result without wasting time, energy or resources.'],
 ['reliable','Able to be trusted to work consistently.'],
 ['sustainable','Able to continue without exhausting resources.'],
 ['destination','The place to which someone is travelling.'],
 ['accessible','Easy to reach, enter or use.'],
 ['affordable','Reasonably priced; not too expensive.'],
 ['alternative','Another option that can be chosen instead.'],
 ['infrastructure','Basic systems and facilities needed for a society to operate.']
]);
const norm=x=>String(x??'').normalize('NFKC').trim().toLowerCase().replace(/[.!?,;:]+$/u,'').replace(/\s+/g,' ');
export function createSandboxDailyReview(){
 let index=0,feedback=null;const results=[];
 return {
  view(){return {total:samples.length,completed:results.length,correct:results.filter(r=>r.correct).length,
   done:index===samples.length,prompt:samples[index]?.[1]??null,feedback:feedback?{...feedback}:null,
   reinforcement:index===samples.length?results.filter(r=>!r.correct).map(r=>r.word):[]};},
  submit(answer){if(feedback||index>=samples.length||typeof answer!=='string'||!norm(answer)||answer.length>500)return false;
   const word=samples[index][0];feedback={word,correct:norm(answer)===word};results.push(feedback);return true;},
  next(){if(!feedback)return false;index++;feedback=null;return true;}
 };
}
const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mountSandboxDailyReview(root,{onBack}){
 const session=createSandboxDailyReview();
 let started=false;
 function draw(){
  const v=session.view();
  root.innerHTML='<section class="sandbox-hub sandbox-review"><button type="button" class="sandbox-tool" data-review-back>← Back to Student Sandbox</button><header class="sandbox-hero"><div><h1>Your Daily Review</h1><p>Strengthen what you have learned.</p></div><span class="sandbox-mode">Sample data</span></header><section class="sandbox-review-panel">'+
  (!started?'<h2>Ready to review?</h2><p>10 vocabulary targets · independent recall</p><p>Type the word that matches each definition. Your first answer counts.</p><button class="button button--primary" data-review-start>Start Daily Review</button>':
  v.done?'<h2>Review complete</h2><p role="status"><strong>'+v.correct+' / '+v.total+'</strong> independently recalled ('+Math.round(v.correct/v.total*100)+'%)</p><h3>Words to reinforce</h3><p>'+ (v.reinforcement.length?v.reinforcement.map(escape).join(', '):'None in this sample session.')+'</p><button class="button button--primary" data-review-back>Return to Sandbox</button>':
  '<p class="sandbox-review-progress">Question '+(v.feedback?v.completed:v.completed+1)+' of '+v.total+'</p><progress max="'+v.total+'" value="'+v.completed+'" aria-label="Review progress"></progress><h2>'+escape(v.prompt)+'</h2>'+
  (v.feedback?'<div role="status" class="sandbox-review-feedback"><strong>'+(v.feedback.correct?'Correct — well recalled.':'Not quite. The word is '+escape(v.feedback.word)+'.')+'</strong><p>'+(v.feedback.correct?'In a live review, successful recall can extend the interval.':'In a live review, this word would return sooner.')+'</p></div><button class="button button--primary" data-review-next>Continue</button>':
  '<form data-review-form><label for="sandbox-review-answer">Type the word</label><input id="sandbox-review-answer" name="answer" required maxlength="500" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="button button--primary" type="submit">Check answer</button></form>'))+
  '<p class="sandbox-note">Fictional preview only. No learning records, XP or merits are saved.</p></section></section>';
  for(const b of root.querySelectorAll('[data-review-back]'))b.onclick=onBack;
  const start=root.querySelector('[data-review-start]');if(start)start.onclick=()=>{started=true;draw();};
  const next=root.querySelector('[data-review-next]');if(next){next.onclick=()=>{session.next();draw();};next.focus();}
  const form=root.querySelector('[data-review-form]');if(form){form.onsubmit=e=>{e.preventDefault();if(session.submit(form.elements.answer.value))draw();};form.elements.answer.focus();}
 }
 draw();
}
