import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {findChromium,loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),pw=loadPlaywright(),executablePath=await findChromium(),evidence=process.env.CYCLE_EVIDENCE_DIR;
if(evidence)await mkdir(evidence,{recursive:true});
const fixture=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><div id="app"></div><script type="module">
import {mountAssessmentTeacher} from '/src/assessment/teacher-view.js';
const drafts=[{id:'a',title:'Baseline draft',state:'draft',questionCount:12,durationSeconds:600},{id:'b',title:'Follow-up draft',state:'draft',questionCount:12,durationSeconds:600},{id:'c',title:'Delayed draft',state:'draft',questionCount:12,durationSeconds:600}];
let cycles=[];window.calls=[];
const uid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const records=[0,1].map(i=>({studentId:uid(1),submissionId:uid(10+i),attemptId:uid(20+i),condition:'supervised_independent',supervisionVerified:true,captureVerified:true,capturedAt:'2026-12-'+(10+i)+'T10:00:00Z',submittedAt:'2026-12-'+(10+i)+'T10:10:00Z',moderatedComparable:true,appKey:'email_writing',comparisonGroup:'fictional',conditionsVersion:'1',rubricVersion:'1',taskId:'form-'+i,taskVersion:1,teacherMark:{source:'teacher_confirmed',returned:true,rubricVersion:'1',content:3+i,language:4+2*i}}));
const invoke=async p=>{calls.push(p);if(p.action==='writing-sandbox'&&p.operation==='list')return [{id:'writing',title:'PR #953 synthetic acceptance',app_key:'email_writing',duration_seconds:1200,baseline_opened:true,baseline_closed:true,baseline_released:true,followup_opened:true,followup_closed:true,followup_released:true}];if(p.action==='writing-sandbox'&&p.operation==='impact')return {synthetic:true,released:true,cohort:[uid(1),uid(2),uid(3)],records};if(p.action==='list')return location.search.includes('empty')?[]:drafts;if(p.action==='impact')return {forms:[],comparisons:[],labels:[],retentionByObservedGap:[],studentSeries:[],retentionByUnit:[],limitations:[]};if(p.action==='cycles')return cycles;if(p.action==='create-cycle'){cycles=[{id:'cycle',title:'Baseline draft',practicePlan:p.practicePlan}];return 'cycle';}if(p.action==='cycle-report')return {synthetic:!location.search.includes('real'),status:'available',forms:[{phase:'baseline',completed:1,eligible:2,incomplete:0,notStarted:1,average:0},{phase:'followup',completed:1,eligible:2,incomplete:0,notStarted:1,average:50},{phase:'delayed',completed:1,eligible:2,incomplete:0,notStarted:1,average:0}],comparison:{paired:1,missing:1,baselineAverage:0,followupAverage:50,changePercentagePoints:50,coverage:{baselineEligible:2,followupEligible:2,baselineCompleted:1,followupCompleted:1,followupOnlyEligible:0,excluded:{notEligibleAtFollowup:0,baselineIncomplete:0,baselineNotStarted:1,followupIncomplete:0,followupNotStarted:0}},distribution:{improved:1,unchanged:0,declined:0},matchedMarks:{maximum:2,baseline:0,followup:1}},delayedComparison:{paired:1,missing:1,baselineAverage:50,followupAverage:0,changePercentagePoints:-50},limitations:['Synthetic only'],formRelationship:'teacher-moderated forms',delayedGapDays:7.5};throw Error('Unexpected '+p.action);};
mountAssessmentTeacher(document.querySelector('#app'),{invoke,classes:[{id:'sandbox',className:'Synthetic class'}],sandbox:!location.search.includes('real')});
</script>`;
for(const width of [390,768,1440])test('moderated cycle browser '+width,{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{
 const page=await browser.newPage({viewport:{width,height:900},acceptDownloads:true});await page.route('**/cycle-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture}));
 await page.goto(origin+'/cycle-fixture');await page.getByRole('button',{name:'Results',exact:true}).click();await page.getByRole('button',{name:'Educational impact',exact:true}).click();await page.getByRole('button',{name:'Moderated assessment cycles',exact:true}).click();
 assert.equal(await page.getByLabel('Baseline draft',{exact:true}).isVisible(),false);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-vocabulary-cycles.png')});
 await page.getByRole('button',{name:'Writing',exact:true}).click();await page.getByText('PR #953 synthetic acceptance',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Assessment cycle name').isVisible(),false);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-writing-cycles.png')});
 await page.getByRole('button',{name:'New writing cycle',exact:true}).click();await page.getByLabel('Assessment cycle name').waitFor();
 assert.equal(await page.getByRole('checkbox',{name:/I confirm these fictional forms/}).isChecked(),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-new-writing-cycle.png')});
 await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.getByLabel('Assessment cycle name').isVisible(),false);
 await page.getByRole('button',{name:'Writing attainment',exact:true}).click();await page.getByText('One matched learner · descriptive evidence only').waitFor();
 assert.deepEqual(await page.locator('.writing-criterion>strong:last-child').allTextContents(),['+1.00 marks','+2.00 marks','+3.00 marks']);
 if(evidence){await page.locator('.writing-attainment').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(evidence,width+'-writing-attainment.png')});}
 await page.getByRole('button',{name:'Vocabulary',exact:true}).click();await page.getByRole('button',{name:'New vocabulary cycle',exact:true}).click();
 await page.getByLabel('Baseline draft',{exact:true}).selectOption('a');await page.getByLabel('Follow-up draft',{exact:true}).selectOption('b');await page.getByLabel('Delayed draft',{exact:true}).selectOption('c');
 assert.equal(await page.locator('.cycle-stage[data-selected=true]').count(),3);
 assert.deepEqual(await page.locator('.cycle-draft-meta').allTextContents(),Array(3).fill('12 questions · 10 min · Draft selected'));
 await page.getByLabel('Targeted practice plan').fill('Practise target vocabulary');await page.getByLabel('Moderation note (coverage, difficulty and supervision checked)',{exact:true}).fill('Same sense coverage, duration and difficulty');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);if(evidence)await page.screenshot({path:path.join(evidence,width+'-registration.png')});
 await page.getByRole('button',{name:'Register cycle'}).click();await page.getByRole('button',{name:'Baseline draft',exact:true}).click();await page.getByText('Matched descriptive comparison').waitFor();
 assert.equal(await page.getByText('-50.0 pp',{exact:true}).count(),1);assert.equal(await page.getByText('Improved 1',{exact:true}).count(),1);await page.getByText('Eligibility and missing evidence',{exact:true}).click();await page.getByText('No baseline submission: 1',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='create-cycle').length),1);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-report.png'),fullPage:true});
 const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Export aggregate CSV'}).click();assert.equal((await dl).suggestedFilename(),'synthetic-moderated-cycle.csv');
 await page.goto(origin+'/cycle-fixture?real');await page.getByRole('button',{name:'Results',exact:true}).click();await page.getByRole('button',{name:'Educational impact',exact:true}).click();await page.getByRole('heading',{name:'Educational Impact'}).waitFor();await page.getByRole('button',{name:'Moderated assessment cycles'}).click();
 assert.equal(await page.getByRole('button',{name:'Writing',exact:true}).count(),0);
 assert.equal(await page.getByRole('navigation',{name:'Assessment cycle type'}).count(),0);
 await page.getByRole('button',{name:'New vocabulary cycle',exact:true}).click();
 await page.getByLabel('Baseline draft',{exact:true}).selectOption('a');await page.getByLabel('Follow-up draft',{exact:true}).selectOption('b');await page.getByLabel('Delayed draft',{exact:true}).selectOption('c');
 await page.getByLabel('Targeted practice plan').fill('Practise target vocabulary');await page.getByLabel('Moderation note (coverage, difficulty and supervision checked)',{exact:true}).fill('Same sense coverage, duration and difficulty');
 await page.getByRole('button',{name:'Register cycle'}).click();await page.getByRole('button',{name:'Baseline draft',exact:true}).click();await page.getByText('Matched descriptive comparison').waitFor();
 assert.equal(await page.getByText('SYNTHETIC EVIDENCE',{exact:false}).count(),0);
 const genuineDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Export aggregate CSV'}).click();assert.equal((await genuineDownload).suggestedFilename(),'moderated-classroom-cycle.csv');
 assert.equal(await page.evaluate(()=>calls.some(x=>x.action==='writing-sandbox'||x.action==='manage')),false);
 assert.deepEqual(await page.evaluate(()=>calls.filter(x=>x.action==='create-cycle')), [{action:'create-cycle',classId:'sandbox',baselineId:'a',followupId:'b',delayedId:'c',practicePlan:'Practise target vocabulary',moderationNote:'Same sense coverage, duration and difficulty',minDays:7,maxDays:14}]);
 await page.goto(origin+'/cycle-fixture?real&empty');await page.getByRole('button',{name:'Results',exact:true}).click();await page.getByRole('button',{name:'Educational impact',exact:true}).click();await page.getByRole('button',{name:'Moderated assessment cycles'}).click();
 await page.getByRole('button',{name:'New vocabulary cycle',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Register cycle'}).isDisabled(),true);
 await page.getByText('Prepare at least three compatible drafts (0/3 available).',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Prepare drafts',exact:true}).click();await page.getByRole('button',{name:'New test',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>calls.some(x=>x.action==='create-cycle')),false);
 }finally{await browser.close();server.close();}
});


