import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { missionMeritProgress } from '../src/vocabulary/merits.js';
import { renderEngagementHome } from '../src/vocabulary/views.js';

test('student identity decoration does not observe its own nested writes', async () => {
  const source = await readFile(new URL('../src/vocabulary/app.js', import.meta.url), 'utf8');
  const install = source.match(/^function installStudentIdentityObserver\(\)\{[\s\S]*?^\}/m)?.[0];
  assert.ok(install, 'exercise the installer used by Vocabulary');
  const topbar = {};
  const root = { querySelector: selector => selector === '.vocab-topbar' ? topbar : null };
  let observer;
  let options;
  let pending = false;
  let writes = 0;
  const cosmeticModule = {
    decorateStudentIdentity(target) {
      assert.equal(target, root);
      writes += 1;
      if (options.subtree) pending = true;
    }
  };
  vm.runInNewContext('let identityObserver;\n' + install + '\ninstallStudentIdentityObserver();', {
    root, state:{ preview:false, profile:{ display_name:'Synthetic Student' } },
    liveCosmeticShop:{}, cosmeticModule,
    MutationObserver:class {
      constructor(callback) { observer = callback; }
      observe(target, config) { assert.equal(target, root); options = config; }
    }
  });
  assert.equal(options.childList, true);
  for (const replacement of [1, 2]) {
    pending = true;
    for (let round = 0; pending && round < 20; round += 1) {
      pending = false;
      observer();
    }
    assert.equal(writes, replacement);
    assert.equal(pending, false);
  }
});

test('a fresh progress render includes the current mission merit copy', () => {
  const level = { level:1, progressPercent:0, xpIntoLevel:0, xpForNextLevel:100 };
  const weekly = { label:'Weekly goal', activeDays:0 };
  const before = missionMeritProgress();
  const after = missionMeritProgress([{
    unitNumber:1, pathwayId:'meaning', stage:'recall', kind:'pathway',
    setNumber:1, outcome:'pass', completedAt:'2026-11-01T12:00:00Z'
  }]);
  for (const merit of [before, after]) {
    const html = renderEngagementHome({ level, weekly, merit });
    assert.ok(html.includes(`data-merit-progress>${merit.copy}</p>`));
  }
  assert.notEqual(before.copy, after.copy);
});
