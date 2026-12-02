import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

test('admin section tabs render from cached admin state instead of refetching Supabase data', () => {
  const handler = source.match(/else if \(action\?\.startsWith\?\.\('admin-section-'\)\) \{([\s\S]*?)\n\s*\} else if \(action === 'activity-student'\)/)?.[1] ?? '';
  assert.match(handler, /\['accounts','classes','import'\]\.includes\(section\)/);
  assert.match(handler, /renderAdminSection\(section, \{[^}]*\}\);/);
  assert.match(source, /const renderAdminSection = async \(section = 'accounts', extras = \{\}, refresh = false\)/);
  const loader = source.match(/const preloadAdminData = \(force = false\) => \{([\s\S]*?)\n  \};/)?.[1] ?? '';
  assert.match(loader, /if \(!adminLoadPromise\) \{[\s\S]*?loadAdminData\(client\)/);
  assert.match(loader, /return adminLoadPromise;/);
});

test('CSV preview renders from cached admin state because validation is local', () => {
  const previewBranch = source.match(/else if \(kind === 'admin-preview-import'\) \{([\s\S]*?)\n\s*\}\n\s*\} catch/)?.[1] ?? '';
  assert.match(previewBranch, /renderCachedAdminSection\('import'/);
  assert.doesNotMatch(previewBranch, /renderAdminSection\('import'/);
});

test('admin data is prefetched only for active administrators while the hub is visible', () => {
  assert.match(source, /let adminLoadPromise = null/);
  assert.match(source, /const preloadAdminData = \(force = false\)/);
  assert.match(source, /if \(currentState\.profile\?\.role === 'admin' && currentState\.profile\.active !== false\) preloadAdminData\(\)\.catch/);
});

test('Back to Hub restores cached home state instead of refetching auth, profile and apps', () => {
  assert.match(source, /let cachedHomeState = null/);
  const handler = source.match(/else if \(action === 'admin-back'\) \{([\s\S]*?)\n\s*\}\n\s*else if \(action\?\.startsWith/)?.[1] ?? '';
  assert.match(handler, /if \(cachedHomeState\)/);
  assert.match(handler, /currentState = \{ \.\.\.cachedHomeState \}/);
  assert.doesNotMatch(handler.split('} else')[0], /loadAppState|renderCurrentState|auth\.getUser/);
  assert.match(
    handler,
    /renderHome\(root,currentState\.profile,currentState\.apps,meritSnapshot,\{autoOpenMerits:false\}\)/
  );
});
