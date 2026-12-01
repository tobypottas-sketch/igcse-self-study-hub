import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Hub build label matches the app entry revision and Home assets match each other', async () => {
  const [html, app] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/app.js', import.meta.url), 'utf8')
  ]);
  const build = html.match(/>Build ([\w-]+)<\/footer>/)?.[1];
  const entryRevision = html.match(/src="src\/app\.js\?v=([\w-]+)"/)?.[1];
  const homeStylesRevision = html.match(/href="home-skills\.css\?v=([\w-]+)"/)?.[1];
  const homeModuleRevision = app.match(/from '\.\/views\/home\.js\?v=([\w-]+)'/)?.[1];
  assert.ok(build, 'The page exposes a build label');
  assert.equal(entryRevision, build, 'Build label must match the app entry revision');
  assert.ok(homeStylesRevision, 'Home CSS retains its own release key');
  assert.notEqual(homeStylesRevision, entryRevision, 'Home assets use a separate revision from the Hub');
  assert.equal(homeModuleRevision, homeStylesRevision, 'Home CSS and Home module must agree');
});
