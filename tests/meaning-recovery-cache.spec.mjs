import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const base = '627ec73afa81b2af638c8ee3fe16e8f4584e06eb';
const version = 'meaning-recovery-v1';
const root = resolve(import.meta.dirname, '..');
const directory = '/src/vocabulary/';
const entryPoints = ['index.html', 'vocabulary.html'];
function releaseFiles(base) {
  const changed = execFileSync('git', ['diff', '--name-only', base, '--', 'src', ...entryPoints], {
    cwd: root, encoding: 'utf8'
}).trim().split('\n');
const previous = new Map(changed.map(path => [
  path, execFileSync('git', ['show', `${base}:${path}`], { cwd: root })
]));
return { changed, previous };
}

const batchVersion = 'merit-popup-batch-v1';
const popupVersion = 'merit-popup-clear-all-v1';
const batchPaths = new Set(['src/app.js', 'src/admin/activity-data.js']);
const priorProduction = '93fdbb3a208c8b3c4ccb72bb2e20f2dbaed29cf9';
for (const [label, previousRelease, priorHubVersion] of [
  ['pre-Meaning', base, null],
  ['pre-Classes', 'c75daed884bd17aa70a614b8ff731e2af3e73f6f', version],
  ['previous production', priorProduction, popupVersion]
]) {
  test(`cold and returning browsers upgrade from ${label}`, async t => {
    const { changed, previous } = releaseFiles(previousRelease);

    let oldRelease = true;
    const requests = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname.slice(1);
      requests.push(url.pathname + url.search);
      if (path === 'fixture.html') {
        res.writeHead(200, { 'content-type':'text/html', 'cache-control':'no-store' });
        return res.end('<!doctype html><title>Cache verification without app roots</title>');
      }
      try {
        const file = resolve(root, path);
        if (!file.startsWith(root + sep)) return res.writeHead(404).end();
        const body = (oldRelease && previous.get(path)) || readFileSync(file);
        const script = path.endsWith('.js');
        res.writeHead(200, {
          'content-type': script ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html',
          'cache-control': script ? 'public, max-age=86400, immutable' : 'no-store'
        });
        res.end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const origin = `http://127.0.0.1:${server.address().port}`;

    async function load(page) {
      await page.goto(origin + '/fixture.html');
      return page.evaluate(async ({ directory, entryPoints }) => {
        const hub = await (await fetch('/' + entryPoints[0])).text();
        const vocabulary = await (await fetch('/' + entryPoints[1])).text();
        const hubEntry = hub.match(/src="(src\/app\.js\?[^"]+)"/)[1];
        const router = vocabulary.match(/src="(src\/vocabulary\/router\.js\?[^"]+)"/)[1];
        const routerSource = await (await fetch('/' + router)).text();
        const routes = Array.from(new Set([...routerSource.matchAll(
          /import\('\.?\/(app\.js\?[^']+|teacher-app\.js\?[^']+)'\)/g
        )].map(match => directory + match[1])));
        if (routes.length !== 2) throw new Error('Expected one student module and one teacher module');
        await Promise.all(['/' + hubEntry, '/' + router, ...routes].map(path => import(path)));
        return performance.getEntriesByType('resource').map(entry => new URL(entry.name))
          .filter(url => url.pathname.startsWith('/src/'))
          .map(url => url.pathname + url.search);
      }, { directory, entryPoints });
    }

    const warm = await browser.newPage();
    const before = await load(warm);
    assert.ok(before.some(url => url.includes('foundational-activity-builder.js?v=' + (priorHubVersion ? version : 'meaning-recognise-v1'))));
    if (priorHubVersion) assert.ok(before.includes('/src/app.js?v=' + priorHubVersion));
    assert.ok(requests.some(url => url.startsWith(directory + 'question-quality-gate.js')));
    oldRelease = false;

    const requestCount = requests.length;
    for (const [label, page] of [['returning', warm], ['fresh', await browser.newPage()]]) {
      const hits = await load(page);
      const modules = new Set([...changed, 'src/vocabulary/foundational-activity-builder.js', 'src/vocabulary/question-quality-gate.js']);
      for (const path of [...modules].filter(path => path.startsWith('src/'))) {
        assert.deepEqual([...new Set(hits.filter(url => url.split('?')[0] === '/' + path))],
          ['/' + path + '?v=' + (batchPaths.has(path) ? batchVersion : path === 'src/views/home.js' ? popupVersion : version)], `${label}: ${path}`);
      }
    }
    assert.ok(requests.includes(directory + 'question-quality-gate.js?v=' + version));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=' + version));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=' + popupVersion));
    if (previousRelease === priorProduction) await exerciseMeritPopup(warm, origin);
  });
}

