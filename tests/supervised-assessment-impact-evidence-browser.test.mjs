import test from 'node:test';import assert from 'node:assert/strict';import {readFile,mkdir} from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {findChromium,loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),pw=loadPlaywright(),executablePath=await findChromium(),evidence=process.env.CYCLE_EVIDENCE_DIR;
if(evidence)await mkdir(evidence,{recursive:true});
const fixture=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><div id="app"></div><script type="module">
import {mountAssessmentTeacher} from '/src/assessment/teacher-view.js';
const breakdown={spelling:{correct:0,total:1,accuracy:0},meaning:{correct:1,total:1,accuracy:100},context:{correct:0,total:0,accuracy:null}};
const data={forms:[{id:'a',phase:'baseline',eligible:3,completed:1,incomplete:1,notStarted:1,average:0,breakdown},{id:'b',phase:'followup',eligible:3,completed:1,incomplete:1,notStarted:1,average:50,breakdown}],labels:[{id:'a',title:'Synthetic baseline'},{id:'b',title:'Synthetic follow-up'}],comparisons:[{baselineId:'a',followupId:'b',phase:'followup',paired:1,missing:2,baselineAverage:0,followupAverage:50,changePercentagePoints:50,usageGroups:[{name:'UNAPPROVED GROUP',n:1,baseline:0,final:50}],baselineAdjustedUsage:{n:1,percentagePointsPerObservedDay:50}}],retentionByObservedGap:[{key:'UNAPPROVED EXPOSURE',accuracy:100,correct:1,total:1}],retentionByUnit:[],studentSeries:[{id:'learner',name:'Synthetic Private Learner',results:[]}],limitations:['Missing outcomes are not zero.','Usage groups are descriptive.']};
window.calls=[];const invoke=async p=>{calls.push(p);if(p.action==='list')return [];if(p.action==='impact')return data;throw Error('Unexpected action '+p.action);};
mountAssessmentTeacher(document.querySelector('#app'),{invoke,classes:[{id:'synthetic',className:'G9 Synthetic'}],sandbox:location.search.includes('sandbox')});
</script>`;
for(const width of [390,768,1440])test('initial impact scope, dictionary and anonymous export '+width,{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage({viewport:{width,height:900},acceptDownloads:true});await page.route('**/impact-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture}));await page.goto(origin+'/impact-fixture');await page.getByRole('button',{name:'Results',exact:true}).click();await page.getByRole('button',{name:'Educational impact',exact:true}).click();
 await page.getByText('No verified moderated follow-up pair.').waitFor();assert.equal(await page.getByText('Same benchmark · equivalence not verified').count(),1);await page.getByText('Growth unavailable — comparable independent evidence is required.').waitFor();assert.equal(await page.getByText('50.0 percentage points',{exact:true}).count(),0);
 await page.getByText('Detailed comparisons and learner breakdowns').click();assert.equal(await page.getByText('UNAPPROVED GROUP',{exact:false}).count(),0);assert.equal(await page.getByText('UNAPPROVED EXPOSURE',{exact:false}).count(),0);
 await page.getByText('Evidence sources and metric definitions').click();await page.getByText('Writing attainment · Attainment · not yet available').waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-initial-impact.png'),fullPage:true});
 const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Export aggregate CSV'}).click();const download=await dl;const csv=await readFile(await download.path(),'utf8');assert.match(csv,/China reporting time/);assert.match(csv,/Same benchmark · equivalence not verified/);assert.match(csv,/Writing attainment/);assert.doesNotMatch(csv,/UNAPPROVED|Synthetic Private Learner|Observed exposure gap/);
 await page.emulateMedia({media:'print'});assert.equal(await page.locator('.assessment-private-report').first().isVisible(),false);assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='impact').length),1);
 }finally{await browser.close();server.close();}
});


for(const width of [390,768,1440])test('illustrative matched progress and private learner evidence '+width,{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage({viewport:{width,height:900},acceptDownloads:true});await page.route('**/impact-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture}));await page.goto(origin+'/impact-fixture?sandbox');await page.getByRole('button',{name:'Results',exact:true}).click();await page.getByRole('button',{name:'Educational impact',exact:true}).click();await page.getByRole('button',{name:'Explore populated example dashboard'}).click();
 await page.getByText('Example baseline → Example follow-up',{exact:true}).first().waitFor();
 assert.deepEqual(await page.locator('.impact-plot-row strong').allTextContents(),['50.0%','60.0%','50.0%','55.0%']);
 assert.deepEqual(await page.locator('.impact-plot-change strong').allTextContents(),['+10.0 pp','+5.0 pp']);
 assert.deepEqual(await page.locator('.impact-cohort > strong').allTextContents(),['4 / 4','4 / 4']);
 assert.equal(await page.locator('.impact-delayed-metric strong').textContent(),'55.0%');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-impact-overview.png')});
 await page.getByRole('button',{name:'Improved 2',exact:true}).first().click();assert.equal(await page.getByLabel('Learner outcome').inputValue(),'improved');
 assert.deepEqual(await page.locator('.impact-learner-table tbody th').allTextContents(),['Example learner A','Example learner C']);
 await page.getByRole('button',{name:'Example learner A',exact:true}).click();await page.getByText('Example baseline: 3 / 10 · submitted',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
 if(evidence)await page.screenshot({path:path.join(evidence,width+'-learner-evidence.png')});
 await page.getByLabel('Search learners').fill('C');assert.deepEqual(await page.locator('.impact-learner-table tbody th').allTextContents(),['Example learner C']);
 await page.getByLabel('Retention vocabulary unit').selectOption('4');
 const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Export aggregate CSV'}).click();const csv=await readFile(await (await dl).path(),'utf8');assert.match(csv,/"Matched change \(percentage points\)","10"/);assert.doesNotMatch(csv,/Example learner/);
 await page.emulateMedia({media:'print'});assert.equal(await page.locator('.impact-learner-table').isVisible(),false);assert.equal(await page.evaluate(()=>calls.filter(c=>!['list','impact'].includes(c.action)).length),0);
 }finally{await browser.close();server.close();}
});
