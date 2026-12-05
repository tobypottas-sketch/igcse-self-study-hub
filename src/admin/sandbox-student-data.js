// Local-only fixtures: deliberately no Supabase client or network fallback.
export function createSandboxStudentData(){
 let assignments,notifications;
 const time=hours=>new Date(Date.now()+hours*3600000).toISOString();
 function reset(){
  assignments=[{id:'sample-upcoming',title:'Unit 4 — Transport practice',unit_number:4,pathway_id:'meaning',mission_target:3,due_at:time(18),instructions:'Complete three Meaning missions.',students:[{mission_count:1,status:'in_progress'}]},{id:'sample-overdue',title:'Unit 3 — Food review',unit_number:3,pathway_id:'meaning',mission_target:2,due_at:time(-24),students:[{mission_count:0,status:'overdue'}]},{id:'sample-completed',title:'Unit 2 — Digital life',unit_number:2,pathway_id:'meaning',mission_target:2,due_at:time(-48),students:[{mission_count:2,status:'completed',completed_at:time(-72)}]}];
  notifications=[{key:'assigned',kind:'assigned',title:assignments[0].title,assignment_id:assignments[0].id,created_at:time(-1),due_at:assignments[0].due_at},{key:'due',kind:'due',title:assignments[0].title,assignment_id:assignments[0].id,created_at:time(-.5),due_at:assignments[0].due_at},{key:'overdue',kind:'overdue',title:assignments[1].title,assignment_id:assignments[1].id,created_at:time(-24),due_at:assignments[1].due_at},{key:'completed',kind:'completed',title:assignments[2].title,assignment_id:assignments[2].id,created_at:time(-72),read_at:time(-70)}];
 }
 reset();
 const client=Object.freeze({async rpc(name,args={}){
  if(name==='homework_catalogue')return {data:[{unit_number:2,title:'Digital life'},{unit_number:3,title:'Food'},{unit_number:4,title:'Transport'}]};
  if(name==='homework_read')return {data:structuredClone(assignments)};
  if(name==='student_notifications_read')return {data:structuredClone(notifications)};
  if(name==='student_notifications_ack'){for(const n of notifications)if(args.p_keys?.includes(n.key))n.read_at=time(0);return {data:null};}
  return {error:{message:'Unsupported sandbox operation'}};
 }});
 function complete(){const a=assignments.find(a=>a.students[0].mission_count<a.mission_target);if(!a)return;const s=a.students[0];s.mission_count++;if(s.mission_count===a.mission_target){s.completed_at=time(0);s.status=Date.parse(a.due_at)<Date.now()?'completed_late':'completed';notifications=notifications.filter(n=>n.assignment_id!==a.id);notifications.unshift({key:'completed-'+a.id,kind:'completed',title:a.title,assignment_id:a.id,created_at:time(0)});}else if(s.status!=='overdue')s.status='in_progress';}
 function merit(){notifications.unshift({key:'merit-'+crypto.randomUUID(),kind:'merit',title:'Sample school merit — not awarded',created_at:time(0)});}
 return {client,reset,complete,merit};
}
