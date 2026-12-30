import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, serve } from './helpers/pathway-geometry-harness.mjs';

const playwright = loadPlaywright();
const root = fileURLToPath(new URL('..', import.meta.url));
const themes = ['default', 'afterlight', 'blockverse', 'neon-district', 'celestial-realms'];
const viewports = [{width:1440,height:900},{width:1280,height:800},{width:1024,height:768},
  {width:768,height:1024},{width:390,height:844}];

async function render(page, { theme, pathway = 'meaning', stage = 'recall', mode = 'adaptive' }) {
  await page.evaluate(async ({ theme, pathway, stage, mode }) => {
    const mount = document.querySelector('#vocabularyApp');
    const { applyRewardTheme, decorateStudentIdentity } = await import('/src/vocabulary/rewards-equipped-home.js');
    const rewards = Object.entries({
      ...(theme !== 'default' ? {themes:theme} : {}),
      avatars:'avatar-classic-explorer', frames:'gold-frame', badges:'pixel-badge',
      titles:'master-builder', effects:'rainbow-aura'
    }).map(([category,reward_id]) => ({category,reward_id,name:reward_id,equipped:true}));
    const shop = {shopMode:'production',rewards,owned:rewards};
    window.visualIdentityObserver?.disconnect();
    window.visualIdentityObserver = new MutationObserver(() => {
      if (!mount.querySelector('[data-student-identity-mini]')) decorateStudentIdentity(mount,shop,'Synthetic Test Student');
    });
    window.visualIdentityObserver.observe(mount,{childList:true});
    applyRewardTheme(mount,shop);
    const definition = 'A boat that carries passengers and vehicles across a short stretch of water.';
    const sentence = 'We took the ____ to the island because the bridge was closed.';
    const questionsByPath = {
      meaning:{recall:['type_word_from_definition',definition],
        mastery:['gloss_in_context_type',definition+'\n'+sentence]},
      context:{recall:['type_missing_word',sentence],
        mastery:['type_in_passage','The bridge was closed all weekend. '+sentence+' The crossing took about an hour.']}
    };
    const [questionFamily,prompt] = questionsByPath[pathway][stage];
    if (mode === 'standard') {
      const {renderVocabularyQuestion} = await import('/src/vocabulary/views.js');
      renderVocabularyQuestion(mount,{unitNumber:4,unitTitle:'Transport',pathwayId:pathway,pathwayStage:stage,
        question:{type:questionFamily,prompt:'Type the word that means “'+definition+'”.',responseMode:'text'}});
      return;
    }
    const module = mode === 'before' ? '/src/vocabulary/adaptive-before.js' : '/src/vocabulary/adaptive-journey.js';
    const {createAdaptiveJourney} = await import(module);
    const questions = Array.from({length:10},(_,index) => ({
      questionId:'q'+index,position:index+1,occurrenceId:'o'+index,questionFamily,prompt
    }));
    window.visualSubmissions = [];
    const client = {functions:{invoke:async () => ({data:{ok:true,route:'accelerated',stage,
      challengeId:'fixture',questions:questions.slice(window.visualSubmissions.length),committedAttempts:[]}})}};
    const storage = new Map();
    // The real page observer remembers which pathway the learner opened.
    const origin = document.createElement('button');
    Object.assign(origin.dataset,{action:'open-pathway',pathway});
    mount.append(origin);
    origin.click();
    origin.remove();
    await createAdaptiveJourney({root:mount,client,pathway,setNumber:1,userId:'synthetic',
      storage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
      submit:async payload => {window.visualSubmissions.push(payload); return {ok:true,correct:true};},
      onExit(){mount.textContent='Returned to Unit';},onComplete(){}
    }).start();
  }, {theme,pathway,stage,mode});
}

