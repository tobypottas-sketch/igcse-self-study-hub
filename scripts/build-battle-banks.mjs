import { readFile, readdir, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const releases = new URL('content/vocabulary/releases/', root);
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

// A set presents four distinct concepts from the same topic. Each can be the
// answer, so students have to distinguish the concepts across the full set.
const educationSets = [
  {
    terms: ['education', 'higher education', 'university', 'literacy'],
    definitions: [
      ['the process of teaching and learning', 'study at a college after school', 'an institution that awards academic degrees', 'the ability to read and write'],
      ['the development of knowledge through instruction', 'formal study after finishing secondary school', 'a place for degree courses and research', 'the skills needed for reading and writing']
    ]
  },
  {
    terms: ['preparation', 'assignment', 'examination', 'research'],
    definitions: [
      ['the work of getting ready for an activity', 'a task given as part of a course', 'a formal test of knowledge or ability', 'a systematic study to discover new information'],
      ['work done in advance of an event', 'a piece of work set for students', 'a test taken under formal conditions', 'an investigation aimed at finding new facts']
    ]
  },
  {
    terms: ['pronunciation', 'intonation', 'vocabulary', 'discussion'],
    definitions: [
      ['the way a word is spoken', 'the rise and fall of the voice', 'the words known or used by someone', 'a conversation about a shared topic'],
      ['the way someone says a word aloud', 'changes in pitch as someone speaks', 'the set of words in a language', 'a conversation where people exchange views']
    ]
  },
  {
    terms: ['employment', 'career', 'industry', 'qualification'],
    definitions: [
      ['the state of having paid work', 'the jobs held over a working life', 'businesses supplying a similar product or service', 'a record of meeting a course standard'],
      ['the situation of being in paid work', 'the path someone follows through different jobs', 'a group of businesses in one sector', 'an official record of a passed course']
    ]
  }
];

function reviewedEducationQuestions(item, occurrence) {
  const set = educationSets.find(row => row.terms.includes(item.term));
  if (!set) return [];
  return set.definitions.map((options, index) => ({
    id: `${occurrence.occurrenceId}_concept_${index}`,
    kind: 'meaning',
    prompt: `What does “${item.term}” mean in education or work?`,
    unit: 10,
    correct: set.terms.indexOf(item.term),
    options
  }));
}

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
  return [...(unit.unitNumber === 10 ? reviewedEducationQuestions(item, occurrence) : []), ...meanings, ...gaps];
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
        Number(Boolean(reviewedMeanings[b.id]) || b.id.includes('_concept_')) - Number(Boolean(reviewedMeanings[a.id]) || a.id.includes('_concept_')) || spread(a) - spread(b)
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
  const { publicBank } = await buildBanks();
  const publicSource = `// Generated by scripts/build-battle-banks.mjs from public vocabulary content.\nexport const demoBattleBank = [\n${render(publicBank)}\n];\n`;
  if (process.argv.includes('--check')) {
    if (publicSource !== await readFile(demo, 'utf8')) throw new Error('Run node scripts/build-battle-banks.mjs and review the changes.');
  } else {
    await writeFile(demo, publicSource);
  }
}
