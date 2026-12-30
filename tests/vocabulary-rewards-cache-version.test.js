import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('Vocabulary entry page invalidates cached router and rewards stylesheet',()=>{
 const html=read('vocabulary.html');
 assert.match(html,/src\/vocabulary\/router\.js\?v=adaptive-v3-2c-v1/);
 assert.match(html,/vocabulary-rewards\.css\?v=shop-frame-clean-v1/);
});
test('router invalidates cached main Vocabulary module on all student routes',()=>{
 const router=read('src/vocabulary/router.js');
 const matches=router.match(/import\('\.\/app\.js\?v=adaptive-v3-2c-v1-xp-student-ledger-unit4-homework-compact-shop-preview-layout-v2-active-learning-v2-r3-adaptive-init-r1-adaptive-visual-r1-toolbar-gallery-v1-click-v1-merit-integrity-v1-exam-v1-numbered-merits-v2-sandbox-v1-skills-v2-portrait-effects-v1-unit-entry-scroll-v1-pathway-alignment-v1-homework-revision-p0-r1-durable-p0-v1-phase3c-targeted-v1'\)/g)||[];
 assert.equal(matches.length,2);
 assert.doesNotMatch(router,/app\.js\?v=meaning-recognise-v1/);
});
test('new entry scripts contain the real and sandbox compact card implementation',()=>{
 const app=read('src/vocabulary/app.js'),css=read('vocabulary-rewards-dashboard.css');
 assert.match(app,/function ensureRewardsHomeStrip\(home\)/);
 assert.match(app,/vocab-rewards-home-card--real/);
 assert.match(app,/vocab-rewards-home-card--sandbox/);
 assert.match(css,/\.vocab-rewards-home-card--real\{/);
 assert.match(css,/\.vocab-rewards-home-card--sandbox\{/);
});