async function exerciseMeritPopup(page, origin) {
  await page.goto(origin + '/fixture.html');
  await page.evaluate(async url => {
    const {bootApp} = await import(url);
    const root = document.createElement('main');
    root.id = 'app';
    const layout = document.createElement('link');
    layout.rel = 'stylesheet';
    layout.href = '/home-skills.css';
    document.head.append(layout);
    document.body.append(root);
    const profile = {id:'teacher', role:'teacher', active:true, display_name:'Test Teacher'};
    const students = [
      {id:'student-a',display_name:'Amina',class_name:'Class 1'},
      {id:'student-b',display_name:'Ben',class_name:'Class 1'},
      {id:'student-c',display_name:'Chen',class_name:'Class 2'}
    ];
    const missions = students.flatMap(({id}) => ['recognise','match','apply'].map(pathway_stage => ({
      student_id:id, unit_number:1, pathway_id:'meaning', pathway_stage,
      mission_kind:'pathway', outcome:'pass', completed_at:'2026-11-29T00:00:00Z'
    })));
    const awards = [];
    const calls = {auth:0,writes:[],complete:null,addNewMerit() {
      for (const pathway_stage of ['recognise','match','apply','recall','mastery']) {
        missions.push({...missions[0],unit_number:2,pathway_stage});
      }
    }};
    window.meritBatch = calls;
    await bootApp({
      auth:{getUser:async () => {calls.auth++;return {data:{user:{id:'teacher'}}};}},
      from(table) {
        if (table==='profiles') return {select:()=>({eq:()=>({single:async()=>({data:profile})})})};
        if (table==='apps') return {select:()=>({order:async()=>({data:[]})})};
        if (table==='vocabulary_merit_awards') return {upsert: (rows,options) => new Promise(resolve => {
          calls.writes.push({rows,options});
          calls.complete = error => {
            if (!error) awards.push(...rows);
            resolve({error});
          };
        })};
        throw new Error('Unexpected table: ' + table);
      },
      rpc:async name => {
        if (name!=='read_fast_merit_inputs') throw new Error('Unexpected RPC: ' + name);
        return {data:{state:'ready',version:'canonical-readiness-v1',coverage:{},inputs:{
          students,missions,awards,mastery:[],occurrences:[],assignedClassCount:2
        }}};
      }
    });
  }, '/src/app.js?v=' + batchVersion);

  const dialog = page.locator('[data-merit-dialog]');
  const clear = dialog.locator('[data-student-id="student-a"]');
  const all = dialog.locator('[data-action="merit-popup-clear-all"]');
  const badge = page.locator('#app [data-merit-bell]');
  const calls = () => page.evaluate(() => ({auth:window.meritBatch.auth,writes:window.meritBatch.writes}));
  const awaitWrites = n => page.waitForFunction(n => window.meritBatch.writes.length===n,n);
  const count = n => page.waitForFunction(n => document.querySelector('#app .home-merit-bell__count')?.textContent===String(n),n);
  const row = (student_id,merit_number) => ({student_id,merit_number,awarded_by:'teacher'});
  const options = {onConflict:'student_id,merit_number',ignoreDuplicates:true};

  await clear.waitFor();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-student-id="student-a"]')?.closest('li');
    return row && getComputedStyle(row).gridTemplateColumns.split(' ').length === 3;
  });
  await count(3);
  const initial = await calls();
  await clear.click();
  await awaitWrites(1);
  assert.equal(await clear.innerText(),'Clearing…');
  assert.equal(await clear.isDisabled(),true);
  await clear.evaluate(button => button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.deepEqual(await calls(),{auth:initial.auth+1,writes:[{rows:[row('student-a',1)],options}]});
  await page.evaluate(() => {window.meritBatch.addNewMerit();window.meritBatch.complete(null);});
  await count(2);
  assert.equal(await clear.count(),0);
  await dialog.locator('[data-merit-dismiss]').click();
  await count(3);
  await badge.click();
  assert.equal(await clear.getAttribute('data-merit-numbers'),'[2]');
  assert.deepEqual(await dialog.locator('.merit-dialog__class-heading span').allTextContents(),['2 merits','1 merit']);
  assert.ok(await badge.isVisible());

  page.on('dialog', d => d.accept());
  const expectedBulk = {rows:[row('student-a',2),row('student-b',1),row('student-c',1)],options};
  await all.click();
  await awaitWrites(2);
  assert.equal(await all.innerText(),'Clearing…');
  await all.evaluate(button => button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.deepEqual((await calls()).writes[1],expectedBulk);
  await page.evaluate(() => window.meritBatch.complete({message:'Synthetic failure'}));
  await page.getByText('Merits could not be confirmed. Please retry.').waitFor();
  await count(3);

  await all.click();
  await awaitWrites(3);
  assert.deepEqual(await calls(),{auth:initial.auth+3,writes:[{rows:[row('student-a',1)],options},expectedBulk,expectedBulk]});
  await page.evaluate(() => window.meritBatch.complete(null));
  await page.waitForFunction(() => !document.querySelector('#app .home-merit-bell__count'));
  assert.equal(await dialog.locator('.merit-dialog__class-heading').count(),0);
}
