import { readFile } from 'node:fs/promises';
import { buildBanks, validateBattleQuestion, words } from './build-battle-banks.mjs';

const server = new URL('../supabase/functions/vocabulary-battles/index.ts', import.meta.url);
const previous = JSON.parse('[' + (await readFile(server, 'utf8')).split('const BANK:Question[]=[')[1].split('];')[0].trim() + ']');
const { privateBank, publicBank, rejected } = await buildBanks();
const privatePath = process.argv.find(arg => arg.startsWith('--private-bank='))?.slice('--private-bank='.length);
const productionBank = privatePath ? JSON.parse(await readFile(privatePath, 'utf8')) : privateBank;
if (!Array.isArray(productionBank) || productionBank.some(row =>
  !row || typeof row.id !== 'string' || !/^integrity-v[1-9]\d*-[a-z0-9_-]+$/i.test(row.id) ||
  !Number.isInteger(row.unit) || !previous.some(question => question.unit === row.unit) ||
  typeof row.prompt !== 'string' || !row.prompt.trim() || !['meaning', 'gap', 'term'].includes(row.kind) ||
  !validateBattleQuestion(row)
) || new Set(productionBank.map(row => row.id)).size !== productionBank.length) {
  throw new Error('Authenticated question bank is invalid.');
}
if ([...new Set(previous.map(row => row.unit))].some(unit => productionBank.filter(row => row.unit === unit).length < 10)) {
  throw new Error('Authenticated question bank is missing a full round for a published unit.');
}
const seed = 1987;
let state = seed;
const random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32);
const shuffle = rows => {
  const result = [...rows];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};
const characters = text => [...text].length;
const detail = text => (text.match(/[,;]|\b(?:that|which|who|when|because|although|such as)\b/giu) ?? []).length;
const farthest = (text, options) => {
  const rest = options.filter(option => option !== text);
  return Math.abs(characters(text) - rest.reduce((sum, option) => sum + characters(option), 0) / rest.length);
};

function measure(rows, randomisePosition) {
  const sample = [];
  for (const unit of new Set(rows.map(q => q.unit))) {
    const candidates = rows.filter(q => q.unit === unit);
    if (candidates.length < 10) throw new Error(`Unit ${unit} cannot supply ten questions`);
    for (let round = 0; round < 800; round++) {
      for (const row of shuffle(candidates).slice(0, 10)) {
        const order = randomisePosition ? shuffle([0, 1, 2, 3]) : [0, 1, 2, 3];
        sample.push({ ...row, options: order.map(i => row.options[i]), correct: order.indexOf(row.correct) });
      }
    }
  }
  return { overall: summarise(sample), slices: Object.fromEntries(
    [...new Set(sample.map(q => `${q.unit}/${q.kind ?? 'definition'}`))].sort()
      .map(key => [key, summarise(sample.filter(q => `${q.unit}/${q.kind ?? 'definition'}` === key))])
  ) };
}

function summarise(rows) {
  const win = Object.fromEntries(['longWords','longChars','shortWords','shortChars','detail','outlier','random','A','B','C','D','uniqueLongWords','uniqueLongChars','uniqueShortWords','uniqueShortChars'].map(key => [key, 0]));
  for (const { options, correct } of rows) {
    for (const [key, score, unique] of [
      ['longWords', words, 'uniqueLongWords'], ['longChars', characters, 'uniqueLongChars'],
      ['shortWords', s => -words(s), 'uniqueShortWords'], ['shortChars', s => -characters(s), 'uniqueShortChars'],
      ['detail', detail], ['outlier', farthest]
    ]) {
      const scores = options.map(option => score(option, options));
      const max = Math.max(...scores);
      const tied = scores.flatMap((value, i) => value === max ? [i] : []);
      if (unique && tied.length === 1 && tied[0] === correct) win[unique]++;
      if (tied[Math.floor(random() * tied.length)] === correct) win[key]++;
    }
    if (Math.floor(random() * 4) === correct) win.random++;
    win['ABCD'[correct]]++;
  }
  return { n: rows.length, ...Object.fromEntries(Object.entries(win).map(([key, count]) => [key, +(100 * count / rows.length).toFixed(2)])) };
}

const report = {
  seed,
  simulatedBattlesPerBank: 10400,
  questionPresentationsPerBank: 104000,
  rejected: rejected.length,
  banks: {
    before: { unique: previous.length, ...measure(previous, false) },
    productionCandidate: { unique: productionBank.length, ...measure(productionBank, true) },
    demoCandidate: { unique: publicBank.length, ...measure(publicBank, true) }
  }
};
console.log(JSON.stringify(report, null, 2));

if (process.argv.includes('--release-gate')) {
  const strategies = ['longWords', 'longChars', 'shortWords', 'shortChars', 'detail', 'outlier', 'A', 'B', 'C', 'D'];
  let failed = false;
  for (const [bank, data] of Object.entries(report.banks).filter(([key]) => key !== 'before')) {
    for (const [slice, row] of Object.entries({ overall: data.overall, ...data.slices })) {
      for (const strategy of strategies) {
        // Account for sampling noise in small slices. Very small slices are still reported for manual review.
        const margin = 1.96 * Math.sqrt(.3 * .7 / row.n) * 100;
        if (row.n >= 100 && row[strategy] > 30) {
          console.error(`${bank} ${slice} ${strategy}: ${row[strategy]}% (n=${row.n})`);
          failed = true;
        }
      }
    }
  }
  if (failed) process.exitCode = 1;
}
