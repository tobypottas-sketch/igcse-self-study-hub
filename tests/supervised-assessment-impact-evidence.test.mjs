import test from 'node:test';import assert from 'node:assert/strict';
import {IMPACT_ADVANCED_ANALYSIS_ENABLED,IMPACT_METRICS,headlineComparison,impactPeriod,comparisonStatus,initialImpactLimitations} from '../src/assessment/impact-evidence.js';
const c={phase:'followup',paired:2,baselineAverage:15,followupAverage:0,changePercentagePoints:-15};
test('unmoderated or missing comparisons do not become headline growth',()=>{assert.equal(headlineComparison([c]).comparison,null);assert.equal(headlineComparison([{...c,moderatedComparable:true,paired:0}]).comparison,null);assert.equal(headlineComparison([{...c,moderatedComparable:true}]).comparison.changePercentagePoints,-15);assert.equal(headlineComparison([{...c,moderatedComparable:true},{...c,moderatedComparable:true}]).comparison,null);assert.equal(headlineComparison([c],{illustrative:true}).comparison,c);});
test('initial evidence scope distinguishes missing, engagement and independent writing',()=>{assert.equal(IMPACT_ADVANCED_ANALYSIS_ENABLED,false);assert.match(comparisonStatus(c),/not verified/);assert.match(comparisonStatus(c,{illustrative:true}),/synthetic/);assert.ok(IMPACT_METRICS.some(m=>m.name==='Writing attainment'&&m.limitation.includes('disabled')));assert.deepEqual(initialImpactLimitations(['Missing outcomes are not zero.','Usage groups are descriptive','Attainment bands use fixed baseline thresholds']),['Missing outcomes are not zero.']);assert.match(impactPeriod('2026-12-16T16:00:00Z',null),/17 Dec 2026/);});


import {canReportGrowth,matchedCoverage,comparisonExportRows} from '../src/assessment/impact-evidence.js';
test('unmoderated scores are suppressed in exported comparison, even if matched',()=>{
 const rows=comparisonExportRows('Baseline → follow-up',c);
 assert.equal(canReportGrowth(c),false);
 assert.equal(rows.find(r=>r[0]==='Matched change (percentage points)')[1],null);
 assert.equal(rows.find(r=>r[0]==='Matched baseline %')[1],null);
});
test('verified coverage reconciles with original eligible cohort and excludes detail on inconsistency',()=>{
 const valid={...c,moderatedComparable:true,missing:1,coverage:{baselineEligible:3,followupEligible:2,baselineCompleted:3,followupCompleted:2,followupOnlyEligible:0,excluded:{notEligibleAtFollowup:1,baselineIncomplete:0,baselineNotStarted:0,followupIncomplete:0,followupNotStarted:0}},distribution:{improved:0,unchanged:0,declined:2},matchedMarks:{maximum:10,baseline:1.5,followup:0}};
 assert.ok(matchedCoverage(valid));assert.equal(matchedCoverage({...valid,distribution:{improved:1,unchanged:0,declined:2}}),null);
 assert.equal(comparisonExportRows('Moderated',valid).find(r=>r[0]==='Matched follow-up %')[1],0);
 assert.equal(comparisonExportRows('Moderated',valid).find(r=>r[0]==='Declined')[1],2);
});
