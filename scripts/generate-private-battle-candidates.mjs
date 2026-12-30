// Candidate generator only. Never write authenticated questions inside the repository.
import { readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validateBattleQuestion } from './build-battle-banks.mjs';
import { reciprocalCandidates } from './build-reciprocal-battle-candidates.mjs';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const releaseDir = new URL('../content/vocabulary/releases/', import.meta.url);
const norm = s => String(s ?? '').normalize('NFKC').toLowerCase().trim().replace(/[\s.,;:!?]+$/u,'').replace(/\s+/g,' ');
const signature = q => JSON.stringify([norm(q.prompt), ...q.options.map(norm).sort()]);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const blanks = (text,target) => {
 if (!text || !target) return null;
 const re = new RegExp('(?<![\\p{L}\\p{N}])'+esc(target)+'(?![\\p{L}\\p{N}])','giu');
 if ([...text.matchAll(re)].length !== 1) return null;
 return text.replace(re,'____');
};

export function collectCandidates(unit) {
 const candidates = [], seen = new Set();
 const add = (occ,kind,route,prompt,answer,wrong) => {
  if (typeof answer !== 'string' || !Array.isArray(wrong) || wrong.length !== 3 ||
      wrong.some(w=>typeof w !== 'string') || !prompt || prompt.includes('{term}')) return;
  const q = {unit:unit.unitNumber,kind,prompt,options:[answer,...wrong],correct:0};
  if (!validateBattleQuestion(q) || q.options.some(o=>!norm(o))) return;
  const key = signature(q);
  if (seen.has(key)) return;
  seen.add(key);
  candidates.push({...q,occurrenceId:occ.occurrenceId,route,reviewRequired:true});
 };
 for (const occ of unit.occurrences.filter(o=>o.status==='live')) {
  const item = unit.items.find(i=>i.vocabularyId===occ.vocabularyId);
  const sense = item?.senses.find(s=>s.senseId===occ.senseId);
  if (!sense) continue;
  add(occ,'meaning','definition','What does “'+item.term+'” mean?',sense.meaning,sense.misleadingDistractors);
  for (const c of sense.masteryContexts ?? []) {
   if (!c.text || c.text.split(/\s+/).length>22) continue;
   add(occ,'meaning','contextual-meaning',c.text+' — What does “'+item.term+'” mean here?',c.meaning,c.wrongMeanings);
  }
  for (const row of sense.gapDistractors ?? []) {
   const c = unit.contexts.find(x=>x.contextId===row.contextId && x.occurrenceId===occ.occurrenceId && x.type==='gap_fill');
   if (!c || norm(c.targetRewrite)!==norm(row.answer)) continue;
   const prompt = blanks(c.text,row.answer);
   if (!prompt || prompt.split(/\s+/).length>22) continue;
   add(occ,'gap','context-gap',prompt,row.answer,row.wrong);
  }
  for (const a of unit.activities ?? []) {
   const d=a.activityData;
   if (a.contentType!=='writing_set'||d?.taskType!=='improve_vocabulary'||d.primaryEvidenceTargetId!==occ.vocabularyId||d.acceptedAnswers?.length!==1) continue;
   if (!d.prompt||!d.sourceText||d.sourceText.split(/\s+/).length>20) continue;
   add(occ,'term','precision',d.prompt+' '+d.sourceText,d.acceptedAnswers[0],d.distractors);
  }
 }
 return candidates;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 const output=process.argv[2];
 if (!output) throw Error('Supply a new candidate JSON path outside the repository.');
 const parent=await realpath(dirname(resolve(output)));
 const dest=resolve(parent,output.split(/[\\/]/).pop());
 const rel=relative(root,dest);
 if (!isAbsolute(rel)&&!rel.startsWith('../')) throw Error('Private candidates must stay outside the repository.');
 const candidates=[];
 for (const file of (await readdir(releaseDir)).filter(f=>/^unit-\d+\.js$/.test(f)).sort()) {
  const {default:unit}=await import(new URL(file,releaseDir));
  if(unit.status==='live') candidates.push(...collectCandidates(unit),...reciprocalCandidates(unit));
 }
 // Opaque IDs avoid revealing the target or correct option. Review metadata is deliberately not a release-bank schema.
 const rows=candidates.map(q=>({...q,id:'integrity-v3-'+randomUUID()}));
 await writeFile(dest,JSON.stringify(rows),{flag:'wx',mode:0o600});
 const counts={};
 for(const q of rows){counts[q.unit]??={total:0};counts[q.unit].total++;counts[q.unit][q.route]=(counts[q.unit][q.route]??0)+1;}
 console.log(JSON.stringify({candidateCount:rows.length,counts,reviewRequired:true},null,2));
}
