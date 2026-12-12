// Aggregate diagnostic only; no private prompts, options, IDs or answer keys in output.
import {readFileSync} from 'node:fs';
import {validateBattleQuestion} from './build-battle-banks.mjs';
const rows=JSON.parse(readFileSync(process.argv[2],'utf8'));
const strategies=['longestChars','shortestChars','longestWords','shortestWords','detail','outlier','A','B','C','D','random'];
const strict=process.argv.includes('--strict');
let state=20261210;
const rng=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/2**32);
const shuffle=a=>{const b=[...a];for(let i=b.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[b[i],b[j]]=[b[j],b[i]];}return b;};
const counts=new Map();
function record(key,options,correct){
 let row=counts.get(key);
 if(!row){row={n:0,wins:Object.fromEntries(strategies.map(s=>[s,0]))};counts.set(key,row);}
 row.n++;
 const chars=options.map(s=>[...s].length),words=options.map(s=>s.trim().split(/\s+/).length);
 const mean=chars.reduce((a,b)=>a+b,0)/4;
 const scores=[chars,chars.map(x=>-x),words,words.map(x=>-x),options.map(s=>(s.match(/[,;]|\b(?:that|which|who|when|because|although|such as)\b/gi)??[]).length),chars.map(x=>Math.abs(x-mean))];
 scores.forEach((values,k)=>{
  const max=Math.max(...values),ties=values.flatMap((x,i)=>x===max?[i]:[]);
  // Fractional ties estimate the expected success of uniformly random tie breaking.
  if(ties.includes(correct))row.wins[strategies[k]]+=1/ties.length;
 });
 row.wins['ABCD'[correct]]++;row.wins.random+=.25;
}
const eligible=rows.filter(q=>q.reviewRequired===true&&validateBattleQuestion(q));
if(eligible.length!==rows.length)throw Error('Candidate structural validation failed');
const coverage={};
let rounds=0;
for(let unit=1;unit<=13;unit++){
 const candidates=eligible.filter(q=>q.unit===unit);
 const groups=new Map();
 for(const q of candidates){const g=groups.get(q.occurrenceId)??[];g.push(q);groups.set(q.occurrenceId,g);}
 if(groups.size<10)throw Error('Insufficient distinct vocabulary targets in unit '+unit);
 coverage[unit]={questions:candidates.length,distinctTargets:groups.size,routes:{}};
 for(const q of candidates)coverage[unit].routes[q.route]=(coverage[unit].routes[q.route]??0)+1;
 for(let r=0;r<800;r++){
  // Uniform question sampling matches the existing production selector exactly.
  // Distinct target coverage is audited separately; duplicate targets may occur in a round.
  for(const q of shuffle(candidates).slice(0,10)){
   const order=shuffle([0,1,2,3]),opts=order.map(i=>q.options[i]),correct=order.indexOf(q.correct);
   for(const k of ['overall','unit-'+unit,'route-'+q.route,'unit-'+unit+'/'+q.route])record(k,opts,correct);
  }
  rounds++;
 }
}
const reports=Object.fromEntries([...counts].map(([k,v])=>[k,{n:v.n,...Object.fromEntries(strategies.map(s=>[s,+(100*v.wins[s]/v.n).toFixed(2)]))}]));
const flags=[];
for(const [slice,row] of Object.entries(reports)){
 // Repeated observations are not independent evidence of semantic question quality.
 // Flag material effect sizes, not significance computed from repeated rounds.
 for(const strategy of strategies.filter(x=>x!=='random')){
  if(row.n>=100&&row[strategy]>30)flags.push({slice,strategy,successPct:row[strategy],n:row.n});
 }
}
console.log(JSON.stringify({rounds,questionsPresented:rounds*10,coverage,overall:reports.overall,perRoute:Object.fromEntries(Object.entries(reports).filter(([k])=>k.startsWith('route-'))),perUnit:Object.fromEntries(Object.entries(reports).filter(([k])=>/^unit-\d+$/.test(k))),flags,reviewRequired:true,releaseReady:false},null,2));

if(strict&&(flags.length||Object.values(coverage).some(v=>v.questions<100)))throw Error('Candidate fairness or coverage gate failed');
