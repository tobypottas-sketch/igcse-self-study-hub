// Offline evaluation only. No AI, student records, or network requests.
// The input corpus must be fictional or school-authorised and teacher marked.
const types = new Set(['email', 'review', 'essay']);
const limits = { content: 6, language: 9 };
const validMark = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
function band(kind, mark) {
  if (mark === 0) return 0;
  return kind === 'content' ? (mark <= 2 ? 1 : mark <= 4 ? 2 : 3) : (mark <= 3 ? 1 : mark <= 6 ? 2 : 3);
}
const nonblank = v => typeof v === 'string' && v.trim().length > 0;
const round = v => Math.round(v * 10000) / 10000;
function criterion(kind, complete) {
  const differences = complete.map(({ reference, run }) => run.marks[kind] - reference[kind]);
  const n = differences.length;
  return { n, exact: differences.filter(d => d === 0).length, withinOne: differences.filter(d => Math.abs(d) <= 1).length,
    sameBand: complete.filter(({ reference, run }) => band(kind, reference[kind]) === band(kind, run.marks[kind])).length,
    meanSignedError: n ? round(differences.reduce((s, d) => s + d, 0) / n) : null };
}
/** A single fixed rubric/model/prompt configuration. All planned runs count, including failures. */
export function evaluateCalibration({ provenance, cases, runs, plannedRunsPerCase = 2 }) {
  if (!provenance || !['rubricVersion','modelVersion','promptVersion'].every(k => nonblank(provenance[k]))) throw Error('Explicit version provenance required');
  if (!Array.isArray(cases) || !cases.length || !Array.isArray(runs) || !Number.isInteger(plannedRunsPerCase) || plannedRunsPerCase < 2) throw Error('Invalid benchmark or repeat count');
  const byId = new Map();
  for (const c of cases) {
    if (!nonblank(c.id) || byId.has(c.id) || !types.has(c.type) || !nonblank(c.task) || !nonblank(c.response) || !['fictional','authorised_anonymised'].includes(c.source) || c.teacherConfirmed !== true || !nonblank(c.reference?.contentRationale) || !nonblank(c.reference?.languageRationale) || !Object.entries(limits).every(([k,max]) => validMark(c.reference[k],max))) throw Error('Every unique script needs authorised source and confirmed teacher reference');
    byId.set(c.id,c);
  }
  const runKeys = new Set();
  const perCase = new Map(cases.map(c => [c.id,[]]));
  for (const run of runs) {
    const c = byId.get(run.caseId);
    const key = JSON.stringify([run.caseId,run.repeat]);
    if (!c || !Number.isInteger(run.repeat) || run.repeat < 1 || run.repeat > plannedRunsPerCase || runKeys.has(key) || !['complete','partial','failed'].includes(run.status) || !['rubricVersion','modelVersion','promptVersion'].every(k => run.provenance?.[k] === provenance[k])) throw Error('Run identity, status or version mismatch');
    if (run.status === 'complete' && (!Object.entries(limits).every(([k,max]) => validMark(run.marks?.[k],max)) || run.marks.total !== run.marks.content + run.marks.language)) throw Error('Invalid complete mark');
    if (run.status !== 'complete' && run.marks != null) throw Error('Partial or failed run cannot contribute marks');
    if (run.quotes != null && (!Array.isArray(run.quotes) || run.quotes.some(q => !nonblank(q)))) throw Error('Invalid evidence quotes');
    runKeys.add(key);
    perCase.get(c.id).push(run);
  }
  function summary(subset) {
    const planned = subset.length * plannedRunsPerCase;
    let partial = 0, failed = 0, observed = 0, exactQuotes = 0, quoteCount = 0, completeWithoutQuotes = 0, repeatComparable = 0, repeatExact = 0, repeatWithinOne = 0;
    const complete = [];
    // Primary agreement uses repeat 1 only, so each script contributes equally.
    const primary = [];
    for (const c of subset) {
      const rows = perCase.get(c.id);
      observed += rows.length;
      partial += rows.filter(r => r.status === 'partial').length;
      failed += rows.filter(r => r.status === 'failed').length;
      const valid = rows.filter(r => r.status === 'complete');
      for (const run of valid) {
        const pair = {reference:c.reference,run}; complete.push(pair);
        if (run.repeat === 1) primary.push(pair);
        const quotes = run.quotes ?? [];
        if (!quotes.length) completeWithoutQuotes++;
        quoteCount += quotes.length; exactQuotes += quotes.filter(q => c.response.includes(q)).length;
      }
      if (valid.length === plannedRunsPerCase) {
        repeatComparable++;
        const ranges = Object.keys(limits).map(k => Math.max(...valid.map(r => r.marks[k])) - Math.min(...valid.map(r => r.marks[k])));
        if (ranges.every(x => x === 0)) repeatExact++;
        if (ranges.every(x => x <= 1)) repeatWithinOne++;
      }
    }
    return {scripts:subset.length,plannedRuns:planned,observedRuns:observed,completeRuns:complete.length,partialRuns:partial,failedRuns:failed,missingRuns:planned-observed,
      firstRun:{content:criterion('content',primary),language:criterion('language',primary)},
      allCompleteRuns:{content:criterion('content',complete),language:criterion('language',complete)},
      evidence:{exactQuotes,quoteCount,completeWithoutQuotes},repeatability:{comparableScripts:repeatComparable,exactScripts:repeatExact,withinOneScripts:repeatWithinOne}};
  }
  return {provenance:Object.fromEntries(['rubricVersion','modelVersion','promptVersion'].map(k=>[k,provenance[k]])), overall:summary(cases),byType:Object.fromEntries([...types].map(t=>[t,summary(cases.filter(c=>c.type===t))])),
    limitations:['Descriptive only; no model validation or independent attainment claim.','Exact quotation is not proof that a correction or interpretation is accurate.','First-run agreement excludes partial, failed and missing marks; report those counts alongside agreement.','Teacher review and an approved benchmark coverage/acceptance decision remain necessary.']};
}
