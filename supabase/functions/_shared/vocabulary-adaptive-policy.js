// Pure prototype. Not called by production. Inputs must be reconstructed from trusted server records.
export function evaluateAdaptiveChallenge({unit, pathway, stage, members, attempts, priorRecallVerified=false}={}){
 if(unit!==4 || !['meaning','context'].includes(pathway) || !['recall','mastery'].includes(stage)) return 'standard';
 if(stage==='mastery' && priorRecallVerified!==true) return 'standard';
 if(!Array.isArray(members)||members.length!==10||new Set(members).size!==10||members.some(x=>typeof x!=='string'||!x)) return 'invalid';
 if(!Array.isArray(attempts)||attempts.length!==10) return 'supported';
 const seen=new Set();
 for(const a of attempts){
  if(!a||!members.includes(a.targetId)||seen.has(a.targetId)||a.stage!==stage||a.correct!==true||a.firstResponse!==true||a.unassisted!==true||a.typed!==true) return 'supported';
  seen.add(a.targetId);
 }
 return stage==='recall'?'challenge-mastery':'verified-completion';
}
