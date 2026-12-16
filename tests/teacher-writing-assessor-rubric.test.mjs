import test from 'node:test';
import assert from 'node:assert/strict';
import { RUBRIC, bandFor, countAssessorWords, renderAssessor, highlightRubric } from '../src/assessor/view.js';
test('all valid marks map to exactly one correct band; missing and invalid marks map to none',()=>{
 for(const [criterion,max,expected] of [['Content',6,[0,1,1,3,3,5,5]],['Language',9,[0,1,1,1,4,4,4,7,7,7]]]){
  for(let mark=0;mark<=max;mark++){assert.equal(bandFor(criterion,mark)[0],expected[mark]);assert.equal(RUBRIC[criterion].filter(([lo,hi])=>mark>=lo&&mark<=hi).length,1);}
  for(const invalid of [null,undefined,-1,max+1,0.5,'0'])assert.equal(bandFor(criterion,invalid),undefined);
 }
});
test('live count follows existing marking tokenizer for hyphenated words and contractions',()=>{
 assert.equal(countAssessorWords(''),0);assert.equal(countAssessorWords("I’m well-prepared. 2026!"),3);assert.equal(countAssessorWords('one\ntwo'),2);
});
test('reference accessible before assessment and current marks highlight exactly one band each',()=>{
 const root={innerHTML:''};renderAssessor(root,{role:'teacher',active:true});assert.match(root.innerHTML,/523233-june-2024-mark-scheme-paper-11.pdf/);assert.match(root.innerHTML,/0 words/);assert.match(root.innerHTML,/rubric-language/);
 const nodes=Object.entries(RUBRIC).flatMap(([criterion,bands])=>bands.map(([lo])=>{const marker={hidden:true};return {dataset:{rubricBand:criterion+'-'+lo},classList:{toggle(_,on){marker.active=on;}},querySelector:()=>marker,marker};}));
 const host={querySelectorAll:()=>nodes};highlightRubric(host,{contentMark:0,languageMark:9});assert.deepEqual(nodes.filter(n=>!n.marker.hidden).map(n=>n.dataset.rubricBand),['Content-0','Language-7']);highlightRubric(host);assert.ok(nodes.every(n=>n.marker.hidden&&!n.marker.active));
});