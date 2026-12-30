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

test('Class Overview reuses revision-matched coverage and batches the canonical fallback',async()=>{
  const {loadOverviewCoverage}=await import('../src/reporting/overview-coverage.js');
  const {loadReportingCoverage}=await import('../src/reporting/pathway-coverage.js');
  const releases=await loadReleases();
  const catalogue={occurrences:[],items:[],contexts:[],activities:[]};
  for(const {release} of releases){
    const raw=rawRelease(release);
    for(const key of Object.keys(catalogue))catalogue[key].push(...raw[key]);
  }
  catalogue.items=[...new Map(catalogue.items.map(i=>[i.vocabulary_id,i])).values()];
  const tables={vocabulary_unit_occurrences:catalogue.occurrences,vocabulary_items:catalogue.items,
    vocabulary_contexts:catalogue.contexts,vocabulary_unit_activities:catalogue.activities};
  const snapshot=precomputeMeritCoverage({fingerprint:'b'.repeat(64),catalogue});
  function clientFixture({published=false}={}){
    const stats={requests:0,rows:0,bytes:0};
    let revision='revision-1',failItems=false;
    return {stats,changeRevision(){revision='revision-2';},failItems(){failItems=true;},from(table){
      let rows=table==='merit_catalogue_revision'?[{revision}]:
        table==='merit_catalogue_snapshot'?(published?[{revision,version:snapshot.version,coverage:snapshot.units}]:[]):tables[table];
      assert.ok(rows,table);
      const q={select(){return q;},order(){return q;},
        eq(key,value){if(key!=='status'&&key!=='active')rows=rows.filter(row=>row[key]===value);return q;},
        in(key,values){rows=rows.filter(row=>values.includes(row[key]));return q;},
        async range(from,to){
          const data=rows.slice(from,to+1);
          stats.requests++;stats.rows+=data.length;stats.bytes+=Buffer.byteLength(JSON.stringify(data));
          await new Promise(resolve=>setTimeout(resolve,80));
          if(failItems&&table==='vocabulary_items')return {error:{code:'57014'}};
          return {data,count:rows.length};
        }};
      return q;
    }};
  }
  const legacy=clientFixture(),fallback=clientFixture(),fast=clientFixture({published:true});
  const time=async work=>{const start=performance.now();const value=await work();return {value,ms:Math.round(performance.now()-start)};};
  const [before,batched,published]=await Promise.all([
    time(()=>loadReportingCoverage(legacy,catalogue.occurrences.map(o=>({unitNumber:o.unit_number,occurrenceId:o.occurrence_id})))),
    time(()=>loadOverviewCoverage(fallback,catalogue.occurrences,'revision-1')),
    time(()=>loadOverviewCoverage(fast,catalogue.occurrences,'revision-1'))
  ]);
  assert.deepEqual(batched.value,before.value);
  assert.deepEqual(published.value,snapshot.units);
  assert.ok(fallback.stats.requests<legacy.stats.requests);
  assert.equal(fast.stats.requests,2);
  assert.ok(fast.stats.bytes<legacy.stats.bytes/10);
  console.log('Coverage transport fixture',JSON.stringify({
    legacy:{...legacy.stats,ms:before.ms},batched:{...fallback.stats,ms:batched.ms},
    published:{...fast.stats,ms:published.ms}
  }));
  await loadOverviewCoverage(fast,catalogue.occurrences,'revision-1');
  assert.equal(fast.stats.requests,2);
  fast.changeRevision();
  await loadOverviewCoverage(fast,catalogue.occurrences,'revision-2');
  assert.equal(fast.stats.requests,4);
  await assert.rejects(loadOverviewCoverage(clientFixture({published:true}),catalogue.occurrences,'old'),/changed/);
  const parallel=clientFixture({published:true});
  assert.deepEqual(await loadOverviewCoverage(parallel,catalogue.occurrences,'revision-1',(_,work)=>work(),{
    data:[{revision:'revision-1',version:snapshot.version,coverage:snapshot.units}]
  }),snapshot.units);
  assert.equal(parallel.stats.requests,1,'prefetched current snapshot needs only final revision validation');
  const stale=clientFixture();
  const staleCoverage=structuredClone(snapshot.units);
  staleCoverage[Object.keys(staleCoverage)[0]].meaning={available:false,occurrenceIds:[]};
  assert.deepEqual(await loadOverviewCoverage(stale,catalogue.occurrences,'revision-1',(_,work)=>work(),{
    data:[{revision:'old',version:snapshot.version,coverage:staleCoverage}]
  }),before.value,'stale prefetched coverage must never determine mastery');

  const denied=clientFixture();denied.failItems();
  await assert.rejects(loadOverviewCoverage(denied,catalogue.occurrences,'revision-1'),{code:'57014'});
});
