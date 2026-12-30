import {escapeHtml as e} from '../views/html.js';
const genres={email_writing:'email',review_writing:'review',essay_writing:'essay'};
const limit=/\b(?:Write (?:about |between )?|(?:Word count|Target)\s*:\s*)\d+\s*(?:to|and|–|—|-)\s*\d+\s+words\b[.!]?/i;
const range=/\b\d+\s*(?:to|and|–|—|-)\s*\d+\s+words\b/i;
const marks=/\b(?:You will receive|You can receive|You can get|You will be awarded|Up to)\b[^]*?\b6\s+marks?\b[^]*?\b9\s+marks?\b[^.]*[.]?/i;
const intro=/\b(?:In your (?:email|review|essay),? you (?:must|should):|Ideas to consider:)/i;
function support(text){
 text=text.trim();if(!text)return [];
 const m=text.match(intro),out=[];
 if(m){out.push(...support(text.slice(0,m.index)));out.push({kind:'p',text:m[0]});text=text.slice(m.index+m[0].length).trim();}
 if(!text)return out;
 const lines=text.split(/\r?\n/);
 if(lines.filter(x=>/^\s*[•*-]\s+/.test(x)).length>=2){
  let pre=[],items=[];for(const line of lines){if(/^\s*[•*-]\s+/.test(line))items.push(line.replace(/^\s*[•*-]\s+/,''));else if(items.length)items[items.length-1]+='\n'+line;else pre.push(line);}
  if(pre.join('\n').trim())out.push({kind:'p',text:pre.join('\n').trim()});out.push({kind:'ul',items:items.map(v=>v.trim())});
 }else if(text.includes(';')&&(m||/^(?:Describe|Explain|Discuss|Give|Say|Comment|Evaluate|Suggest|Consider|Briefly|Include)\b/i.test(text)))out.push({kind:'ul',items:text.split(';').map(v=>v.trim()).filter(Boolean)});
 else out.push({kind:'p',text});
 return out;
}
export function parseExamTask(task,key,{wordRange=[120,160]}={}){
 const original=String(task??''),genre=genres[key],text=original.trim(),blocks=[];
 if(!text||!genre)return {original,recognized:false,blocks};
 const specials=[...text.matchAll(new RegExp(limit.source,'gi')),...text.matchAll(new RegExp(marks.source,'gi'))].sort((a,b)=>a.index-b.index);
 const first=specials[0]?.index??text.length,body=text.slice(0,first).trim();
 const sentences=body.split(/(?<=[.!?])\s+(?=[A-Z])|(?<=[.!?][’”"'])\s+(?=[A-Z])/);
 let pos=sentences.findIndex(s=>new RegExp('^Write (?:an? |your |a short )?(?:informal )?'+genre+'\\b','i').test(s));
 if(pos<0)pos=sentences.findIndex(s=>new RegExp('\\bwrite (?:an? |your |a short )?(?:informal )?'+genre+'\\b','i').test(s));
 if(pos<0)return {original,recognized:false,blocks};
 if(pos)blocks.push({kind:'p',text:sentences.slice(0,pos).join(' ')});
 blocks.push({kind:'strong',text:sentences[pos]});blocks.push(...support(sentences.slice(pos+1).join(' ')));
 let cursor=first;
 for(const token of specials){if(token.index<cursor)continue;blocks.push(...support(text.slice(cursor,token.index)));blocks.push({kind:limit.test(token[0])?'strong':'p',text:token[0]});cursor=token.index+token[0].length;}
 blocks.push(...support(text.slice(cursor)));
 if(!range.test(text)&&wordRange.length===2&&wordRange.every(Number.isInteger)&&wordRange[0]>0&&wordRange[1]>=wordRange[0])blocks.push({kind:'strong',text:'Write between '+wordRange[0]+' and '+wordRange[1]+' words.',added:true});
 if(!(/\b6 marks?\b/i.test(text)&&/\b9 marks?\b/i.test(text)))blocks.push({kind:'p',text:'You will receive up to 6 marks for the content of your '+genre+', and up to 9 marks for the language used.',added:true});
 return {original,recognized:true,blocks};
}
export function renderExamTask(task,key,options){
 const p=parseExamTask(task,key,options);if(!p.recognized)return '<div class="wa-original-task">'+e(p.original)+'</div>';
 return '<div class="wa-original-task wa-exam-task">'+p.blocks.map(b=>b.kind==='ul'?'<ul>'+b.items.map(i=>'<li>'+e(i)+'</li>').join('')+'</ul>':'<p>'+(b.kind==='strong'?'<strong>'+e(b.text)+'</strong>':e(b.text))+'</p>').join('')+'</div>';
}
export function installExamTaskStyles(doc){if(doc.getElementById('wa-exam-task-shared-style'))return;const el=doc.createElement('style');el.id='wa-exam-task-shared-style';el.textContent='.wa-original-task{background:#f4f6f7;border-radius:10px;padding:14px;white-space:pre-wrap;overflow-wrap:anywhere;color:#103440;font:500 .95rem/1.6 Inter,system-ui,sans-serif}.wa-exam-task{white-space:normal;display:grid;gap:12px;padding:18px}.wa-exam-task p,.wa-exam-task li{margin:0;font-size:.95rem;line-height:1.55;color:#103440;font-weight:500}.wa-exam-task ul{margin:0;padding-inline-start:24px;display:grid;gap:8px;list-style:disc}.wa-exam-task strong{font-weight:750}';doc.head.append(el);}
export function mountExamTask(host,task,key,options){installExamTaskStyles(host.ownerDocument);host.innerHTML=renderExamTask(task,key,options);}
