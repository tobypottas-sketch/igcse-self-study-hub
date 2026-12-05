import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../vocabulary-effects-animated.css',import.meta.url),'utf8');
test('cosmetic animations keep motion without interpolating expensive filters',()=>{
 for(const name of ['vocab-rainbow-shimmer','vocab-electric-pulse-art','vocab-sunrays-visible-art']){
   const body=css.match(new RegExp('@keyframes '+name+'\\{\\n([\\s\\S]*?)\\n\\}'))?.[1];
   assert.ok(body,name);
   assert.match(body,/transform:/);
   assert.doesNotMatch(body,/filter:/);
   assert.match(css,new RegExp('animation:'+name+' '));
 }
 assert.doesNotMatch(css,/will-change:[^;]*filter/);
 assert.match(css,/prefers-reduced-motion:reduce/);
 assert.match(css,/filter:brightness\(1\.08\) drop-shadow/);
});
