// All teacher merit awards require fresh authoritative server evidence.
// Never fall back to browser upserts: the old direct INSERT route is unsafe.
export async function saveVocabularyMerits(client, actorId, studentId, meritNumbers) {
  const numbers=[...new Set(meritNumbers)].sort((a,b)=>a-b);
  if(!numbers.length)return;
  if(!actorId || !studentId || !numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=1000))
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
