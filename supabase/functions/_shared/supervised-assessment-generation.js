// Trusted server-only generation from a teacher-moderated, versioned bank.
// No question bank or accepted forms are shipped to the client.
// Each candidate represents one active sense with a validated question per family.
import {validateAssessment} from './supervised-assessment-marking.js';
const types=['spelling','meaning','context'];
const ages=['recent','previous','older'];
const normalize=s=>s.normalize('NFC').trim().toLowerCase();
export const assessmentDefaults=Object.freeze({durationSeconds:420,counts:Object.freeze({spelling:10,meaning:5,context:5}),weights:Object.freeze({recent:50,previous:30,older:20})});
function quotas(total,weights){
 const sum=ages.reduce((a,k)=>a+weights[k],0);
 if(sum<=0||ages.some(k=>!Number.isFinite(weights[k])||weights[k]<0))throw new Error('INVALID_WEIGHTS');
 const values=ages.map(k=>({k,exact:total*weights[k]/sum}));
 const result=Object.fromEntries(values.map(x=>[x.k,Math.floor(x.exact)]));
 const remainder=total-Object.values(result).reduce((a,b)=>a+b,0);
 values.sort((a,b)=>(b.exact-Math.floor(b.exact))-(a.exact-Math.floor(a.exact)));
 for(let i=0;i<remainder;i++)result[values[i].k]++;
 return result;
}
export function generateSupervisedAssessment({bank,counts=assessmentDefaults.counts,weights=assessmentDefaults.weights,benchmark=null,idFactory,random=Math.random}){
 if(!Array.isArray(bank)||typeof idFactory!=='function'||typeof random!=='function'||types.some(k=>!Number.isInteger(counts[k])||counts[k]<0))throw new Error('INVALID_BLUEPRINT');
 const total=types.reduce((n,k)=>n+counts[k],0);
 if(total<1||total>100)throw new Error('INVALID_BLUEPRINT');
 if(benchmark!==null&&(!Array.isArray(benchmark)||benchmark.length!==total||new Set(benchmark).size!==total))throw new Error('INVALID_BENCHMARK');
 const seen=new Set();
 const candidates=bank.filter(c=>{
  if(!c||typeof c.occurrenceKey!=='string'||!c.occurrenceKey||seen.has(c.occurrenceKey))throw new Error('INVALID_BANK');
  seen.add(c.occurrenceKey);
  return c.active===true&&c.moderated===true&&typeof c.catalogueVersion==='string'&&c.catalogueVersion&&ages.includes(c.age);
 });
 const required=benchmark?null:quotas(total,weights);
 const slots=types.flatMap(type=>Array(counts[type]).fill(type));
 const pool=benchmark?candidates.filter(c=>benchmark.includes(c.occurrenceKey)):candidates;
 if(benchmark&&pool.length!==total)throw new Error('BENCHMARK_UNAVAILABLE');
 function usable(c,type){
  const q=c.questions?.[type];
  if(!q||!Array.isArray(q.accepted)||q.accepted.length===0||q.accepted.some(a=>typeof a!=='string'||!normalize(a)))return false;
  if(type==='spelling')return typeof q.teacherWord==='string'&&q.accepted.some(a=>normalize(a)===normalize(q.teacherWord));
  // Conservative typed-answer prompts only; no auto-generated distractors.
  return typeof q.prompt==='string'&&q.prompt.trim()&&q.reviewedUnambiguous===true&&
    !q.accepted.some(a=>normalize(q.prompt).includes(normalize(a)));
 }
 const shuffled=pool.map(c=>({c,rank:random()})).sort((a,b)=>a.rank-b.rank).map(x=>x.c);
 // Bounded backtracking avoids silently changing the requested mix.
 let search=0;
 function solve(index,available,remaining){
  if(index===slots.length)return [];
  if(++search>25000)throw new Error('BLUEPRINT_SEARCH_LIMIT');
  const type=slots[index];
  for(const c of available){
   if((remaining&&remaining[c.age]===0)||!usable(c,type))continue;
   const next=remaining?{...remaining,[c.age]:remaining[c.age]-1}:null;
   const tail=solve(index+1,available.filter(x=>x!==c),next);
   if(tail)return [{c,type},...tail];
  }
  return null;
 }
 const selected=solve(0,shuffled,required);
 if(!selected)throw new Error('INSUFFICIENT_MODERATED_CONTENT');
 const items=selected.map(({c,type},i)=>{
   const q=c.questions[type];
   return {id:idFactory(),type,prompt:type==='spelling'?`Word ${i+1}`:q.prompt,
     accepted:[...q.accepted],occurrenceKey:c.occurrenceKey,catalogueVersion:c.catalogueVersion,
     ...(type==='spelling'?{teacherWord:q.teacherWord,teacherExample:q.teacherExample??null}:{})};
 });
 validateAssessment(items);
 return items;
}
