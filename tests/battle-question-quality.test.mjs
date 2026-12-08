import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBanks, validateBattleQuestion } from '../scripts/build-battle-banks.mjs';

test('rejects the original mixed-format questions, duplicate options and invalid keys', () => {
  const atmosphere = ['temperature', 'schedule', 'the feeling or mood created in a place or situation', 'audience'];
  const elite = ['average', 'beginner', 'belonging to the highest level of ability or performance', 'local'];
  for (const options of [atmosphere, elite]) {
    assert.equal(validateBattleQuestion({ kind: 'meaning', correct: 2, options }), false);
  }
  for (const row of [
    { kind: 'meaning', correct: 4, options: ['first choice', 'second choice', 'third choice', 'fourth choice'] },
    { kind: 'meaning', correct: 0, options: ['first choice', 'First choice.', 'third choice', 'fourth choice'] },
    { kind: 'gap', correct: 0, options: ['player', 'amateur athlete', 'coach', 'referee'] },
    { kind: 'gap', correct: 0, options: ['player', 'amateur', '', 'referee'] }
  ]) assert.equal(validateBattleQuestion(row), false);
});

test('both candidate banks use validated, distinct source questions and sustain every unit', async () => {
  const { privateBank, publicBank } = await buildBanks();
  const productionSources = new Set(privateBank.map(row => row.id.replace('integrity-v1-', '')));
  for (const row of publicBank) assert.ok(!productionSources.has(row.id.replace('demo-', '')));
  for (const bank of [privateBank, publicBank]) {
    assert.equal(new Set(bank.map(row => row.id)).size, bank.length);
    for (const row of bank) assert.ok(validateBattleQuestion(row), row.id);
    for (let unit = 1; unit <= 13; unit++) assert.ok(bank.filter(row => row.unit === unit).length >= 10);
    for (const word of ['elite', 'atmosphere']) {
      const row = bank.find(row => row.id.includes(`_${word}_`));
      assert.ok(row, word);
      const definition = word === 'elite' ? /highest|very best/ : /mood|feeling/;
      if (row.kind === 'term') {
        assert.equal(row.options[row.correct], word);
        assert.match(row.prompt, definition);
      } else {
        assert.match(row.prompt, new RegExp(`“${word}”`));
        assert.match(row.options[row.correct], definition);
      }
    }
  }
});

test('each concept set has four related options and exercises every answer', async () => {
  const { privateBank, publicBank } = await buildBanks();
  for (const bank of [privateBank, publicBank]) {
    const groups = new Map();
    for (const row of bank) {
      const key = JSON.stringify([row.unit, row.kind, row.options]);
      const answers = groups.get(key) ?? [];
      answers.push(row.correct);
      groups.set(key, answers);
    }
    for (const answers of groups.values()) assert.deepEqual(answers.sort(), [0, 1, 2, 3]);
  }
});