async function assertGeometry(page) {
  const metrics = await page.evaluate(() => {
    const select = selector => document.querySelector(selector);
    const card = select('.vocab-question-card');
    const signpost=select('[data-exam-connection="during"]');
    const pill=signpost.querySelector('.vocab-exam-course');
    const source = select('.vocab-source-text p');
    const box = selector => select(selector).getBoundingClientRect();
    const canvas = document.createElement('canvas').getContext('2d');
    function rgba(value) {
      canvas.clearRect(0,0,1,1);
      canvas.fillStyle = value;
      canvas.fillRect(0,0,1,1);
      return Array.from(canvas.getImageData(0,0,1,1).data);
    }
    function luminance(rgb) {
      const values = rgb.slice(0,3).map(v => v/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
      return values[0]*.2126 + values[1]*.7152 + values[2]*.0722;
    }
    function contrast(node) {
      let background = [255,255,255];
      const layers = [];
      for (let parent = node; parent; parent = parent.parentElement) {
        const layer = rgba(getComputedStyle(parent).backgroundColor);
        layers.push(layer);
        if (layer[3] === 255) break;
      }
      for (const layer of layers.reverse()) background = background.map((channel,i) => {
        const opacity = layer[3]/255;
        return channel*(1-opacity) + layer[i]*opacity;
      });
      const levels = [luminance(background),luminance(rgba(getComputedStyle(node).color))].sort((a,b)=>a-b);
      return (levels[1]+.05)/(levels[0]+.05);
    }
    const identity = box('[data-student-identity-mini]');
    const field = box('input[name=answer]');
    const button = box('.vocab-answer-form button');
    return { overflow:document.documentElement.scrollWidth > innerWidth,
      clipped:[card,source].some(node => node.scrollWidth > node.clientWidth + 1),
      overlaps:identity.bottom > card.getBoundingClientRect().top + 1,
      fieldHeight:field.height,fieldWidth:field.width,buttonHeight:button.height,
      concealed:button.width === 0 || button.left < 0 || button.right > innerWidth,
      stimulusContrast:contrast(source),
      examContrast:contrast(signpost.querySelector('.vocab-exam-objective')),
      pillContrast:contrast(pill),
      examClipped:signpost.scrollWidth>signpost.clientWidth+1 || pill.scrollWidth>pill.clientWidth+1,
      examRadius:parseFloat(getComputedStyle(signpost).borderTopLeftRadius),
      pillRadius:parseFloat(getComputedStyle(pill).borderTopLeftRadius),
      course:getComputedStyle(select('.vocab-topbar > span'),'::before').content
    };
  });
  assert.equal(metrics.overflow || metrics.clipped || metrics.overlaps || metrics.concealed,false,JSON.stringify(metrics));
  assert.ok(metrics.fieldHeight >= 44 && metrics.fieldWidth >= 160 && metrics.buttonHeight >= 44,JSON.stringify(metrics));
  assert.ok(metrics.stimulusContrast >= 4.5,JSON.stringify(metrics));
  assert.match(metrics.course,/Cambridge IGCSE ESL 0511/);
  assert.ok(metrics.examContrast>=4.5 && metrics.pillContrast>=4.5 && !metrics.examClipped && metrics.examRadius>=10 && metrics.pillRadius>=12,JSON.stringify(metrics));
}

test('adaptive Recall and Mastery share the themed activity layout across viewports', {skip:!playwright,timeout:120000}, async t => {
  const {server,origin} = await serve(root);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const browser = await playwright.chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
  t.after(() => browser.close());
  const page = await browser.newPage({reducedMotion:'reduce'});
  await page.route('**/src/vocabulary/router.js*',route=>route.fulfill({contentType:'text/javascript',body:''}));
  const shots = process.env.ADAPTIVE_VISUAL_SCREENSHOTS;
  if (shots && process.env.ADAPTIVE_VISUAL_BASE) {
    const before = execFileSync('git',['show',process.env.ADAPTIVE_VISUAL_BASE+':src/vocabulary/adaptive-journey.js'],{cwd:root,encoding:'utf8'});
    await page.route('**/src/vocabulary/adaptive-before.js',route=>route.fulfill({contentType:'text/javascript',body:before}));
  }
  await page.goto(origin+'/vocabulary.html');
  for (const theme of themes) {
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const [pathway,stage] of [['meaning','recall'],['meaning','mastery'],['context','recall'],['context','mastery']]) {
        await render(page,{theme,pathway,stage});
        await assertGeometry(page);
        assert.match(await page.locator('[data-challenge-progress]').innerText(),/1 of 10/);
        assert.equal(await page.getByRole('progressbar').count(),2);
        assert.equal(await page.locator('.vocab-avatar-character, .vocab-student-identity__badge').count(),2);
        assert.equal(await page.locator('[data-cosmetic-effect="rainbow-aura"]').count(),1);
        if (shots && theme === 'afterlight' && pathway === 'meaning') {
          await page.screenshot({path:shots+'/afterlight-'+stage+'-'+viewport.width+'.png',fullPage:true});
        }
      }
    }
  }
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const answer = page.getByRole('textbox',{name:'Type your answer'});
  assert.equal(await answer.evaluate(input=>document.activeElement===input),true);
  await answer.fill('ferry');
  await answer.press('Enter');
  await page.getByText(/^Mastery · 2 of 10/).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.visualSubmissions.map(answer=>answer.rawAnswer)),['["ferry"]']);
  await page.getByRole('button',{name:/go back to Unit 4/}).click();
  await page.getByText('Returned to Unit').waitFor();
  await page.setViewportSize(viewports[0]);
  await render(page,{theme:'afterlight',mode:'standard'});
  assert.equal(await page.locator('[data-form="vocabulary-answer"]').count(),1);
  assert.equal(await page.locator('[data-adaptive-challenge]').count(),0);
  if (shots) await page.screenshot({path:shots+'/afterlight-standard-1440.png',fullPage:true});
  if (shots && process.env.ADAPTIVE_VISUAL_BASE) {
    await render(page,{theme:'afterlight',mode:'before'});
    await page.screenshot({path:shots+'/afterlight-before-1440.png',fullPage:true});
  }
});

