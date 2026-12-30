// Private review preparation, not automatic semantic approval.
import {readFile,writeFile,realpath} from 'node:fs/promises';
import {dirname,relative,isAbsolute,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[“”‘’]/g,'"').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const fingerprint=q=>JSON.stringify([q.unit,norm(q.prompt),...q.options.map(norm).sort()]);
// Compare prompt and correct answer independently of distractor edits, IDs and option order.
const stem=q=>JSON.stringify([q.unit,norm(q.prompt),norm(q.options[q.correct])]);
const digest=q=>createHash('sha256').update(JSON.stringify([q.unit,q.kind,q.prompt,q.options,q.correct])).digest('hex');
export function prepareReview(rows,retired=[],demo=[]){
 const blocked=new Set([...retired,...demo].map(stem));
 const seen=new Set(),families=new Map(),reasons=new Map();
 const mark=(q,reason)=>{const a=reasons.get(q.id)??[];a.push(reason);reasons.set(q.id,a);};
 for(const q of rows){
  const key=fingerprint(q);
  if(seen.has(key))mark(q,'duplicate');
  seen.add(key);
  if(blocked.has(stem(q)))mark(q,'retired-or-demo-stem');
  if(q.kind==='gap'&&(q.prompt.match(/____/g)??[]).length!==1)mark(q,'invalid-blank');
  if(q.options.some(o=>!norm(o))||new Set(q.options.map(norm)).size!==4)mark(q,'invalid-options');
  if(q.kind==='term'&&q.options.some(o=>new RegExp('(?:^| )'+norm(o).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?: |$)').test(norm(q.prompt))))mark(q,'answer-leakage-or-distractor-in-prompt');
  if(q.familyId){const a=families.get(q.familyId)??[];a.push(q);families.set(q.familyId,a);}
 }
 for(const family of families.values())if(family.length!==4||family.some(q=>reasons.has(q.id)))for(const q of family)mark(q,'family-rejected');
 const eligible=rows.filter(q=>!reasons.has(q.id));
 const packet=eligible.map(q=>({...q,reviewDigest:digest(q),reviewStatus:'pending',reviewChecklist:['exactly one correct answer','grammatical fit of every option','plausible distractors','faithful meaning and context','suitable reading load','no obvious clue or near-duplicate']}));
 const totals={};for(const list of reasons.values())for(const r of new Set(list))totals[r]=(totals[r]??0)+1;
 const units={};for(const q of eligible)units[q.unit]=(units[q.unit]??0)+1;
 return {packet,summary:{input:rows.length,eligible:eligible.length,rejected:rows.length-eligible.length,reasons:totals,units,retiredCompared:retired.length,demoCompared:demo.length,semanticApproval:false}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [input,output,retiredFile,demoFile]=process.argv.slice(2);
 if(!input||!output||!demoFile)throw Error('Supply candidates, external review output, retired bank (or --diagnostic-no-retired), and demo JSON');
 const parent=await realpath(dirname(resolve(output))),dest=resolve(parent,output.split(/[\\/]/).pop()),rel=relative(root,dest);
 if(!isAbsolute(rel)&&!rel.startsWith('../'))throw Error('Review packets must stay outside repository');
 const load=async p=>JSON.parse(await readFile(p,'utf8'));
 const {packet,summary}=prepareReview(await load(input),retiredFile==='--diagnostic-no-retired'?[]:await load(retiredFile),await load(demoFile));
 await writeFile(dest,JSON.stringify(packet),{flag:'wx',mode:0o600});
 console.log(JSON.stringify(summary,null,2));
}
