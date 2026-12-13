import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/vocabulary/app.js', import.meta.url), 'utf8');
const start = source.indexOf('function handleAnswer(');
const end = source.indexOf('\n// Meaning → Match interaction.', start);
const handler = source.slice(start, end);
assert.ok(start >= 0 && end > start);

for (const [label, value] of [['no match selected',''], ['whitespace','   '], ['oversized answer','x'.repeat(501)]]) {
  test('invalid recovery answer: '+label+' cannot mark, enqueue or advance', () => {
    const current = { question:{responseMode:'matching'}, recovery:true, answered:false };
    const state = { current, session:{mode:'adaptive'} };
    const notice = {textContent:''};
    const form = {querySelector(selector) {return selector === '[data-answer-validation]' ? notice : {value};}};
    const context = vm.createContext({state, form, attempts:()=>({blocked:false})});
    vm.runInContext(handler+'\nhandleAnswer(form);',context);
    assert.match(notice.textContent,/before checking/);
    assert.equal(current.answered,false);
    assert.equal(state.current,current);
  });
}
