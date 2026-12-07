import { createSandboxStudentData } from '../admin/sandbox-student-data.js';

export function createDemoHomework(store) {
  const fixtures = createSandboxStudentData();
  const completed = (state, unit) => Object.keys(state.missions).filter(key => key.startsWith(unit + ':meaning:')).length;
  const client = {
    async rpc(operation, args = {}) {
      const state = store.read();
      if (operation === 'homework_catalogue') return fixtures.client.rpc(operation);
      if (operation === 'homework_read') {
        const { data } = await fixtures.client.rpc(operation);
        for (const assignment of data) {
          const student = assignment.students[0];
          student.mission_count = Math.min(assignment.mission_target, student.mission_count + completed(state, assignment.unit_number));
          if (student.mission_count === assignment.mission_target && student.status !== 'completed') {
            student.status = 'completed';
            student.completed_at = new Date().toISOString();
          }
        }
        return { data };
      }
      if (operation === 'student_notifications_ack') {
        store.update(next => { next.read = [...new Set([...next.read, ...(Array.isArray(args.p_keys) ? args.p_keys : [])])]; });
        return { data: null };
      }
      if (operation === 'student_notifications_read') {
        const { data } = await fixtures.client.rpc(operation);
        const { data: assignments } = await client.rpc('homework_read');
        const now = new Date().toISOString();
        for (const assignment of assignments.filter(row => row.students[0].status === 'completed' && row.id !== 'sample-completed')) {
          data.unshift({ key: 'done-' + assignment.id, kind: 'completed', title: assignment.title, assignment_id: assignment.id, created_at: now });
        }
        data.push({ key: 'sample-merit', kind: 'merit', title: 'Sample merit notification', created_at: now });
        return { data: data.map(item => state.read.includes(item.key) ? { ...item, read_at: now } : item) };
      }
      return { error: { message: 'Unsupported demo operation' } };
    }
  };
  return Object.freeze(client);
}
