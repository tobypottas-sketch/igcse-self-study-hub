// The Unit Check registry: which units have an authored Unit Check. A unit with no entry has NO Unit Check: its card is not shown.
// To add a unit's check, author content/vocabulary/checks/unit-NN-check.js (same shape as unit-01-check.js) and list it here.
import { unit1VocabularyCheck } from './unit-01-check.js';
import { unit2VocabularyCheck } from './unit-02-check.js';
import { unit3VocabularyCheck } from './unit-03-check.js';
import { unit4VocabularyCheck } from './unit-04-check.js';
import { unit5VocabularyCheck } from './unit-05-check.js';
import { unit6VocabularyCheck } from './unit-06-check.js';
import { unit7VocabularyCheck } from './unit-07-check.js';
import { unit8VocabularyCheck } from './unit-08-check.js';
import { unit9VocabularyCheck } from './unit-09-check.js';
import { unit10VocabularyCheck } from './unit-10-check.js';
import { unit11VocabularyCheck } from './unit-11-check.js';
import { unit12VocabularyCheck } from './unit-12-check.js';
import { unit13VocabularyCheck } from './unit-13-check.js';
import { unit14VocabularyCheck } from './unit-14-check.js';

export const UNIT_CHECKS = Object.freeze({ 1:unit1VocabularyCheck, 2:unit2VocabularyCheck, 3:unit3VocabularyCheck, 4:unit4VocabularyCheck, 5:unit5VocabularyCheck, 6:unit6VocabularyCheck, 7:unit7VocabularyCheck, 8:unit8VocabularyCheck, 9:unit9VocabularyCheck, 10:unit10VocabularyCheck, 11:unit11VocabularyCheck, 12:unit12VocabularyCheck, 13:unit13VocabularyCheck, 14:unit14VocabularyCheck });

// The authored check for a unit, or null when the unit has none (or none with at least one form).
export function unitCheckFor(unitNumber, registry = UNIT_CHECKS) {
  const check = registry[String(Math.trunc(Number(unitNumber)))] ?? null;
  return check && Object.keys(check.forms ?? {}).length ? check : null;
}
