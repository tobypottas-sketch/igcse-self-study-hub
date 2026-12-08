import { readFile, readdir, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const releases = new URL('content/vocabulary/releases/', root);
const server = new URL('supabase/functions/vocabulary-battles/index.ts', root);
const demo = new URL('src/demo/battle-bank.js', root);

export const words = text => text.trim().split(/\s+/).length;
const normalise = text => text.normalize('NFKC').toLowerCase().trim().replace(/[\s.,;:!?]+$/u, '').replace(/\s+/g, ' ');
const ratio = values => Math.max(...values) / Math.min(...values);

export function validateBattleQuestion({ options, correct, kind }) {
  if (!Number.isInteger(correct) || correct < 0 || correct > 3 || options?.length !== 4) return false;
  if (options.some(option => typeof option !== 'string' || !normalise(option))) return false;
  if (new Set(options.map(normalise)).size !== 4) return false;
  const counts = options.map(words);
  if (kind === 'meaning' && (Math.min(...counts) < 2 || ratio(counts) > 1.6)) return false;
  if (kind === 'gap' && new Set(counts).size !== 1) return false;
  return ratio(options.map(option => option.length)) <= (kind === 'gap' ? 1.45 : 1.6);
}

// Reviewed battle-specific wording for the two reported regressions.
const reviewedMeanings = {
  u1_39_atmosphere_meaning: ['the general mood of a place or event', 'the layout of a space used by visitors', 'the behaviour expected at a social event', 'the level of activity in a public space'],
  u1_39_atmosphere_paraphrase: ['the feeling created by the surroundings', 'the noise made by people in the crowd', 'the space set aside for the audience', 'the behaviour expected of the spectators'],
  u1_23_elite_meaning: ['belonging to a group with exceptional ability', 'representing the most common level of ability', 'having limited experience in a particular activity', 'being recognised mainly within a local community'],
  u1_23_elite_paraphrase: ['intended for those at the highest level', 'intended for players with some local experience', 'intended for people learning the basic skills', 'intended for teams from a single region']
};

function makeCandidates(unit, occurrence) {
  const item = unit.items.find(row => row.vocabularyId === occurrence.vocabularyId);
  const sense = item.senses.find(row => row.senseId === occurrence.senseId);
  const base = { unit: unit.unitNumber, correct: 0 };
  const meanings = (sense.masteryContexts ?? []).map(context => ({
    ...base,
    id: context.contextId,
    kind: 'meaning',
    prompt: `${context.text} What does “${item.term}” mean here?`,
    options: reviewedMeanings[context.contextId] ?? [context.meaning, ...(context.wrongMeanings ?? [])]
  }));
  const gaps = (sense.gapDistractors ?? []).flatMap(context => {
    const source = unit.contexts.find(row => row.occurrenceId === occurrence.occurrenceId && row.contextId === context.contextId);
    if (!source?.text || !context.answer) return [];
    const escaped = context.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
    const matches = [...source.text.matchAll(pattern)];
    if (matches.length !== 1) return [];
    return [{
      ...base,
      id: context.contextId,
      kind: 'gap',
      prompt: source.text.replace(pattern, '____'),
      options: [context.answer, ...(context.wrong ?? [])]
    }];
  });
  return [...meanings, ...gaps];
}

const spread = question => ratio(question.options.map(option => option.length));
const render = rows => rows.map(row => JSON.stringify(row)).join(',\n');

export async function buildBanks() {
  const privateBank = [];
  const publicBank = [];
  const rejected = [];
  const files = (await readdir(releases)).filter(file => /^unit-\d+\.js$/.test(file)).sort();
  for (const file of files) {
    const { default: unit } = await import(new URL(file, releases));
    if (unit.status !== 'live') continue;
    for (const occurrence of unit.occurrences.filter(row => row.status === 'live')) {
      const candidates = makeCandidates(unit, occurrence);
      const eligible = candidates.filter(validateBattleQuestion).sort((a, b) =>
        Number(Boolean(reviewedMeanings[b.id])) - Number(Boolean(reviewedMeanings[a.id])) || spread(a) - spread(b)
      );
      for (const question of candidates.filter(question => !validateBattleQuestion(question))) rejected.push(question.id);
      const [production, standalone] = eligible.filter((candidate, index) => eligible.findIndex(row => row.id === candidate.id) === index);
      if (production) privateBank.push({ ...production, id: `integrity-v1-${production.id}` });
      if (standalone) publicBank.push({ ...standalone, id: `demo-${standalone.id}` });
    }
  }
  return { privateBank, publicBank, rejected };
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) {
  const { privateBank, publicBank, rejected } = await buildBanks();
  if (process.argv.includes('--audit')) console.log(JSON.stringify({ privateBank, publicBank, rejected }));
  else {
    const source = await readFile(server, 'utf8');
    const replacement = `// BEGIN GENERATED BATTLE BANK\nconst CURRENT_BANK:Question[]=[\n${render(privateBank)}\n];\n// END GENERATED BATTLE BANK`;
    const updated = source.replace(/\/\/ BEGIN GENERATED BATTLE BANK[\s\S]*?\/\/ END GENERATED BATTLE BANK/, () => replacement);
    const publicSource = `// Generated by scripts/build-battle-banks.mjs from public vocabulary content.\nexport const demoBattleBank = [\n${render(publicBank)}\n];\n`;
    if (process.argv.includes('--check')) {
      if (updated !== source || publicSource !== await readFile(demo, 'utf8')) throw new Error('Run node scripts/build-battle-banks.mjs and review the changes.');
    } else {
      await writeFile(server, updated);
      await writeFile(demo, publicSource);
    }
  }
}
