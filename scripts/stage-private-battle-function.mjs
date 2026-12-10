import { execFileSync } from 'node:child_process';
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
const archiveMarker = 'const ARCHIVED_PRIVATE_BANK:Question[]=[];';
if (source.split(archiveMarker).length !== 2) throw new Error('The server source must have exactly one empty private archive.');
const archiveArg = process.argv[3];
let archive = [];
if (archiveArg) {
  const archivePath = await realpath(archiveArg);
  const relativeArchive = relative(root, archivePath);
  if (!isAbsolute(relativeArchive) && !relativeArchive.startsWith('../')) throw new Error('The historical private bank must stay outside the repository.');
  archive = JSON.parse(await readFile(archivePath, 'utf8'));
}
if (!Array.isArray(archive) || archive.some(q => !q || typeof q.id !== 'string' || !/^integrity-v[1-9]\\d*-[a-z0-9_-]+$/i.test(q.id) || !Number.isInteger(q.unit) || !Array.isArray(q.options) || q.options.length !== 4 || !Number.isInteger(q.correct) || q.correct < 0 || q.correct > 3 || typeof q.prompt !== 'string' || q.options.some(o => typeof o !== 'string'))) throw new Error('Invalid historical bank.');
if (new Set([...archive, ...bank].map(q => q.id)).size !== archive.length + bank.length) throw new Error('Duplicate question IDs across active and historical banks.');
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
