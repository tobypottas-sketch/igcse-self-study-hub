// Construct reciprocal concept families from the curated curriculum.
// Every option in a family is the correct answer exactly once per variant.
// Candidate status only: distinct meanings and grammar still require semantic review.
import {battleConceptSets} from './battle-concept-sets.mjs';
import {validateBattleQuestion} from './build-battle-banks.mjs';
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().trim().replace(/[\s.,;:!?]+$/u,'').replace(/\s+/g,' ');
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const contains=(s,t)=>new RegExp('(?<![\\p{L}\\p{N}])'+escape(t)+'(?![\\p{L}\\p{N}])','iu').test(s);
export function reciprocalCandidates(unit){
 const byTerm=new Map();
 for(const o of unit.occurrences.filter(o=>o.status==='live')){
  const item=unit.items.find(i=>i.vocabularyId===o.vocabularyId),sense=item?.senses.find(s=>s.senseId===o.senseId);
  if(sense)byTerm.set(item.term,{o,item,sense});
 }
 const output=[],seen=new Set();
 function addFamily(entries,kind,route,options,prompts,variant){
  if(options.some(x=>!x)||prompts.some(x=>!x||x.split(/\s+/).length>32)||new Set(prompts.map(norm)).size!==4)return;
  const rows=entries.map(({o},correct)=>({unit:unit.unitNumber,kind,prompt:prompts[correct],options:[...options],correct,occurrenceId:o.occurrenceId,route,reviewRequired:true}));
  if(!rows.every(validateBattleQuestion))return;
  const keys=rows.map(q=>JSON.stringify([norm(q.prompt),...q.options.map(norm).sort()]));
  // Never keep a partial family, since that would reintroduce structural bias.
  if(keys.some(k=>seen.has(k)))return;
  keys.forEach(k=>seen.add(k));
  const familyId='u'+unit.unitNumber+'-family-'+output.length+'-'+variant;
  output.push(...rows.map(q=>({...q,familyId})));
 }
 for(const terms of battleConceptSets[unit.unitNumber]??[]){
  const entries=terms.map(t=>byTerm.get(t));
  if(entries.some(x=>!x)||new Set(entries.map(x=>x.item.partOfSpeech)).size!==1)continue;
  const definitions=[entries.map(x=>x.sense.meaning),...Array.from({length:2},(_,i)=>entries.map(x=>x.sense.masteryContexts?.[i]?.meaning))];
  definitions.forEach((defs,i)=>{
   if(defs.some(d=>!d||terms.some(t=>contains(d,t)))||new Set(defs.map(norm)).size!==4)return;
   addFamily(entries,'term','reciprocal-term',terms,defs.map(d=>'Which term means “'+d+'”?'),'term'+i);
   addFamily(entries,'meaning','reciprocal-meaning',defs,terms.map(t=>'What does “'+t+'” mean?'),'meaning'+i);
   const contexts=entries.map(x=>x.sense.masteryContexts?.[i]?.text);
   if(contexts.every((c,j)=>c&&contains(c,terms[j])&&terms.every((t,k)=>j===k||!contains(c,t)))){
    addFamily(entries,'meaning','reciprocal-context',defs,contexts.map((c,j)=>c+' — Meaning of “'+terms[j]+'”?'),'context'+i);
   }
  });
 }
 return output;
}
