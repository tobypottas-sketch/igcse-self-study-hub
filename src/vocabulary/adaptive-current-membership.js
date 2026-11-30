// Verified accelerated evidence can only cover the exact *current* published
// Set. Historical completion rows remain stored; stale rows are excluded only
// from current mastery, reporting and reward calculations.
const key = (unit,pathway,set) => JSON.stringify([Number(unit),String(pathway),Number(set)]);

export function filterCurrentVerifiedAdaptiveEvidence(evidence = [], publishedMembers = []) {
  const sets = new Map();
  for (const row of publishedMembers) {
    const unit=Number(row.unit_number), pathway=String(row.pathway_id ?? ''),
      set=Number(row.set_number), id=row.occurrence_id;
    if (!Number.isInteger(unit)||!Number.isInteger(set)||set<1||
        !pathway||typeof id!=='string'||!id) continue;
    const k=key(unit,pathway,set);
    if (!sets.has(k))sets.set(k,[]);
    sets.get(k).push(id);
  }
  return evidence.filter(row => {
    if (row?.classification!=='verified_accelerated'||Number(row?.unit_number)!==4||
        !['meaning','context'].includes(row?.pathway_id)||
        Number(row?.route_version)!==1||
        !Number.isInteger(Number(row?.set_number))||Number(row?.set_number)<1||
        !Array.isArray(row?.membership_snapshot)||
        row.membership_snapshot.length!==10||
        new Set(row.membership_snapshot).size!==10) return false;
    const current=sets.get(key(row.unit_number,row.pathway_id,row.set_number));
    return current?.length===10 && new Set(current).size===10
      && row.membership_snapshot.every(id => typeof id==='string'&&current.includes(id));
  });
}
