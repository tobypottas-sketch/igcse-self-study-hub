import { plannerContent } from '../vocabulary/data.js?v=adaptive-v3-2c-v1';
import { fetchAllRows, fetchAllRowsForIds, ID_CHUNK } from '../vocabulary/teacher-paging.js?v=bounded-reporting-pages-v1';
import { evaluateUnitReadiness } from '../vocabulary/pathway-readiness.js?v=meaning-recovery-v1';
import { coverageFromReadiness } from '../vocabulary/pathway-coverage.js?v=meaning-recovery-v1';

import { validateMeritCoverageSnapshot } from './merit-coverage-snapshot.js?v=adaptive-v3-2c-v1';

const coverages = new WeakMap();

async function publishedRevision(client) {
  const { data, error } = await client.from('merit_catalogue_revision').select('revision').range(0, 0);
  if (error && !['PGRST205', '42P01'].includes(error.code)) {
    throw Object.assign(new Error('Unable to verify reporting catalogue revision.'), { code:error.code });
  }
  return data?.[0]?.revision ?? null;
}

function groupRows(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = row[key];
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
}

// Overview reads two independent ID chunks at a time. Pages within a chunk
// remain sequential and use the shared completeness and exact-count checks.
export async function fetchOverviewRowsForIds(ids, makeQuery, options) {
  const unique = [...new Set(ids)];
  const rows = [];
  for (let offset = 0; offset < unique.length; offset += 2 * ID_CHUNK) {
    const batch = await Promise.all([
      fetchAllRowsForIds(unique.slice(offset,offset+ID_CHUNK),makeQuery,options),
      fetchAllRowsForIds(unique.slice(offset+ID_CHUNK,offset+2*ID_CHUNK),makeQuery,options)
    ]);
    for (const result of batch) rows.push(...result);
  }
  return rows;
}

export async function loadOverviewCoverage(client, occurrences, revision, measure = (_, work) => work(), prefetchedSnapshot = null) {
  if (!occurrences.length) return {};
  const signature = JSON.stringify([revision, occurrences.map(row => [
    row.unit_number, row.occurrence_id, row.vocabulary_id, row.position_in_unit, row.set_number, row.sense_id
  ])]);
  const cached = coverages.get(client);
  if (cached?.signature === signature) return cached.result;

  const result = (async () => {
    if (revision !== null) {
      const { data, error } = prefetchedSnapshot ?? await measure('coverage-snapshot', () => client.from('merit_catalogue_snapshot')
        .select('version, coverage').eq('revision', revision).range(0, 0));
      if (error && !['PGRST205', '42P01'].includes(error.code)) {
        throw Object.assign(new Error('Unable to load published reporting coverage.'), { code:error.code });
      }
      const snapshot = {version:data?.[0]?.version,units:data?.[0]?.coverage};
      if ((!prefetchedSnapshot || data?.[0]?.revision===revision) && validateMeritCoverageSnapshot(snapshot,occurrences)) {
        if (await publishedRevision(client) !== revision) {
          throw new Error('Vocabulary catalogue changed while reporting loaded. Refresh to retry.');
        }
        return snapshot.units;
      }
    }
    const units = groupRows(occurrences, 'unit_number');
    const [items, contexts, activities] = await measure('coverage-retrieval', () => Promise.all([
      fetchOverviewRowsForIds(occurrences.map(row => row.vocabulary_id), ids => client.from('vocabulary_items')
        .select('vocabulary_id, term, part_of_speech, core_meaning, senses, word_family, collocations', { count:'exact' })
        .in('vocabulary_id', ids).eq('status', 'live').order('vocabulary_id'), { label:'reporting items' }),
      fetchOverviewRowsForIds(occurrences.map(row => row.occurrence_id), ids => client.from('vocabulary_contexts')
        .select('context_id, vocabulary_id, occurrence_id, sense_id, context_type, prompt_text, target_rewrite, accepted_answers, misconception_category', { count:'exact' })
        .in('occurrence_id', ids).eq('status', 'live').order('context_id'), { label:'reporting contexts' }),
      fetchAllRows(() => client.from('vocabulary_unit_activities')
        .select('activity_content_id, unit_number, content_type, activity_data, status', { count:'exact' })
        .in('unit_number', [...units.keys()]).eq('status', 'live').order('activity_content_id'), { label:'reporting activities' })
    ]));
    if (revision !== null && await publishedRevision(client) !== revision) {
      throw new Error('Vocabulary catalogue changed while reporting loaded. Refresh to retry.');
    }
    return measure('coverage-calculation', () => {
      const itemsById = new Map(items.map(item => [item.vocabulary_id,item]));
      const contextsByOccurrence = groupRows(contexts,'occurrence_id');
      const activitiesByUnit = groupRows(activities,'unit_number');
      return Object.fromEntries([...units].map(([unit,rows]) => {
        const unitRows = [...rows].sort((a,b) => a.position_in_unit-b.position_in_unit ||
          String(a.occurrence_id).localeCompare(String(b.occurrence_id)));
        const content = plannerContent({
          occurrences:unitRows,
          items:[...new Set(unitRows.map(row => row.vocabulary_id))].map(id => itemsById.get(id)).filter(Boolean),
          contexts:unitRows.flatMap(row => contextsByOccurrence.get(row.occurrence_id) ?? []),
          activities:activitiesByUnit.get(unit) ?? []
        });
        return [unit,coverageFromReadiness(evaluateUnitReadiness({content}).pathways)];
      }));
    });
  })();

  coverages.set(client,{ signature,result });
  try {
    return await result;
  } catch (error) {
    if (coverages.get(client)?.result === result) coverages.delete(client);
    throw error;
  } finally {
    if (revision === null && coverages.get(client)?.result === result) coverages.delete(client);
  }
}

export { publishedRevision as loadOverviewCatalogueRevision };
