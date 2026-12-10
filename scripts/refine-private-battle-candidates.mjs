// Refine by rejection, not cosmetic padding. Retain only original reviewed wording.
// This is a candidate filter, not semantic approval or a release-bank generator.
import {readFile,writeFile,realpath} from 'node:fs/promises';
import {dirname,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
export function shapeSignature(q){
 const chars=q.options.map(s=>[...s].length), words=q.options.map(s=>s.trim().split(/\s+/).length);
 const mean=chars.reduce((a,b)=>a+b,0)/4;
 const detail=q.options.map(s=>(s.match(/[,;]|\b(?:that|which|who|when|because|although|such as)\b/gi)??[]).length);
 const features=[chars,words,detail,chars.map(v=>Math.abs(v-mean))];
 // Describe the correct option's rank and ties for each heuristic.
 return features.map(xs=>[xs.filter(x=>x<xs[q.correct]).length,xs.filter(x=>x===xs[q.correct]).length].join(':')).join('|');
}
function score(q){
 const chars=q.options.map(s=>[...s].length), words=q.options.map(s=>s.trim().split(/\s+/).length);
 const mean=chars.reduce((a,b)=>a+b,0)/4;
 const features=[chars,chars.map(x=>-x),words,words.map(x=>-x),q.options.map(s=>(s.match(/[,;]|\b(?:that|which|who|when|because|although|such as)\b/gi)??[]).length),chars.map(x=>Math.abs(x-mean))];
 return features.map(xs=>xs[q.correct]===Math.max(...xs)?1/xs.filter(x=>x===Math.max(...xs)).length:0);
}
export function refine(rows){
 // Work independently per unit and route. Use equal-target weighting matching the simulator.
 // Greedy pruning retains original language and prioritises lexical coverage.
 const groups=new Map();
 for(const q of rows.filter(q=>!q.familyId)){const key=q.unit+'/'+q.route;const g=groups.get(key)??[];g.push({...q,shape:score(q)});groups.set(key,g);}
 const retained=[],report=[];
 // Reciprocal families must remain complete. Validate their symmetry before retaining.
 const families=new Map();
 for(const q of rows.filter(q=>q.familyId)){const a=families.get(q.familyId)??[];a.push(q);families.set(q.familyId,a);}
 for(const family of families.values()){
  if(family.length!==4||new Set(family.map(q=>q.correct)).size!==4||new Set(family.map(q=>JSON.stringify(q.options))).size!==1||new Set(family.map(q=>q.occurrenceId)).size!==4)throw Error('Invalid reciprocal family');
  retained.push(...family);
 }
 for(const [key,source] of groups){
  let pool=[...source];
  const counts=()=>{const m=new Map();for(const q of pool)m.set(q.occurrenceId,(m.get(q.occurrenceId)??0)+1);return m;};
  const means=()=>{const m=counts(), sums=Array(6).fill(0);for(const q of pool)q.shape.forEach((v,k)=>sums[k]+=v/m.get(q.occurrenceId));return sums.map(v=>v/m.size);};
  while(pool.length>=10){
   const current=means();
   const weights=current.map(v=>Math.max(0,v-.265));
   if(!weights.some(Boolean))break;
   const m=counts();
   // Rank candidates by excess bias. Avoid dropping the last item for a term when possible.
   const ranked=pool.map((q,i)=>({i,rank:q.shape.reduce((s,v,k)=>s+weights[k]*(v-current[k]),0)-(m.get(q.occurrenceId)===1?.015:0)})).sort((a,b)=>b.rank-a.rank||a.i-b.i);
   if(ranked[0].rank<=0)break;
   pool.splice(ranked[0].i,1);
  }
  const final=pool.length?means():[];
  // Reject an entire unresolved slice instead of concealing it in global averages.
  const accepted=pool.length>=10&&final.every(v=>v<=.265);
  if(accepted)retained.push(...pool.map(({shape,...q})=>q));
  report.push({slice:key,before:source.length,after:accepted?pool.length:0,distinctTargets:accepted?counts().size:0,expectedRates:final.map(v=>+(v*100).toFixed(2)),accepted});
 }
 return {retained,report};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const input=process.argv[2],output=process.argv[3];
 if(!input||!output)throw Error('Provide input and new output file paths outside repository');
 const parent=await realpath(dirname(resolve(output))),dest=resolve(parent,output.split(/[\\/]/).pop()),rel=relative(root,dest);
 if(!isAbsolute(rel)&&!rel.startsWith('../'))throw Error('Private bank must remain outside repository');
 const rows=JSON.parse(await readFile(input,'utf8'));
 if(!Array.isArray(rows)||rows.some(q=>q.reviewRequired!==true))throw Error('Expected review-only candidates');
 const {retained,report}=refine(rows);
 await writeFile(dest,JSON.stringify(retained),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({before:rows.length,after:retained.length,slices:report,reviewRequired:true},null,2));
}
