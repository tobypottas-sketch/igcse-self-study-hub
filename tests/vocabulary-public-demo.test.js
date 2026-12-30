import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDemoStore, STARTING_XP, STORAGE_KEY } from '../src/demo/store.js';
import { catalogue } from '../src/demo/catalogue.js';
import { buildDemoRound, createDemoBattles } from '../src/demo/battles.js';
import { createDemoHomework } from '../src/demo/homework.js';
import { loadUnit, mark, questionsFor, setStage } from '../src/demo/vocabulary.js';
import { units } from '../src/demo/units.js';
import { releaseNumbers } from '../scripts/vocabulary-releases.mjs';

function storage() {
  const map = new Map([['production-session', 'sentinel']]);
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
}

test('demo reset and corruption recovery preserve unrelated browser storage', () => {
  const backing = storage();
  backing.setItem(STORAGE_KEY, '{corrupt');
  const store = createDemoStore(catalogue, backing);
  assert.equal(store.shop().wallet.available, STARTING_XP);
  store.update(state => { state.drafts.essay = 'Sample text'; });
  assert.equal(createDemoStore(catalogue, backing).read().drafts.essay, 'Sample text');
  assert.equal(createDemoStore(catalogue, storage()).read().drafts.essay, undefined);
  store.reset();
  assert.equal(backing.getItem(STORAGE_KEY), null);
  assert.equal(backing.getItem('production-session'), 'sentinel');
});

test('unavailable storage falls back to in-memory state', () => {
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } };
  const store = createDemoStore(catalogue, blocked);
  store.update(state => { state.drafts.email = 'Saved for this visit'; });
  assert.equal(store.read().drafts.email, 'Saved for this visit');
});

test('wallet derives XP from valid progress and charges each owned reward once', () => {
  const backing = storage();
  const store = createDemoStore(catalogue, backing);
  store.update(state => { state.missions['12:meaning:1:recognise'] = 9; });
  assert.equal(store.shop().wallet.available, STARTING_XP + 20);
  assert.match(store.reward('equip', 'neon-district'), /Purchase/);
  assert.match(store.reward('buy', 'neon-district'), /Added/);
  assert.match(store.reward('buy', 'neon-district'), /already own/);
  assert.match(store.reward('buy', 'celestial-realms'), /more demo XP/);
  assert.match(store.reward('send-to-production', 'neon-district'), /Unsupported/);
  assert.equal(store.shop().wallet.available, STARTING_XP + 20 - 2500);
  store.reward('equip', 'neon-district');
  assert.equal(store.read().equipped.themes, 'neon-district');
  store.reward('unequip', 'themes');
  assert.equal(store.read().equipped.themes, undefined);
  backing.setItem(STORAGE_KEY, JSON.stringify({ ...store.read(), balance: -99, owned: ['unrecognised', 'neon-district', 'neon-district'] }));
  assert.equal(store.shop().wallet.available, STARTING_XP + 20 - 2500);
});

test('homework follows local missions and unrecognised RPCs fail closed', async () => {
  const store = createDemoStore(catalogue, storage());
  const homework = createDemoHomework(store);
  assert.match((await homework.rpc('homework_create')).error.message, /Unsupported/);
  store.update(state => {
    state.missions['4:meaning:1:recognise'] = 9;
    state.missions['4:meaning:1:match'] = 9;
  });
  const { data } = await homework.rpc('homework_read');
  assert.equal(data.find(row => row.unit_number === 4).students[0].status, 'completed');
  const notifications = await homework.rpc('student_notifications_read');
  assert.ok(notifications.data.some(item => item.key === 'done-sample-upcoming'));
});

test('released pathways generate playable questions and use shared marking', async () => {
  assert.deepEqual(units.map(unit => unit.unitNumber), releaseNumbers());
  const latestUnit = units.at(-1);
  const unit = await loadUnit(latestUnit.unitNumber);
  for (const [pathway, sets] of Object.entries(latestUnit.pathways)) {
    const questions = questionsFor(unit, pathway, sets[0], 'recognise', 'demo-qa');
    assert.equal(questions.length, 10, pathway);
    for (const question of questions) {
      assert.ok(mark(question, question.question.markingReference.acceptedAnswers[0]), pathway);
      assert.ok(!mark(question, 'an unrelated response'), pathway);
    }
  }
  assert.equal(Object.keys(latestUnit.pathways).length, 6);
  assert.equal(setStage({ missions: { [`${latestUnit.unitNumber}:meaning:1:recognise`]: 9 } }, latestUnit.unitNumber, 'meaning', 1).currentStage, 'match');
});

test('public entry blocks script-initiated backend traffic and does not bootstrap the production app', () => {
  const html = readFileSync(new URL('../demo.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src 'none'/);
  assert.deepEqual([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(match => match[1]), ['src/demo/app.js?v=production-parity-v1-acceptance-v1']);
});

import { rewardArtworkPath } from '../src/vocabulary/rewards-art.js';

test('demo shop only exposes rewards with shipped artwork, excluding unreleased Dreamwave', () => {
  for (const item of catalogue) {
    const path = rewardArtworkPath(item.reward_id);
    assert.ok(path, item.reward_id);
    assert.ok(readFileSync(new URL('../' + path, import.meta.url)).length > 0, path);
  }
  for (const id of ['dreamwave', 'iridescent-frame', 'chrome-star-badge', 'dream-icon', 'prismatic-glow']) {
    assert.ok(!catalogue.some(item => item.reward_id === id), id);
  }
});

test('all demo battle classmates have catalogue cosmetics and all units can supply a full round', async () => {
  const service = createDemoBattles(createDemoStore(catalogue, storage()), 'Demo Student', { incoming: false });
  const { data: lobby } = await service.invoke({ action: 'lobby' });
  assert.equal(lobby.students.length, 10);
  for (const peer of lobby.students) {
    const identity = peer.identity;
    assert.ok(identity.active.avatars && identity.frame && identity.badge && identity.title, peer.display_name);
  }
  for (const { unitNumber } of units) {
    const questions = await buildDemoRound(unitNumber, () => 0.5);
    assert.equal(new Set(questions.map(q => q.id)).size, 10);
    assert.ok(questions.every(q => q.options.length === 4 && q.options[q.answer]), 'Unit ' + unitNumber);
  }
});
