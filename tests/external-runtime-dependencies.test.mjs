import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Every file GitHub Pages serves to browsers (development-only folders excluded).
const repo = new URL('..', import.meta.url);
const served = execFileSync('git', ['ls-files'], { cwd: repo, encoding: 'utf8' }).split('\n')
  .filter(file => /\.(html|js|mjs|css|svg|json|webmanifest)$/.test(file))
  .filter(file => !/^(tests|scripts|supabase|workers|assessor-prototype|docs|tools|\.github|node_modules)\//.test(file));
const read = file => readFileSync(new URL(file, repo), 'utf8');

// Required external services and user-initiated links; anything else must be bundled locally.
const ALLOWED = new Map([
  ['grjshlamooglytsajoun.supabase.co', ['src/config.js']],
  ['igcse-writing-assessor.toby-pottas.workers.dev', ['src/assessor/client.js', 'src/assessor/student-client.js']],
  ['tobypottas-sketch.github.io', ['essay-writing.html', 'listening.html', 'paraphrasing.html', 'reading.html', 'src/microsoft-sign-in.js']],
  ['www.cambridgeinternational.org', ['src/assessor/view.js']]
]);
const NAMESPACE = /^(www\.)?w3\.org$/;

test('served files reference no external hosts beyond the documented required services', () => {
  const found = [];
  for (const file of served.filter(file => !file.startsWith('src/vendor/'))) {
    for (const [, host] of read(file).matchAll(/(?:https?:)?\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})/gi)) {
      if (NAMESPACE.test(host)) continue;
      if (!ALLOWED.get(host.toLowerCase())?.includes(file)) found.push(`${file}: ${host}`);
    }
  }
  assert.deepEqual([...new Set(found)], []);
});

test('no remote scripts, stylesheets, fonts or CSS imports', () => {
  const remote = /<script[^>]+src=["']?(?:https?:)?\/\/|<link[^>]+href=["']?(?:https?:)?\/\/|@import\s+(?:url\()?["']?(?:https?:)?\/\/|url\(["']?(?:https?:)?\/\/|\bimport\s*(?:\(|[^'"]*from\s*)["'](?:https?:)?\/\//i;
  assert.deepEqual(served.filter(file => remote.test(read(file))), []);
});

test('local Supabase bundle is self-contained and loaded by both auth clients', () => {
  const bundle = read('src/vendor/supabase-2.117.3.js');
  assert.doesNotMatch(bundle, /\bimport\s*\(|\bfrom\s*["']|importScripts\s*\(/);
  assert.match(read('src/vendor/supabase-LICENSES.txt'), /@supabase\/supabase-js 2\.117\.3 \(MIT\)/);
  const supabase = read('src/supabase.js');
  assert.match(supabase, /import\('\.\/vendor\/supabase-2\.117\.3\.js'\)/);
  assert.equal(supabase.match(/createClient\(/g).length, 1);
  assert.deepEqual(served.filter(file => !file.startsWith('src/vendor/') && /supabase-js|@supabase\//.test(read(file))), []);
});
