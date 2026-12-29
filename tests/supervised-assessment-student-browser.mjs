import {chromium,webkit} from 'playwright';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const engine=process.env.BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch({headless:true,...(engine===chromium?{executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']}:{} )});
await mkdir('test-results/assessment',{recursive:true});
try{
 for(const [width,height] of [[1440,900],[1280,800],[768,1024],[390,844]]){
  const page=await browser.newPage({viewport:{width,height}});
  await page.goto('http://127.0.0.1:4173/tests/fixtures/supervised-assessment-student.html');
  await page.getByRole('button',{name:'Start assessment'}).click();
  const field=page.getByLabel('Word 1');
  await field.fill('sample');
  await page.getByRole('button',{name:'Next question'}).click();
  await page.getByLabel('Type the word matching the definition.').fill('example');
  await page.getByRole('button',{name:'Previous'}).click();
  assert.equal(await field.inputValue(),'sample');
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-label'),'Questions answered');
  assert.equal(await page.locator('progress').evaluate(p=>p.value),2);
  await page.screenshot({path:'test-results/assessment/'+engine.name()+'-05-student-'+width+'.png',fullPage:true});
  assert.equal(await field.getAttribute('spellcheck'),'false');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Submit assessment'}).click();
  await page.getByRole('button',{name:'Confirm submission'}).click();
  await page.getByRole('heading',{name:'Responses received'}).waitFor();
  await page.close();
  const teacher=await browser.newPage({viewport:{width,height}});
  const capture=async name=>{assert.equal(await teacher.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name+' horizontal overflow at '+width);await teacher.screenshot({path:'test-results/assessment/'+engine.name()+'-'+name+'-'+width+'.png',fullPage:true});};
  await teacher.goto('http://127.0.0.1:4173/tests/fixtures/supervised-assessment-student.html?teacher');
  await teacher.getByRole('button',{name:'New test'}).waitFor();
  await capture('00-dashboard');
  const searchWidth=await teacher.getByRole('searchbox',{name:'Search assessments'}).evaluate(n=>n.getBoundingClientRect().width);
  // The teacher-approved compact search is 282px on wide screens; retain a useful minimum width on small screens.
  assert.ok(width>=960?searchWidth>=240&&searchWidth<=320:searchWidth>=160,'search field practical width');
  await teacher.getByLabel('More actions for Synthetic mixed vocabulary assessment').click();
  await capture('00b-menu');
  await teacher.keyboard.press('Escape');
  await teacher.getByRole('button',{name:'Templates',exact:true}).click();
  await teacher.getByRole('button',{name:'Use Quick spelling test'}).waitFor();await capture('01-templates');
  await teacher.getByRole('button',{name:'Use Quick spelling test'}).click();
  await teacher.getByRole('button',{name:'Review test'}).waitFor();
  const picker=teacher.locator('.assessment-unit-picker');
  assert.equal(await picker.getAttribute('open'),null);
  assert.equal(await teacher.getByRole('button',{name:'Unit 4 · Transport'}).isVisible(),false);
  const composerHeight=await teacher.locator('.assessment-compact-builder').evaluate(n=>n.getBoundingClientRect().height);
  // Approved tablet layout stacks the question settings while retaining the default composer above the fold.
  assert.ok(composerHeight<(width>=960?490:width>=768?560:720),`compact default composer at ${width}px: ${composerHeight}px`);
  assert.ok(await teacher.getByRole('button',{name:'Review test',exact:true}).evaluate(n=>n.getBoundingClientRect().bottom<=innerHeight),'composer action above fold');
  assert.equal(await teacher.locator('.assessment-type-options button[aria-pressed=true]').textContent(),'Spelling');
  await capture('02-builder');
  await picker.locator('summary').click();
  await teacher.getByRole('button',{name:'Unit 4 · Transport'}).waitFor();
  await teacher.getByLabel('Search vocabulary units').fill('transport');
  assert.equal(await teacher.getByRole('button',{name:'Unit 3 · Food'}).isVisible(),false);
  await capture('02b-unit-picker');
  await teacher.getByLabel('Search vocabulary units').fill('');

  await teacher.getByRole('button',{name:'Unit 4 · Transport'}).click();
  await teacher.getByRole('button',{name:'Unit 3 · Food'}).click();
  await teacher.getByRole('button',{name:'Unit 6 · Learning and Study Skills'}).click();
  await teacher.getByRole('button',{name:'Done',exact:true}).click();
  assert.equal(await picker.getAttribute('open'),null);
  await teacher.getByRole('button',{name:'Remove vocabulary unit 3'}).click();
  await picker.locator('summary').click();
  assert.equal(await teacher.getByRole('button',{name:'Unit 3 · Food'}).getAttribute('aria-pressed'),'false');
  await teacher.getByRole('button',{name:'Unit 3 · Food'}).click();
  await teacher.keyboard.press('Escape');
  assert.equal(await picker.getAttribute('open'),null);
  await capture('02c-selected-units');
  await teacher.getByText('Advanced options',{exact:true}).click();
  assert.equal(await teacher.locator('.assessment-pathway-tile').count(),7);
  assert.equal(await teacher.locator('.assessment-pathway-tile[data-tone=all] input').isChecked(),true);
  await capture('02d-advanced');
  await teacher.getByRole('button',{name:'Manual selection'}).click();
  await teacher.getByRole('checkbox',{name:'commute · Unit 4'}).waitFor();
  await teacher.getByRole('checkbox',{name:'commute · Unit 4'}).check();
  await teacher.getByRole('checkbox',{name:'pedestrian · Unit 4'}).check();
  await teacher.getByRole('checkbox',{name:'revise · Unit 6'}).check();
  await teacher.getByRole('button',{name:'Remove pedestrian'}).click();
  assert.equal(await teacher.getByRole('checkbox',{name:'pedestrian · Unit 4'}).isChecked(),false);
  await teacher.getByRole('checkbox',{name:'pedestrian · Unit 4'}).check();
  await capture('03-vocabulary');


  await teacher.getByRole('button',{name:'Review test'}).click();
  await teacher.getByRole('alert').filter({hasText:'You have selected 3 vocabulary targets but requested 10 questions'}).waitFor();
  await capture('03b-invalid-questions');

  await teacher.getByRole('button',{name:'Automatic sampling'}).click();
  assert.equal(await teacher.locator('.assessment-validation').textContent(),'');
  await capture('03c-automatic');
  
  await teacher.getByLabel('Use cumulative weighting').check();
  assert.equal(await teacher.locator('.assessment-weight-bar').isVisible(),true);
  const recentWeight=teacher.getByLabel('Recently taught (%)',{exact:true}),previousWeight=teacher.getByLabel('Previously taught (%)',{exact:true}),olderWeight=teacher.getByLabel('Older vocabulary (%)',{exact:true});
  assert.equal(await recentWeight.inputValue(),'100');
  assert.equal(await previousWeight.isDisabled(),true);
  assert.equal(await olderWeight.isDisabled(),true);
  await teacher.getByLabel('Teaching period for Unit 3',{exact:true}).selectOption('previous');
  assert.equal(await previousWeight.isEnabled(),true);
  assert.equal(await olderWeight.isDisabled(),true);
  await recentWeight.fill('60');
  await previousWeight.fill('40');
  assert.equal(await teacher.locator('.assessment-weight-status').textContent(),'Total: 100%');
  await teacher.getByLabel('Teaching period for Unit 6',{exact:true}).selectOption('older');
  assert.equal(await olderWeight.isEnabled(),true);
  await teacher.getByLabel('Recently taught (%)',{exact:true}).fill('60');
  await teacher.getByLabel('Previously taught (%)',{exact:true}).fill('30');
  await teacher.getByLabel('Older vocabulary (%)',{exact:true}).fill('10');
  assert.deepEqual(await teacher.locator('.assessment-weight-bar span').evaluateAll(nodes=>nodes.map(n=>n.style.flexBasis)),['60%','30%','10%']);
  await capture('03a-weighting');
  await teacher.getByLabel('Teaching period for Unit 6',{exact:true}).selectOption('previous');
  assert.equal(await olderWeight.isDisabled(),true);
  assert.equal(await olderWeight.inputValue(),'0');
  assert.equal(await recentWeight.inputValue(),'70');
  assert.equal(await previousWeight.inputValue(),'30');
  assert.equal(await teacher.locator('.assessment-weight-status').getAttribute('data-invalid'),'false');
  await recentWeight.fill('60');
  await teacher.getByRole('button',{name:'Review test'}).click();
  await teacher.getByRole('alert').filter({hasText:'Percentages total 90%. Add 10 percentage points to reach 100%.'}).waitFor();
  await recentWeight.fill('70');
  assert.equal(await teacher.locator('.assessment-validation').textContent(),'');
  await teacher.getByLabel('Use cumulative weighting').uncheck();
  


  await capture('03d-review');
  await teacher.getByRole('button',{name:'Review test'}).click();
  await teacher.getByRole('heading',{name:'Review questions'}).waitFor();
  assert.equal(await teacher.getByRole('button',{name:'Confirm test',exact:true}).count(),1);
  assert.equal(await teacher.locator('.assessment-report-overview,.assessment-moderation-summary').count(),0);
  assert.ok(await teacher.locator('.assessment-moderation-item').first().evaluate(n=>n.getBoundingClientRect().height)<= (width>=768?110:190),'compact question row');
  assert.ok(await teacher.getByRole('button',{name:'Confirm test',exact:true}).evaluate(n=>n.getBoundingClientRect().top<innerHeight),'primary action above fold');
  await capture('04-moderation');
  const automaticPayload=await teacher.evaluate(()=>window.syntheticCreatePayload);assert.equal(automaticPayload.benchmark,null);assert.deepEqual(automaticPayload.counts,{spelling:10,meaning:0,context:0});
  await teacher.getByRole('button',{name:'All assessments'}).click();
  await teacher.getByRole('button',{name:'New test'}).click();
  await teacher.locator('.assessment-type-options').getByRole('button',{name:'Mixed',exact:true}).click();
  await teacher.getByText('Advanced options',{exact:true}).click();

  await picker.locator('summary').click();
  await teacher.getByRole('button',{name:'Unit 4 · Transport'}).click();
  await teacher.getByRole('button',{name:'Unit 6 · Learning and Study Skills'}).click();
  await teacher.getByRole('button',{name:'Done',exact:true}).click();
  await teacher.getByRole('checkbox',{name:'Meaning',exact:true}).check();
  await teacher.getByRole('checkbox',{name:'Context',exact:true}).check();
  await teacher.getByRole('button',{name:'Manual selection'}).click();
  await teacher.getByRole('checkbox',{name:'commute · Unit 4'}).check();
  await teacher.getByRole('checkbox',{name:'pedestrian · Unit 4'}).check();
  await teacher.getByRole('checkbox',{name:'deadline · Unit 6'}).check();

  await teacher.getByText('Custom question distribution',{exact:true}).click();
  for(const label of ['Spelling questions','Meaning questions','Context questions'])await teacher.getByLabel(label,{exact:true}).fill('1');

  await capture('04a-manual-mixed-review');
  await teacher.getByRole('button',{name:'Review test'}).click();
  await teacher.getByRole('heading',{name:'Review questions'}).waitFor();
  const manualPayload=await teacher.evaluate(()=>window.syntheticCreatePayload);assert.deepEqual(manualPayload.counts,{spelling:1,meaning:1,context:1});assert.deepEqual(manualPayload.benchmark,['t1','t2','t5']);assert.deepEqual(manualPayload.pathway,['meaning','context']);
  await teacher.getByRole('button',{name:'All assessments'}).click();
  await teacher.getByRole('button',{name:'Results',exact:true}).click();
  await teacher.getByRole('button',{name:'Educational impact'}).click();
  await teacher.getByRole('button',{name:'Explore populated example dashboard'}).click();
  await teacher.getByText('ILLUSTRATIVE SYNTHETIC SAMPLE', {exact:false}).waitFor();assert.deepEqual(await teacher.locator('.impact-plot-row strong').allTextContents(),['50.0%','60.0%','50.0%','55.0%']);assert.deepEqual(await teacher.locator('.impact-plot-change strong').allTextContents(),['+10.0 pp','+5.0 pp']);assert.deepEqual(await teacher.locator('.impact-cohort > strong').allTextContents(),['4 / 4','4 / 4']);assert.equal(await teacher.locator('.impact-delayed-metric strong').textContent(),'55.0%');assert.equal(await teacher.getByRole('heading',{name:'Learning progress',exact:true}).count(),1);assert.equal(await teacher.getByRole('heading',{name:'Delayed vocabulary recall',exact:true}).count(),1);assert.equal(await teacher.getByText('Released assessment evidence',{exact:true}).count(),1);await capture('06-impact');
  await teacher.close();
 }
}finally{await browser.close();}
