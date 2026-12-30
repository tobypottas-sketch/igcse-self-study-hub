// All teacher merit awards require fresh authoritative server evidence.
// Never fall back to browser upserts: the old direct INSERT route is unsafe.
export async function saveVocabularyMerits(client, actorId, studentId, meritNumbers) {
  const numbers=[...new Set(meritNumbers)].sort((a,b)=>a-b);
  if(!numbers.length)return;
  if(!actorId || !studentId || !numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=2147483647))
    throw new Error('Invalid merit request');
  // A backlog can exceed ten merits. Keep each server request bounded and
  // preserve the possibility of retrying an already-confirmed earlier batch.
  for (let start=0;start<numbers.length;start+=10) {
    const batch=numbers.slice(start,start+10);
    const {data,error}=await client.functions.invoke('vocabulary-merit-atomic',{
      body:{studentId,meritNumbers:batch}
    });
    if(error)throw new Error('Secure merit confirmation unavailable; refresh the review');
    if(data?.ok!==true || !Array.isArray(data.recorded) ||
       batch.some(n=>!data.recorded.includes(n)))
      throw new Error(data?.error??'Merit eligibility changed; refresh the review');
  }
}

export async function saveVocabularyMeritSelection(client, expectedActorId, entries) {
  if (!expectedActorId || !entries.every(({studentId,number})=>studentId && Number.isInteger(number) && number>=1 && number<=2147483647)) {
    throw new Error('Invalid merit selection');
  }
  const unique = [...new Map(entries.map(entry => [JSON.stringify([entry.studentId,entry.number]),entry])).values()];
  if (!unique.length) return;
  // The secure endpoint accepts at most 256 learners and 1,024 merits per request.
  const chunks = [];
  let chunk = [], learners = new Set();
  for (const entry of unique) {
    if (chunk.length === 1024 || (!learners.has(entry.studentId) && learners.size === 256)) {
      chunks.push(chunk); chunk = []; learners = new Set();
    }
    chunk.push(entry); learners.add(entry.studentId);
  }
  chunks.push(chunk);
  for (const part of chunks) {
    const {data,error} = await client.functions.invoke('vocabulary-merit-atomic',{
      body:{expectedActorId,entries:part}
    });
    if (error || data?.ok !== true || data.recordedCount !== part.length) {
      throw new Error('Merits could not be confirmed. Refresh and retry.');
    }
  }
}
