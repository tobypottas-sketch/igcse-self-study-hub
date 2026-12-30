import { schoolDay, timestampOf, SCHOOL_TIME_ZONE } from './periods.js';

export async function loadLifetimePractice(client, students, assignedOnly) {
  if (!students.length || typeof client.rpc !== 'function') return new Map();
  try {
    const {data,error}=await client.rpc('teacher_progress_last_practice',{p_assigned_only:assignedOnly});
    if(error||!Array.isArray(data)) return new Map();
    const ids=new Set(students.map(s=>s.id));
    return new Map(data.filter(r=>ids.has(r.student_id)&&(r.last_practice===null||Number.isFinite(timestampOf(r.last_practice)))).map(r=>[r.student_id,r.last_practice]));
  } catch { return new Map(); }
}

export function lifetimePracticeStatus(student, asOf) {
  const at=timestampOf(student.lifetimeLastPractice);
  const now=timestampOf(asOf);
  if (!Number.isFinite(at)) {
    if(student.lifetimeLastPractice===null && !(student.awardedMerits>0) && !(student.pendingMerits>0))
      return {label:'No lifetime practice recorded',date:'',tone:'neutral',rank:1,at:0};
    return {label:'Last activity unavailable',date:'',tone:'neutral',rank:2,at:0};
  }
  if (!Number.isFinite(now)||at>now) return {label:'Last activity unavailable',date:'',tone:'neutral',rank:2,at:0};
  const days=(Date.parse(schoolDay(now))-Date.parse(schoolDay(at)))/86400000;
  return {label:days===0?'Today':days===1?'Yesterday':days+' days ago',
    date:new Date(at).toLocaleDateString('en-GB',{timeZone:SCHOOL_TIME_ZONE,day:'numeric',month:'short',year:'numeric'}),
    tone:days<=3?'recent':days<=7?'warning':'stale',rank:0,at};
}

export function compareLifetimePractice(a,b,asOf,sort) {
  const x=lifetimePracticeStatus(a,asOf), y=lifetimePracticeStatus(b,asOf);
  if(sort==='never') return (x.rank===1?0:1)-(y.rank===1?0:1)||x.rank-y.rank||y.at-x.at;
  return x.rank-y.rank||(sort==='inactive'?x.at-y.at:y.at-x.at);
}
