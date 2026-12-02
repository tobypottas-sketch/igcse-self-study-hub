import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReleaseCandidate,plannerFingerprint,verifyLiveCandidate} from '../scripts/build-merit-release-candidate.mjs';
import {MERIT_COVERAGE_VERSION} from '../src/reporting/merit-coverage-snapshot.js';
test('release candidate is generated without database secrets',async()=>{
 const candidate=await buildReleaseCandidate();
 assert.match(candidate.fingerprint,/^[a-f0-9]{64}$/);
 assert.ok(Object.keys(candidate.units).length>=10);
});
test('trusted verification rejects changed content and forged coverage',()=>{
 const catalogue={occurrences:[],items:[],contexts:[],activities:[]};
 const candidate={fingerprint:plannerFingerprint(catalogue),version:MERIT_COVERAGE_VERSION,units:{}};
 const source={revision:'11111111-1111-4111-8111-111111111111',catalogue};
 assert.deepEqual(verifyLiveCandidate(candidate,source),{p_revision:source.revision,p_version:MERIT_COVERAGE_VERSION,p_coverage:{}});
 assert.throws(()=>verifyLiveCandidate({...candidate,fingerprint:'bad'},source),/differs/);
 assert.throws(()=>verifyLiveCandidate({...candidate,units:{1:{}}},source),/Invalid/);
});
