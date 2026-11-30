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
const classesProduction = '80afc38a47f66f353e574675b2fbfa1fe101d1f8';
const currentProduction = '93fdbb3a208c8b3c4ccb72bb2e20f2dbaed29cf9';
const adaptiveVersion = 'adaptive-v3-2c-v1';
const edgeOnly = 'src/vocabulary/merit-atomic-evaluation.js';
function pathsAt(base) {
  return execFileSync('git', ['diff', '--name-only', base, '--', 'src', ...entryPoints], {
    cwd: root, encoding: 'utf8'
  }).trim().split('\n').filter(Boolean);
}
const adaptiveModules = new Set(pathsAt(currentProduction));
function releaseFiles(base) {
  const changed = pathsAt(base);
  const priorFiles = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', base], {
    cwd: root, encoding: 'utf8'
  }).trim().split('\n'));
  const previous = new Map(changed.filter(path => priorFiles.has(path)).map(path => [
    path, execFileSync('git', ['show', base + ':' + path], { cwd: root })
  ]));
  return { changed, previous };
}

for (const [label, previousRelease, priorHubVersion] of [
  ['pre-Meaning', base, null],
  ['pre-Classes', 'c75daed884bd17aa70a614b8ff731e2af3e73f6f', version],
  ['pre-merit-popup', classesProduction, 'classes-navigation-v1'],
  ['current production', currentProduction, 'merit-popup-clear-all-v1']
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
          'content-type': script ? 'text/javascript' : 'text/html',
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
    const priorBuilderVersion = priorHubVersion ? version : 'meaning-recognise-v1';
    assert.ok(before.includes(directory + 'foundational-activity-builder.js?v=' + priorBuilderVersion));
    if (priorHubVersion) assert.ok(before.includes('/src/app.js?v=' + priorHubVersion));
    assert.ok(requests.some(url => url.startsWith(directory + 'question-quality-gate.js')));
    oldRelease = false;

    const requestCount = requests.length;
    for (const [label, page] of [['returning', warm], ['fresh', await browser.newPage()]]) {
      const hits = await load(page);
      const modules = new Set([...changed, 'src/vocabulary/foundational-activity-builder.js', 'src/vocabulary/question-quality-gate.js']);
      for (const path of [...modules].filter(path => path.startsWith('src/') && path !== edgeOnly)) {
        assert.deepEqual([...new Set(hits.filter(url => url.split('?')[0] === '/' + path))],
          ['/' + path + '?v=' + (adaptiveModules.has(path) ? adaptiveVersion : path === 'src/views/home.js' ? 'merit-popup-clear-all-v1' : version)], `${label}: ${path}`);
      }
    }
    assert.ok(requests.includes(directory + 'question-quality-gate.js?v=' + version));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=' + version));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=classes-navigation-v1'));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=merit-popup-clear-all-v1'));
  });
}
