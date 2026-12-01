// Reference calculation for server-verified evidence only. The read RPC enforces access and calculates live progress.
export function homeworkProgress(assignment, studentId, missions, asOf = Date.now()) {
  const start = Date.parse(assignment.assigned_at);
  const due = Date.parse(assignment.due_at);
  const target = assignment.mission_target;
  if (!Number.isFinite(start) || !Number.isFinite(due) || due <= start ||
      !Number.isInteger(target) || target < 1 || !Number.isFinite(asOf)) {
    throw new Error('Invalid homework assignment');
  }
  if (missions == null) return { completed: null, target, completedAt: null, status: 'unavailable' };
  const matching = new Map();
  for (const mission of missions) {
    const time = Date.parse(mission.completed_at);
    if (mission.student_id !== studentId || mission.unit_number !== assignment.unit_number ||
        mission.mission_kind !== 'pathway' || mission.pathway_id !== assignment.pathway_id ||
        !mission.mission_id || !Number.isFinite(time) || time < start || time > asOf) continue;
    const previous = matching.get(mission.mission_id);
    if (previous === undefined || time < previous) matching.set(mission.mission_id, time);
  }
  const times = [...matching.values()].sort((a,b) => a-b);
  const completedAt = times[target-1] ?? null;
  return {
    completed: Math.min(target, times.length),
    target,
    completedAt: completedAt === null ? null : new Date(completedAt).toISOString(),
    status: completedAt !== null ? (completedAt <= due ? 'completed' : 'completed_late')
      : asOf > due ? 'overdue' : times.length ? 'in_progress' : 'not_started'
  };
}
