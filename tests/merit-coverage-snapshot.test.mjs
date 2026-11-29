import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { loadReleases } from '../scripts/vocabulary-releases.mjs';
import { releasePlannerContent } from '../content/vocabulary/readiness-report.js';
import { evaluateUnitReadiness } from '../src/vocabulary/pathway-readiness.js';
import { precomputeMeritCoverage } from '../scripts/precompute-merit-coverage.mjs';
import { validateMeritCoverageSnapshot,MERIT_COVERAGE_VERSION } from '../src/reporting/merit-coverage-snapshot.js';

function rawRelease(release){
  return {
    occurrences:release.occurrences.map(o=>({occurrence_id:o.occurrenceId,vocabulary_id:o.vocabularyId,unit_number:o.unitNumber,unit_title:o.unitTitle,set_number:o.setNumber,position_in_unit:o.positionInUnit,sense_id:o.senseId})),
    items:release.items.map(i=>({vocabulary_id:i.vocabularyId,term:i.term,part_of_speech:i.partOfSpeech,core_meaning:i.coreMeaning,senses:i.senses,word_family:i.wordFamily,collocations:i.collocations})),
    contexts:release.contexts.map(c=>({context_id:c.contextId,vocabulary_id:c.vocabularyId,occurrence_id:c.occurrenceId,sense_id:c.senseId,context_type:c.type,prompt_text:c.text,target_rewrite:c.targetRewrite,accepted_answers:c.acceptedAnswers,misconception_category:c.misconceptionCategory})),
    activities:release.activities.map(a=>({activity_content_id:a.activityContentId,unit_number:a.unitNumber,content_type:a.contentType,activity_data:a.activityData,status:a.status}))
  };
}
test('offline precomputation preserves canonical full readiness for every released unit',async()=>{
  const releases=await loadReleases();
  const catalogue={occurrences:[],items:[],contexts:[],activities:[]};
  for(const {release} of releases){
    const raw=rawRelease(release);
    for(const key of Object.keys(catalogue))catalogue[key].push(...raw[key]);
  }
  catalogue.items=[...new Map(catalogue.items.map(i=>[i.vocabulary_id,i])).values()];
  const start=performance.now();
  const snapshot=precomputeMeritCoverage({fingerprint:'a'.repeat(64),catalogue});
  console.log('Offline coverage calculation ms: '+(performance.now()-start).toFixed(1)+'; bytes: '+JSON.stringify(snapshot).length);
  assert.equal(snapshot.fingerprint,'a'.repeat(64));
  for(const {release,unitNumber} of releases){
    const canonical=evaluateUnitReadiness({content:releasePlannerContent(release)});
    const expected=Object.fromEntries(Object.entries(canonical.pathways).map(([id,p])=>[id,{available:p.live,occurrenceIds:p.live?p.servedOccurrenceIds:[]}]));
    assert.deepEqual(snapshot.units[unitNumber],expected,'unit '+unitNumber);
  }
  assert.equal(validateMeritCoverageSnapshot(snapshot,catalogue.occurrences),true);
  const wrong=structuredClone(snapshot);wrong.version='old';
  assert.equal(validateMeritCoverageSnapshot(wrong,catalogue.occurrences),false);
  const missing=structuredClone(snapshot);delete missing.units[releases[0].unitNumber];
  assert.equal(validateMeritCoverageSnapshot(missing,catalogue.occurrences),false);
  const unknown=structuredClone(snapshot);unknown.units[releases[0].unitNumber].meaning={available:true,occurrenceIds:['unknown']};
  assert.equal(validateMeritCoverageSnapshot(unknown,catalogue.occurrences),false);
});
test('refuse absent fingerprint or incomplete export',()=>{
  assert.throws(()=>precomputeMeritCoverage({catalogue:{}}),/fingerprint/);
  assert.throws(()=>precomputeMeritCoverage({fingerprint:'b'.repeat(64),catalogue:{}}),/Incomplete/);
  assert.equal(validateMeritCoverageSnapshot({version:MERIT_COVERAGE_VERSION,units:{}},[{unitNumber:1,occurrenceId:'a'}]),false);
});
