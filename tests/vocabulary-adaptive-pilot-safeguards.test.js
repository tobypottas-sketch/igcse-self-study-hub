import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {saveVocabularyMeritSelection} from '../src/vocabulary/merit-awards.js';

const source = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('adaptive answer digests are keyed with a server-only secret', async () => {
  const code = await source('supabase/functions/vocabulary-attempt-action/index.ts');
  assert.match(code, /importKey\('raw',new TextEncoder\(\)\.encode\(secretKey\)/);
  assert.match(code, /crypto\.subtle\.sign\('HMAC',hmacKey/);
  assert.doesNotMatch(code, /crypto\.subtle\.digest\('SHA-256',new TextEncoder\(\)\.encode\(signature\)\)/);
});

test('adaptive actions require a completed password change', async () => {
  const code = await source('supabase/functions/vocabulary-adaptive-action/index.ts');
  assert.match(code, /select\('role,active,must_change_password'\)/);
  assert.match(code, /profile\.must_change_password!==false\)\s*return json\(\{error:'Password change required'\},403\)/);
});

test('a completion for a revised Set routes the learner to standard practice', async () => {
  const code = await source('supabase/functions/vocabulary-adaptive-action/index.ts');
  assert.match(code, /existing\?\.status==='completed_verified'/);
  assert.match(code, /standard\(revised\?'set_revised':existing\.status\)/);
  assert.match(code, /nextAction:!existing\|\|revised\?'start_standard'/);
  assert.match(code, /out\.status==='completed_verified'&&!revised\?'set_completed'/);
});

test('XP calculations register Set coverage for verified accelerated units', async () => {
  for (const path of ['supabase/functions/vocabulary-reward-wallet-sync/index.ts',
    'supabase/functions/vocabulary-reward-xp-audit/index.ts',
    'supabase/functions/vocabulary-reward-cohort-audit/index.ts']) {
    assert.match(await source(path), /provisional\?\.releasedComplete\|\|provisional\?\.unitMastered\|\|adaptive\)\)continue;/, path);
  }
});

test('word Set states include verified accelerated Sets', async () => {
  assert.match(await source('src/vocabulary/app.js'), /function wordSetStatesFor[^\n]*setRows:visibleSetRows\(\)/);
});

test('large merit selections are split within the secure endpoint limits', async () => {
  const calls = [];
  const client = {functions:{invoke:async (_name, {body}) => {
    calls.push(body.entries);
    return {data:{ok:true,recordedCount:body.entries.length},error:null};
  }}};
  const entries = [];
  for (let s = 0; s < 300; s++) for (let n = 1; n <= 4; n++) entries.push({studentId:`student-${s}`,number:n});
  await saveVocabularyMeritSelection(client, 'admin', entries);
  assert.equal(calls.flat().length, 1200);
  assert.ok(calls.length >= 2);
  for (const part of calls) {
    assert.ok(part.length <= 1024);
    assert.ok(new Set(part.map(e => e.studentId)).size <= 256);
  }
  await assert.rejects(saveVocabularyMeritSelection({functions:{invoke:async () =>
    ({data:{ok:true,recordedCount:0},error:null})}}, 'admin', entries), /could not be confirmed/);
});

test('home XP loads Set coverage for verified accelerated units like the server', async () => {
  assert.match(await source('src/vocabulary/app.js'), /unitProgress\?\.releasedComplete \|\| unitProgress\?\.unitMastered \|\| adaptive\)\) continue;/);
});
