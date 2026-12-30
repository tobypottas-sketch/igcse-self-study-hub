import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parseExamTask,renderExamTask} from '../src/writing/exam-task.js';
import {essayTaskText} from '../src/assessor/writing-app-adapters.js';
function bank(path,name,end){const html=fs.readFileSync(path,'utf8'),start=html.indexOf('const '+name+' = '),finish=html.indexOf(end,start)+end.length;assert.ok(start>=0&&finish>start);return vm.runInNewContext(html.slice(start,finish)+'; '+name);}
const normalize=s=>s.replace(/[;•]/g,' ').replace(/\s+/g,' ').trim();
function examine(text,key){const p=parseExamTask(text,key);assert.equal(p.original,text);const actual=p.blocks.filter(b=>!b.added).flatMap(b=>b.items??[b.text]).join(' ');assert.ok(p.recognized,text);assert.equal(normalize(actual),normalize(text));assert.match(renderExamTask(text,key),/<strong>/);assert.equal((renderExamTask(text,key).match(/6 marks/g)||[]).length,1);}
test('pinned actual essay bank preserves wording and existing ideas',()=>{const file=process.env.ESSAY_FIXTURE;assert.ok(file,'Pinned essay source required');const rows=bank(file,'PRACTICE_BANK','\n];');assert.ok(rows.length>5);for(const r of rows){examine(r.question,'essay_writing');examine(essayTaskText(r),'essay_writing');}console.log('Essay tasks: '+rows.length);});
