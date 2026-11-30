import { plannerContent } from '../vocabulary/data.js?v=meaning-recovery-v1';
import { evaluateUnitReadiness } from '../vocabulary/pathway-readiness.js?v=meaning-recovery-v1';
import { VOCABULARY_PATHWAYS } from '../vocabulary/pathway-model.js';

// Bump when the canonical readiness rules change. The publisher additionally
// records the source commit for auditing. Never accept a mismatched version.
export const MERIT_COVERAGE_VERSION = 'canonical-readiness-v1';
const ids = VOCABULARY_PATHWAYS.map(p => p.id);
const sorted = rows => [...rows].map(String).sort();

export function buildMeritCoverageSnapshot({occurrences,items,contexts,activities}) {
  const units = {};
  const unitNumbers = [...new Set(occurrences.map(o=>o.unit_number))].sort((a,b)=>a-b);
  for (const unit of unitNumbers) {
    const rows=occurrences.filter(o=>o.unit_number===unit).sort((a,b)=>a.position_in_unit-b.position_in_unit || String(a.occurrence_id).localeCompare(String(b.occurrence_id)));
    const words=new Set(rows.map(o=>o.vocabulary_id)),targets=new Set(rows.map(o=>o.occurrence_id));
    const content=plannerContent({occurrences:rows,items:items.filter(i=>words.has(i.vocabulary_id)),contexts:contexts.filter(c=>targets.has(c.occurrence_id)),activities:activities.filter(a=>a.unit_number===unit)});
    const readiness=evaluateUnitReadiness({content});
    units[unit]=Object.fromEntries(ids.map(id=>{
      const p=readiness.pathways[id];
      return [id,{available:p.live,occurrenceIds:p.live?p.servedOccurrenceIds:[]}];
    }));
  }
  return {version:MERIT_COVERAGE_VERSION,units};
}

// Reject incomplete or obsolete coverage instead of silently treating it as
// unrestricted coverage. Freshness against a database snapshot is checked
// separately by the consumer before calling this function.
export function validateMeritCoverageSnapshot(snapshot, occurrences) {
  if(snapshot?.version!==MERIT_COVERAGE_VERSION||!snapshot.units||typeof snapshot.units!=='object')return false;
  const byUnit=new Map();
  for(const o of occurrences){
    const unit=String(o.unit_number??o.unitNumber);
    if(!byUnit.has(unit))byUnit.set(unit,new Set());
    byUnit.get(unit).add(String(o.occurrence_id??o.occurrenceId));
  }
  if(JSON.stringify(sorted(Object.keys(snapshot.units)))!==JSON.stringify(sorted(byUnit.keys())))return false;
  for(const [unit,targets] of byUnit){
    const paths=snapshot.units[unit];
    if(!paths||JSON.stringify(sorted(Object.keys(paths)))!==JSON.stringify(sorted(ids)))return false;
    for(const id of ids){
      const p=paths[id];
      if(typeof p?.available!=='boolean'||!Array.isArray(p.occurrenceIds))return false;
      const unique=new Set(p.occurrenceIds);
      if(unique.size!==p.occurrenceIds.length||[...unique].some(id=>typeof id!=='string'||!targets.has(id)))return false;
      if(p.available!==Boolean(unique.size))return false;
    }
  }
  return true;
}
