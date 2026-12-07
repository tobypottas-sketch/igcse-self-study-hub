import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright } from './helpers/pathway-geometry-harness.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const html=fs.readFileSync(path.join(root,'vocabulary.html'),'utf8');
const css=fs.readFileSync(path.join(root,'vocabulary-exam-ribbon-v1.css'),'utf8');
const base=fs.readFileSync(path.join(root,'vocabulary-exam-connections.css'),'utf8');
test('question exam ribbon loads last and scopes changes to during-session guidance',()=>{
  assert.ok(html.lastIndexOf('vocabulary-exam-ribbon-v1.css')>html.lastIndexOf('vocabulary-pathway-compact-v1.css'));
  assert.match(css,/grid-template-areas:"pills transfer" "objective objective"/);
  assert.match(css,/grid-template-areas:"pills" "transfer" "objective"/);
  assert.doesNotMatch(css,/vocab-exam-connection--(?:before|after)/);
});
test('exam ribbon fits desktop and wraps on small screens',async t=>{
  const playwright=loadPlaywright(), executablePath=await findChromium();
  if(!playwright||!executablePath){t.skip('Chromium unavailable');return;}
  const browser=await playwright.chromium.launch({executablePath});
  try{
    const page=await browser.newPage();
    for(const width of [1280,1024,768,390,320]){
      await page.setViewportSize({width,height:800});
      await page.setContent(`<style>body{font:16px Arial;margin:16px}${base}\n${css}</style><aside class="vocab-exam-connection vocab-exam-connection--during"><div class="vocab-exam-content"><span class="vocab-exam-pills"><span class="vocab-exam-course"><img class="vocab-exam-emblem" alt="" width="44" height="44">Cambridge 0511</span><span class="vocab-exam-skill">Reading, listening &amp; writing · R1, R3, L1, W3</span></span><strong class="vocab-exam-headline">Preserve meaning</strong><span class="vocab-exam-purpose">Change wording, not meaning.</span><span class="vocab-exam-transfer">Paper 1, Ex. 2 and 4: match reworded details; Ex. 5–6: vary expression.</span><span class="vocab-exam-objective">I can rewrite a phrase or idea without changing its meaning.</span></div></aside>`);
      const m=await page.evaluate(()=>{const q=s=>document.querySelector(s),r=s=>q(s).getBoundingClientRect(),card=q('.vocab-exam-connection');return{height:card.offsetHeight,overflow:card.scrollWidth>card.clientWidth+1,pills:r('.vocab-exam-pills').top,transfer:r('.vocab-exam-transfer').top,objective:r('.vocab-exam-objective').top,hidden:getComputedStyle(q('.vocab-exam-headline')).display};});
      assert.equal(m.overflow,false,`${width}px overflow`);
      assert.equal(m.hidden,'none');
      assert.ok(m.objective>m.pills);
      if(width>=1024)assert.ok(m.height<=95,`${width}px ribbon height ${m.height}`);
      if(width<=390)assert.ok(m.transfer>m.pills);
    }
  }finally{await browser.close();}
});
