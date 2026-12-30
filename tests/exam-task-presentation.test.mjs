import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parseExamTask,renderExamTask} from '../src/writing/exam-task.js';
import {emailTaskText,essayTaskText} from '../src/assessor/writing-app-adapters.js';
function bank(path,name,end){const html=fs.readFileSync(path,'utf8'),start=html.indexOf('const '+name+' = '),finish=html.indexOf(end,start)+end.length;assert.ok(start>=0&&finish>start);return vm.runInNewContext(html.slice(start,finish)+'; '+name);}
const normalize=s=>s.replace(/[;•]/g,' ').replace(/\s+/g,' ').trim();
function examine(text,key){const p=parseExamTask(text,key);assert.equal(p.original,text);const actual=p.blocks.filter(b=>!b.added).flatMap(b=>b.items??[b.text]).join(' ');assert.ok(p.recognized,text);assert.equal(normalize(actual),normalize(text));assert.match(renderExamTask(text,key),/<strong>/);assert.equal((renderExamTask(text,key).match(/6 marks/g)||[]).length,1);}
test('existing informal email bank tasks preserve wording',()=>{const list=bank('email-writing-app.html','EXAM_TASKS','\n];');assert.ok(list.length>=6);for(const c of list)examine(emailTaskText(c),'email_writing');console.log('Email tasks: '+list.length);});
test('existing review bank tasks preserve wording',()=>{const rows=Object.values(bank('review-writing.html','QUESTIONS','\n});')).flat();assert.ok(rows.length>5);for(const r of rows)examine(r.prompt,'review_writing');console.log('Review tasks: '+rows.length);});
test('pinned actual essay bank preserves wording and existing ideas',()=>{const file=process.env.ESSAY_FIXTURE;assert.ok(file,'Pinned essay source required');const rows=bank(file,'PRACTICE_BANK','\n];');assert.ok(rows.length>5);for(const r of rows){examine(r.question,'essay_writing');examine(essayTaskText(r),'essay_writing');}console.log('Essay tasks: '+rows.length);});
test('explicit bullets, existing guidance, fallback, escaped special characters',()=>{const q='You have started a club. Write an email to a friend. In your email, you must:\n• describe the club\n• explain why\n• suggest a similar club.\nWrite between 120 and 160 words.';const output=renderExamTask(q,'email_writing');assert.match(output,/<li>describe the club<\/li>/);assert.equal((output.match(/<li>/g)||[]).length,3);examine(q,'email_writing');examine(q+' You will receive up to 6 marks for content and up to 9 marks for language.','email_writing');assert.match(renderExamTask('<img src=x onerror=alert(1)>','review_writing'),/&lt;img/);assert.equal(parseExamTask('Unrecognised prompt','essay_writing').recognized,false);});
