// Credential-free offline build. The output is NOT authoritative until every
// planner input is checked against a consistent live catalogue export.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadReleases} from './vocabulary-releases.mjs';
import {plannerContent} from '../src/vocabulary/data.js';
import {buildMeritCoverageSnapshot,validateMeritCoverageSnapshot} from '../src/reporting/merit-coverage-snapshot.js';

export function rawRelease(release){
 return {
 occurrences:release.occurrences.map(o=>({occurrence_id:o.occurrenceId,vocabulary_id:o.vocabularyId,unit_number:o.unitNumber,unit_title:o.unitTitle,set_number:o.setNumber,position_in_unit:o.positionInUnit,sense_id:o.senseId})),
 items:release.items.map(i=>({vocabulary_id:i.vocabularyId,term:i.term,part_of_speech:i.partOfSpeech,core_meaning:i.coreMeaning,senses:i.senses,word_family:i.wordFamily,collocations:i.collocations})),
 contexts:release.contexts.map(c=>({context_id:c.contextId,vocabulary_id:c.vocabularyId,occurrence_id:c.occurrenceId,sense_id:c.senseId,context_type:c.type,prompt_text:c.text,target_rewrite:c.targetRewrite??null,accepted_answers:c.acceptedAnswers,misconception_category:c.misconceptionCategory??null})),
 activities:release.activities.map(a=>({activity_content_id:a.activityContentId,unit_number:a.unitNumber,content_type:a.contentType,activity_data:a.activityData,status:a.status}))
 };
}
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
export function plannerFingerprint(raw){
 const content=plannerContent(raw);
 const fields={occurrences:'occurrenceId',items:'vocabularyId',contexts:'contextId',activities:'activityContentId'};
 const normalized=Object.fromEntries(Object.entries(fields).map(([key,id])=>[key,content[key].slice().sort((a,b)=>String(a[id]).localeCompare(String(b[id])))]));
 return createHash('sha256').update(JSON.stringify(canonical(normalized))).digest('hex');
}
export async function buildReleaseCandidate(){
 const catalogue={occurrences:[],items:[],contexts:[],activities:[]};
 for(const {release} of await loadReleases()){
   const raw=rawRelease(release);
   for(const k of Object.keys(catalogue))catalogue[k].push(...raw[k]);
 }
 const items=new Map();
 for(const item of catalogue.items){
  const previous=items.get(item.vocabulary_id);
  if(previous&&JSON.stringify(canonical(previous))!==JSON.stringify(canonical(item)))throw Error('Conflicting released vocabulary item');
  items.set(item.vocabulary_id,item);
 }
 catalogue.items=[...items.values()];
 const snapshot=buildMeritCoverageSnapshot(catalogue);
 if(!validateMeritCoverageSnapshot(snapshot,catalogue.occurrences))throw Error('Invalid release coverage');
 return {fingerprint:plannerFingerprint(catalogue),...snapshot};
}
export function verifyLiveCandidate(candidate,source){
 if(!source?.revision||!source.catalogue||!['occurrences','items','contexts','activities'].every(k=>Array.isArray(source.catalogue[k])))throw Error('Incomplete live export');
 if(candidate.fingerprint!==plannerFingerprint(source.catalogue))throw Error('Live catalogue differs from released content; refusing publication');
 if(!validateMeritCoverageSnapshot(candidate,source.catalogue.occurrences))throw Error('Invalid candidate');
 // Recompute from live input at the trusted boundary, not merely trust an artifact.
 const actual=buildMeritCoverageSnapshot(source.catalogue);
 if(JSON.stringify(canonical(actual.units))!==JSON.stringify(canonical(candidate.units)))throw Error('Coverage mismatch');
 return {p_revision:source.revision,p_version:actual.version,p_coverage:actual.units};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const output=process.argv[2];
 if(!output)throw Error('Output file required');
 const candidate=await buildReleaseCandidate();
 fs.writeFileSync(output,JSON.stringify(candidate)+'\n');
 console.log('Candidate built for',Object.keys(candidate.units).length,'units; fingerprint',candidate.fingerprint);
}
