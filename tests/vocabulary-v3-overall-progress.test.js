import test from 'node:test';
import assert from 'node:assert/strict';
import { renderVocabularyUnit } from '../src/vocabulary/views.js';
function card(number, completedStages=[], firstPassComplete=false){
 const host={innerHTML:''};
 renderVocabularyUnit(host,{unitNumber:4,unitTitle:'Transport',progress:{mastered:0,total:50,needsAnotherLook:0,reviewDue:0,stages:{}},contentReady:true,pathwayStates:{meaning:{available:true,currentStage:firstPassComplete?'mastery':'recognise',completedStages,mastered:firstPassComplete,set:{number,count:4,phase:'stage',firstPassComplete}}}});
 return host.innerHTML.match(/<button[^>]*data-pathway="meaning"[\s\S]*?<\/button>/)?.[0]??'';
}
test('completed set remains visible after advancing to next set',()=>{
 const html=card(2);
 assert.match(html,/25% overall progress/);
 assert.match(html,/1 of 4 sets completed/);
 assert.match(html,/aria-label="Overall pathway progress"[^>]*aria-valuenow="25"/);
 assert.match(html,/Continue Set 2/);
});
test('partial current set contributes to overall progress',()=>{
 assert.match(card(2,['recognise','match']),/35% overall progress/);
});
test('first and final pathway boundaries',()=>{
 assert.match(card(1),/0% overall progress/);
 assert.match(card(4,['recognise','match','apply','recall','mastery'],true),/100% overall progress/);
 assert.match(card(4,[],true),/4 of 4 sets completed/);
});
