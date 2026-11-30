// Unified Vocabulary arena regression checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const css=fs.readFileSync(path.join(root,'vocabulary-arena-premium.css'),'utf8');
const html=fs.readFileSync(path.join(root,'vocabulary.html'),'utf8');
const views=fs.readFileSync(path.join(root,'src/vocabulary/views.js'),'utf8');
test('unified cards own noncolliding layout',()=>{
 for(const term of ['grid-template-areas','identity art','status art','coverage art','evidence evidence','ladder ladder','cta cta'])
  assert.ok(css.includes(term),term);
 assert.match(css,/\.vocab-pathway-card__art\.has-png/);
 assert.match(css,/position:relative!important/);
 assert.match(css,/max-width:620px/);
 assert.match(css,/max-width:380px/);
});
test('accessible responsive progression retains current/completed/locked states',()=>{
 for(const marker of ['data-state="current"','data-state="complete"','focus-visible','forced-colors:active'])
  assert.ok(css.includes(marker),marker);
 const studyArt=fs.readFileSync(path.join(root,'vocabulary-study-art.css'),'utf8');
 assert.match(studyArt,/\.vocab-pathway-stage\[data-state="locked"\]\{opacity:\.68\}/);
 assert.ok(html.indexOf('vocabulary-study-art.css') < html.indexOf('vocabulary-arena-premium.css'));
 assert.doesNotMatch(css,/vocab-shell--session\s*\{/);
});
