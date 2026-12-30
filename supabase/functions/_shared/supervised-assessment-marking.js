// Pure server-side marking candidate. Not wired to any live endpoint.
const types = new Set(['spelling','meaning','context']);
const normalize = value => value.normalize('NFC').trim().toLowerCase();
export function validateAssessment(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw new Error('INVALID_ITEMS');
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
        !types.has(item.type) || typeof item.prompt !== 'string' || !item.prompt.trim() ||
        !Array.isArray(item.accepted) || !item.accepted.length ||
        item.accepted.some(a => typeof a !== 'string' || !normalize(a) || a.length > 500))
      throw new Error('INVALID_ITEM');
    ids.add(item.id);
  }
}
export function publicAssessment(items) {
  validateAssessment(items);
  return items.map(({id,type,prompt},index) => ({id,type,prompt:type === 'spelling' ? `Word ${index+1}` : prompt}));
}
// Caller must authenticate, load immutable server-owned items, enforce deadline,
// and atomically settle the first submission. Never accept items from a student.
export function markAssessment(items, responses) {
  validateAssessment(items);
  if (!Array.isArray(responses) || responses.length > items.length) throw new Error('INVALID_RESPONSES');
  const valid = new Set(items.map(i => i.id));
  const answers = new Map();
  for (const r of responses) {
    if (!r || !valid.has(r.id) || answers.has(r.id) ||
        typeof r.answer !== 'string' || r.answer.length > 500) throw new Error('INVALID_RESPONSE');
    answers.set(r.id, normalize(r.answer));
  }
  const results = items.map(item => {
    const answer = answers.get(item.id) ?? '';
    return {id:item.id,type:item.type,answered:!!answer,
      correct:!!answer && item.accepted.some(a => normalize(a) === answer)};
  });
  return {score:results.filter(r=>r.correct).length,total:items.length,results};
}

