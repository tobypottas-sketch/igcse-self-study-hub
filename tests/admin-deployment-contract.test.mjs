import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('account and class functions retain JWT and server-side staff gates in source', async () => {
  const [accounts, classes] = await Promise.all([
    readFile(new URL('../supabase/functions/admin-provision-user/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/functions/admin-class-action/index.ts', import.meta.url), 'utf8')
  ]);
  for (const source of [accounts, classes]) {
    assert.match(source, /Authorization/);
    assert.match(source, /auth\.getUser\(\)/);
    assert.match(source, /active/);
  }
  assert.match(accounts, /profileError \|\| !callerProfile\?\.active \|\| !\['admin','teacher'\]\.includes\(callerProfile\.role\)/);
  assert.match(classes, /profileError \|\| !callerProfile\?\.active \|\| callerProfile\.role !== 'admin'/);
});

test('browser admin code never contains Supabase secret-key configuration', async () => {
  const [app, accounts, classes, importer] = await Promise.all([
    readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/admin/accounts.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/admin/classes.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/admin/import.js', import.meta.url), 'utf8')
  ]);
  assert.doesNotMatch(`${app}\n${accounts}\n${classes}\n${importer}`, /SUPABASE_SECRET_KEYS|service_role/i);
});

test('admin Edge Functions answer browser CORS preflight and include CORS headers on responses', async () => {
  const [accounts, classes] = await Promise.all([
    readFile(new URL('../supabase/functions/admin-provision-user/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/functions/admin-class-action/index.ts', import.meta.url), 'utf8')
  ]);
  for (const source of [accounts, classes]) {
    assert.match(source, /Access-Control-Allow-Origin/);
    assert.match(source, /Access-Control-Allow-Headers/);
    assert.match(source, /authorization/i);
    assert.match(source, /x-client-info/i);
    assert.match(source, /apikey/i);
    assert.match(source, /content-type/i);
    assert.match(source, /req\.method === 'OPTIONS'/);
  }
});
