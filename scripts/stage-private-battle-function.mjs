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
execFileSync(process.execPath, [
  join(root, 'scripts/audit-battle-banks.mjs'), '--release-gate', '--private-bank=' + bankPath
], { stdio: ['ignore', 'ignore', 'inherit'] });

const bundle = await mkdtemp(join(await realpath(tmpdir()), 'vocab-battles-private-'));
const functions = join(bundle, 'supabase/functions');
await mkdir(join(functions, 'vocabulary-battles'), { recursive: true, mode: 0o700 });
await mkdir(join(functions, '_shared'), { mode: 0o700 });
await copyFile(join(root, 'supabase/functions/_shared/vocabulary-avatar.ts'), join(functions, '_shared/vocabulary-avatar.ts'));
await writeFile(join(functions, 'vocabulary-battles/index.ts'), source.replace(
  marker, () => 'const CURRENT_BANK:Question[]=' + JSON.stringify(bank) + ';'
), { mode: 0o600 });
console.log(bundle);