test('Cambridge signposts render for every pathway before, during and after practice', {skip:!playwright,timeout:120000}, async t=>{
  const {server,origin}=await serve(root);
  t.after(()=>{server.close();server.closeAllConnections();});
  const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  await page.route('**/src/vocabulary/router.js*',route=>route.fulfill({contentType:'text/javascript',body:''}));
  await page.goto(origin+'/vocabulary.html');
  const shots=process.env.ADAPTIVE_VISUAL_SCREENSHOTS;
  for(const theme of themes){
    for(const viewport of [viewports[0],viewports[3],viewports[4]]){
      await page.setViewportSize(viewport);
      for(const pathway of ['meaning','context','word_families','paraphrasing','precision_use','spelling_recall']){
        for(const placement of ['before','during','after']){
          await page.evaluate(async ({theme,pathway,placement})=>{
            const mount=document.querySelector('#vocabularyApp');
            const {applyRewardTheme}=await import('/src/vocabulary/rewards-equipped-home.js');
            const rewards=theme==='default'?[]:[{category:'themes',reward_id:theme,name:theme,equipped:true}];
            applyRewardTheme(mount,{shopMode:'production',rewards,owned:rewards});
            const views=await import('/src/vocabulary/views.js');
            if(placement==='before'){
              mount.innerHTML=views.renderPracticeSheet({pathwayId:pathway});
            }else if(placement==='during'){
              views.renderVocabularyQuestion(mount,{unitNumber:4,unitTitle:'Transport',pathwayId:pathway,pathwayStage:'recall',question:{type:'type_word_from_definition',prompt:'Type the word for a boat that carries passengers.',responseMode:'text'}});
            }else{
              views.renderSessionSummary(mount,{pathwayId:pathway,summary:{practised:10,strengthened:8,needsAnotherLook:2}});
            }
          },{theme,pathway,placement});
          const card=page.locator('[data-exam-connection="'+placement+'"]');
          assert.equal(await card.count(),1);
          assert.ok(await card.isVisible());
          assert.match(await card.locator('.vocab-exam-course').innerText(),/Cambridge 0511/);
          const metrics=await card.evaluate(el=>{
            const headline=el.querySelector('.vocab-exam-headline'),pill=el.querySelector('.vocab-exam-course'),r=el.getBoundingClientRect();
            const style=getComputedStyle(el),hs=getComputedStyle(headline);
            return {clipped:el.scrollWidth>el.clientWidth+1 || r.left<0 || r.right>innerWidth+1,
              headlineVisible:hs.display!=='none', objectiveVisible:!!el.querySelector('.vocab-exam-objective')?.getClientRects().length, transferVisible:!!el.querySelector('.vocab-exam-transfer')?.getClientRects().length, emblemVisible:!!el.querySelector('.vocab-exam-emblem')?.getClientRects().length, radius:parseFloat(style.borderRadius),pillRadius:parseFloat(getComputedStyle(pill).borderRadius),
              weight:parseInt(hs.fontWeight),fontSize:parseFloat(hs.fontSize),headline:headline.textContent,
              purpose:el.querySelector('.vocab-exam-purpose').textContent,
              icon:!!el.querySelector('.vocab-exam-icon svg'),accent:el.dataset.studyAccent};
          });
          const detail=JSON.stringify({theme,viewport,pathway,placement,metrics});
          assert.ok(!metrics.clipped && metrics.icon && metrics.accent && metrics.headline && metrics.purpose && metrics.emblemVisible && metrics.transferVisible,detail);
          if(placement==='during'){
            assert.ok(metrics.radius>=10 && !metrics.headlineVisible && metrics.objectiveVisible,detail);
          }else if(placement==='before'){
            assert.ok(metrics.radius>=8 && metrics.weight>=700 && metrics.fontSize>=14,detail);
          }else{
            assert.ok(metrics.radius>=12 && metrics.pillRadius>=12 && metrics.weight>=700 && metrics.fontSize>=16 && metrics.headlineVisible,detail);
          }
          if(shots && theme==='afterlight' && [390,1440].includes(viewport.width))await page.screenshot({path:shots+'/exam-'+pathway+'-'+placement+'-'+viewport.width+'.png',fullPage:true});
        }
      }
    }
  }
});
