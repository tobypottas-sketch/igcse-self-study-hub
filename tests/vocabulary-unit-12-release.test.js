import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import unit from '../content/vocabulary/releases/unit-12.js';
import { validateUnit } from '../content/vocabulary/schema.js';
import { releasePlannerContent } from '../content/vocabulary/readiness-report.js';
import { buildPathwayCoverage } from '../src/vocabulary/pathway-coverage.js';
import { eligibleTargetsForPathwayStage, planPathwayQuestion } from '../src/vocabulary/pathway-planner.js';
import { generatedChunks, outFile } from '../scripts/generate-unit1-sync-sql.mjs';
import { loadReleases } from '../scripts/vocabulary-releases.mjs';
import { releaseFingerprint, readLock } from '../scripts/vocabulary-content-checksum.mjs';
import { membershipRows } from '../scripts/generate-set-membership-sql.mjs';
import { unitCheckFor } from '../content/vocabulary/checks/index.js';
import { attemptPayload, nextCheckState, scoreCheck } from '../src/vocabulary/unit-check-model.js';
import { availableGames, gamesFor } from '../src/vocabulary/games/games-data.js';
import { buildBlitzPool } from '../src/vocabulary/games/blitz-engine.js';
import { createConnections, withWordClasses } from '../src/vocabulary/games/connections-engine.js';

const content = releasePlannerContent(unit);
const terms = 'organisation|volunteer|charity|purpose|member|opportunity|destination|outreach|confidence|craft|agriculture|nursery|range|unique|boost|caring for|throughout|inclusive|bustling|benefit|participant|duration|mutual|leadership|embrace|specifically|stability|insight|fundraising|independence|democratic|reinforce|awareness|environmental issue|civil defence|quality of life|nature exploration|expedition|observation|campaigning|consumerism|emergency|disaster|threatening|welfare|archaeological|civilisation|accumulated|accessible|distribute'.split('|');

test('the 50 source terms publish in order under IDs disjoint from earlier units', async () => {
  assert.deepEqual(unit.items.map(item => item.term), terms);
  assert.deepEqual(validateUnit(unit).errors, []);
  const earlierIds = new Set((await loadReleases()).filter(row => row.unitNumber < 12)
    .flatMap(({ release }) => release.items.map(item => item.vocabularyId)));
  assert.ok(unit.items.every(item => !earlierIds.has(item.vocabularyId)));
  assert.deepEqual(releaseFingerprint(unit), readLock(12));
  for (const { number, text } of generatedChunks(12)) {
    assert.equal(text, fs.readFileSync(outFile(number, 12), 'utf8'));
  }
});

test('all six pathways produce complete published Sets and build questions at every stage', () => {
  const pathways = ['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'];
  const stages = ['recognise','match','apply','recall','mastery'];
  const coverage = buildPathwayCoverage({ content });
  const members = membershipRows([unit]);
  for (const pathwayId of pathways) {
    assert.equal(coverage[pathwayId].available, true, pathwayId);
    assert.ok(members.filter(row => row.pathway === pathwayId && row.set === 1).length === 10, pathwayId);
    for (const stageId of stages) {
      const eligible = eligibleTargetsForPathwayStage({ pathwayId, stageId, content });
      assert.ok(eligible.length >= 10, `${pathwayId}/${stageId}`);
      for (const target of eligible.slice(0,10)) {
        assert.ok(planPathwayQuestion({ pathwayId, stageId, content, target, seed:'unit12-qa' })?.question, `${pathwayId}/${stageId}`);
      }
    }
  }
});

test('all three forms score correctly and record distinct Unit 12 attempts', () => {
  const check = unitCheckFor(12);
  const ids = new Set(unit.occurrences.map(row => row.occurrenceId));
  const attempts = [];
  const tested = new Set();
  for (const formId of ['A','B','C']) {
    const { attemptNumber } = nextCheckState(attempts);
    assert.equal(nextCheckState(attempts).formId, formId);
    const form = check.forms[formId];
    assert.equal(form.questions.length, 10);
    assert.equal((form.passage.match(/\[\[[1-6]\]\]/g) ?? []).length, 6);
    for (const q of form.questions) {
      assert.ok(ids.has(q.target) && !tested.has(q.target), q.id);
      tested.add(q.target);
      if (q.choices) assert.ok(new Set(q.choices).size === 4 && q.choices.includes(q.answer), q.id);
    }
    const { score, maxScore } = scoreCheck(form, Object.fromEntries(form.questions.map(q => [q.id, q.answer])));
    assert.deepEqual([score, maxScore], [10, 10]);
    attempts.push(attemptPayload({ unitNumber:12, formId, attemptNumber, score, maxScore }));
  }
  assert.equal(nextCheckState(attempts).locked, true);
});

test('both games serve the Unit 12 words and score via the shared engines', () => {
  assert.deepEqual(availableGames(12), ['blitz','connections']);
  const data = gamesFor(12);
  let seed = 42;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const pool = buildBlitzPool(unit, random, data.blitz);
  assert.deepEqual(new Set(pool.map(row => row.term)), new Set(terms));
  for (const row of pool) {
    const question = row.build();
    assert.equal(new Set(question.options).size, 4, row.id);
    assert.ok(question.options[question.answerIndex], row.id);
  }
  const puzzles = withWordClasses(data.connections.puzzles, unit.items);
  assert.deepEqual(puzzles.map(row => row.target), terms);
  for (const puzzle of puzzles) {
    const game = createConnections({ puzzles:[puzzle] });
    assert.equal(puzzle.clues.length, 4);
    assert.equal(new Set(puzzle.help).size, 2);
    assert.ok(puzzle.help.every(word => terms.includes(word) && word !== puzzle.target));
    game.guess(puzzle.target);
    assert.equal(game.summary().score, 500);
  }
});
