import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const input = process.argv[2];
if (!input) throw new Error('Supply the reviewed private bank JSON file outside the repository.');
const bankPath = await realpath(input);
const relativeInput = relative(root, bankPath);
if (!isAbsolute(relativeInput) && !relativeInput.startsWith('../')) {
  throw new Error('The authenticated bank must be stored outside the repository.');
}

const sourcePath = join(root, 'supabase/functions/vocabulary-battles/index.ts');
const source = await readFile(sourcePath, 'utf8');
const marker = 'const CURRENT_BANK:Question[]=[];';
if (source.split(marker).length !== 2) throw new Error('The server source must have exactly one empty private bank.');
const bank = JSON.parse(await readFile(bankPath, 'utf8'));
// A private, individually reviewed release manifest is mandatory. A generator's
// structural validity or review packet with pending status is not approval.
const reviewArg = process.argv[4];
if (!reviewArg) throw new Error('Supply the private individual-approval manifest as argument four.');
const reviewPath = await realpath(reviewArg);
const relativeReview = relative(root, reviewPath);
if (!isAbsolute(relativeReview) && !relativeReview.startsWith('../')) {
  throw new Error('Individual review records must be stored outside the repository.');
}
const records = JSON.parse(await readFile(reviewPath, 'utf8'));
if (!Array.isArray(records) || records.length !== bank.length) {
  throw new Error('Exactly one individual review record is required for every active question.');
}
const reviews = new Map();
for (const record of records) {
  if (!record || typeof record.id !== 'string' || reviews.has(record.id) ||
      record.reviewStatus !== 'approved' || !/^[a-f0-9]{64}$/.test(record.reviewDigest ?? '')) {
    throw new Error('Missing, duplicated, malformed or unapproved individual review record.');
  }
  reviews.set(record.id, record.reviewDigest);
}
const counts = new Map();
for (const q of bank) {
  const digest = createHash('sha256')
    .update(JSON.stringify([q.unit, q.kind, q.prompt, q.options, q.correct]))
    .digest('hex');
  if (reviews.get(q.id) !== digest) {
    throw new Error('Question has no approved review matching its exact wording and answer: ' + q.id);
  }
  counts.set(q.unit, (counts.get(q.unit) ?? 0) + 1);
}
if (bank.length < 1300 || [...Array(13)].some((_, i) => (counts.get(i + 1) ?? 0) < 100) ||
    [...counts.keys()].some(unit => !Number.isInteger(unit) || unit < 1 || unit > 13)) {
  throw new Error('Release requires at least 100 approved questions in each of 13 units (1300 overall).');
}

const archiveMarker = 'const ARCHIVED_PRIVATE_BANK:Question[]=[];';
if (source.split(archiveMarker).length !== 2) throw new Error('The server source must have exactly one empty private archive.');
const archiveArg = process.argv[3];
if (!archiveArg) throw new Error('Supply the exact retired 364-question private bank as argument three.');
let archive = [];
if (archiveArg) {
  const archivePath = await realpath(archiveArg);
  const relativeArchive = relative(root, archivePath);
  if (!isAbsolute(relativeArchive) && !relativeArchive.startsWith('../')) throw new Error('The historical private bank must stay outside the repository.');
  archive = JSON.parse(await readFile(archivePath, 'utf8'));
}
if (!Array.isArray(archive) || archive.some(q => !q || typeof q.id !== 'string' || !/^integrity-v[1-9]\\d*-[a-z0-9_-]+$/i.test(q.id) || !Number.isInteger(q.unit) || !Array.isArray(q.options) || q.options.length !== 4 || !Number.isInteger(q.correct) || q.correct < 0 || q.correct > 3 || typeof q.prompt !== 'string' || q.options.some(o => typeof o !== 'string'))) throw new Error('Invalid historical bank.');
if (new Set([...archive, ...bank].map(q => q.id)).size !== archive.length + bank.length) throw new Error('Duplicate question IDs across active and historical banks.');
if (archive.length !== 364 || new Set(archive.map(q => q.id)).size !== 364) {
  throw new Error('The full 364-question retired private bank is required for historical scoring.');
}
const historicalIds = new Set(archive.map(q => q.id));
for (const label of ['BANK', 'LEGACY_BANK']) {
  const prefix = 'const ' + label + ':Question[]=[';
  if (!source.includes(prefix)) throw new Error('Missing historical bank: ' + label);
  const historical = JSON.parse('[' + source.split(prefix)[1].split('];')[0] + ']');
  for (const q of historical) {
    if (historicalIds.has(q.id)) throw new Error('Historical bank question ID collision: ' + q.id);
    historicalIds.add(q.id);
  }
}
if (bank.some(q => historicalIds.has(q.id))) {
  throw new Error('An active question ID collides with a historical scoring ID.');
}

execFileSync(process.execPath, [
  join(root, 'scripts/audit-battle-banks.mjs'), '--release-gate', '--private-bank=' + bankPath
], { stdio: ['ignore', 'ignore', 'inherit'] });

const bundle = await mkdtemp(join(await realpath(tmpdir()), 'vocab-battles-private-'));
const functions = join(bundle, 'supabase/functions');
await mkdir(join(functions, 'vocabulary-battles'), { recursive: true, mode: 0o700 });
await mkdir(join(functions, '_shared'), { mode: 0o700 });
await copyFile(join(root, 'supabase/functions/_shared/vocabulary-avatar.ts'), join(functions, '_shared/vocabulary-avatar.ts'));
await writeFile(join(functions, 'vocabulary-battles/index.ts'), source.replace(
  archiveMarker, () => 'const ARCHIVED_PRIVATE_BANK:Question[]=' + JSON.stringify(archive) + ';'
).replace(
  marker, () => 'const CURRENT_BANK:Question[]=' + JSON.stringify(bank) + ';'
), { mode: 0o600 });
console.log(bundle);
