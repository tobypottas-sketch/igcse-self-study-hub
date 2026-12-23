import {filterCurrentVerifiedAdaptiveEvidence} from '../vocabulary/adaptive-current-membership.js?v=adaptive-v3-2c-v1';
import {fetchAllRows} from '../vocabulary/teacher-paging.js?v=bounded-reporting-pages-v1';
import {buildMeritStatus,numberedMeritAlerts} from '../vocabulary/merits.js?v=adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2';
import {validateMeritCoverageSnapshot} from '../reporting/merit-coverage-snapshot.js?v=adaptive-v3-2c-v1';

// Homepage notifier fast path. Stale coverage or a missing RPC uses the legacy
// loader; authorization and other failures are never masked.
export async function loadFastMeritSnapshot(client,{all=false,fallback}={}){
  const {data,error}=await client.rpc('read_fast_merit_inputs',{p_all:all});
  if(error){
    if(error.code==='PGRST202'&&typeof fallback==='function')return fallback();
    throw error; // Never mask an authorization failure.
  }
  if(data?.state==='stale'){
    if(typeof fallback!=='function')throw Error('Merit coverage is stale');
    return fallback();
  }
  return decodeReadySnapshot(data);
}

// A matching token is valid only for the in-memory snapshot that supplied it.
export async function refreshFastMeritSnapshot(client,{all=false,fallback,previous=null,revision=null,onScopeChange}={}){
  let sentRevision=previous ? revision : null;
  const read = p_revision => client.rpc('read_conditional_merit_inputs',{p_all:all,p_revision});
  let {data,error}=await read(sentRevision);
  if(error?.code==='PGRST202'){
    return {snapshot:await loadFastMeritSnapshot(client,{all,fallback}),revision:null};
  }
  if(error)throw error;
  if(data?.state==='scope_changed'){
    if(!sentRevision)throw Error('Invalid merit scope response');
    onScopeChange?.();
    sentRevision=null;
    ({data,error}=await read(null));
    if(error)throw error;
  }
  if(data?.state==='stale'){
    if(typeof fallback!=='function')throw Error('Merit coverage is stale');
    return {snapshot:await fallback(),revision:null};
  }
  if(data?.state==='unchanged'){
    if(!sentRevision||data.revision!==sentRevision)throw Error('Invalid unchanged merit snapshot');
    return {snapshot:previous,revision:sentRevision};
  }
  if(data?.state==='numbered') return {snapshot:decodeReadySnapshot(data),revision:null};
  if(typeof data?.revision!=='string'||!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(data.revision))throw Error('Invalid merit revision');
  return {snapshot:decodeReadySnapshot(data),revision:data.revision};
}

export function numberedMeritAlertsWithDates(data){
  const snapshot=numberedMeritAlerts(data);
  const earnings=new Map(data.students.map(row=>[row.studentId,row.pendingEarnings]));
  return {...snapshot,students:snapshot.students.map(row=>Array.isArray(earnings.get(row.studentId))?{...row,pendingMeritEarnings:earnings.get(row.studentId)}:row)};
}
function decodeReadySnapshot(data){
  if(data?.state==='numbered')return numberedMeritAlertsWithDates(data.numbered);
  if(data?.state!=='ready')throw Error('Invalid merit snapshot');
  const input=data.inputs;
  if(!input||!['students','missions','mastery','awards','occurrences'].every(k=>Array.isArray(input[k]))||!Number.isInteger(input.assignedClassCount))throw Error('Incomplete merit inputs');
  if(!validateMeritCoverageSnapshot({version:data.version,units:data.coverage},input.occurrences))throw Error('Invalid merit coverage');
  if(input.adaptiveCompletions!=null&&!Array.isArray(input.adaptiveCompletions))throw Error('Invalid adaptive merit inputs');
  const students=input.students.map(s=>({id:s.id,displayName:s.display_name,className:s.class_name,meritPathwaysRequired:s.merit_pathways_required}));
  const occurrences=input.occurrences.map(o=>({occurrenceId:o.occurrence_id,unitNumber:o.unit_number,vocabularyId:o.vocabulary_id}));
  const status=buildMeritStatus({students,occurrences,unitMastery:input.mastery,missions:input.missions,awards:input.awards,coverageByUnit:data.coverage,adaptiveCompletions:input.adaptiveCompletions??[]});
  const alerts=status.filter(s=>s.pendingNumbers.length).map(s=>({studentId:s.studentId,displayName:s.displayName,className:students.find(t=>t.id===s.studentId)?.className,pendingMerits:s.pendingNumbers.length,pendingMeritNumbers:s.pendingNumbers}));
  return {students:alerts,pendingMerits:alerts.reduce((n,s)=>n+s.pendingMerits,0),assignedClassCount:input.assignedClassCount};
}
