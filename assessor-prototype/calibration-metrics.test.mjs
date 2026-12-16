import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCalibration} from './calibration-metrics.mjs';
const provenance={rubricVersion:'0511-2024',modelVersion:'synthetic-v1',promptVersion:'fixture'};
const cases=[{id:'a',type:'email',source:'fictional',teacherConfirmed:true,task:'Invite a friend.',response:'Come on Saturday.',reference:{content:3,language:4,contentRationale:'Relevant invitation with limited detail.',languageRationale:'Clear sentence.'}},{id:'b',type:'review',source:'fictional',teacherConfirmed:true,task:'Review a park.',response:'Not relevant.',reference:{content:0,language:0,contentRationale:'No creditable task response.',languageRationale:'No creditable response.'}}];
const run=(caseId,repeat,status,marks,quotes)=>({caseId,repeat,status,marks,quotes,provenance});
const complete=(c,r,content,language,quotes)=>run(c,r,'complete',{content,language,total:content+language},quotes);
test('counts true zero, signed error, band boundary, exact evidence and missing runs',()=>{
 const x=evaluateCalibration({provenance,cases,runs:[complete('a',1,2,5,['Come on Saturday.','invented']),complete('a',2,3,5,[]),complete('b',1,0,0,[])]});
 assert.deepEqual(x.overall.firstRun.content,{n:2,exact:1,withinOne:2,sameBand:1,meanSignedError:-0.5});
 assert.equal(x.overall.firstRun.language.meanSignedError,0.5);
 assert.deepEqual(x.overall.repeatability,{comparableScripts:1,exactScripts:0,withinOneScripts:1});
 assert.deepEqual(x.overall.evidence,{exactQuotes:1,quoteCount:2,completeWithoutQuotes:2});
 assert.equal(x.overall.missingRuns,1); assert.equal(x.byType.essay.firstRun.content.meanSignedError,null);
 assert.equal(JSON.stringify(x).includes('Come on Saturday'),false);
});
test('failed and partial runs are not zeros and cannot contribute marks',()=>{
 const x=evaluateCalibration({provenance,cases,runs:[run('a',1,'partial',null),run('b',1,'failed',null)]});
 assert.equal(x.overall.firstRun.content.n,0);assert.equal(x.overall.firstRun.content.meanSignedError,null);assert.equal(x.overall.partialRuns,1);assert.equal(x.overall.failedRuns,1);assert.equal(x.overall.missingRuns,2);
 assert.throws(()=>evaluateCalibration({provenance,cases,runs:[run('a',1,'partial',{content:0,language:0})]}),/cannot contribute/);
});
test('rejects unconfirmed teacher reference, duplicates, mixed versions and wrong totals',()=>{
 assert.throws(()=>evaluateCalibration({provenance,cases:[{...cases[0],teacherConfirmed:false}],runs:[]}),/confirmed teacher/);
 const r=complete('a',1,2,4,[]);
 assert.throws(()=>evaluateCalibration({provenance,cases,runs:[r,r]}),/identity/);
 assert.throws(()=>evaluateCalibration({provenance,cases,runs:[{...r,provenance:{...provenance,modelVersion:'other'}}]}),/version mismatch/);
 assert.throws(()=>evaluateCalibration({provenance,cases,runs:[{...r,marks:{content:2,language:4,total:0}}]}),/Invalid complete mark/);
});
