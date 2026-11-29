// All teacher merit awards require fresh authoritative server evidence.
// Never fall back to browser upserts: the old direct INSERT route is unsafe.
export async function saveVocabularyMerits(client, actorId, studentId, meritNumbers) {
  const numbers=[...new Set(meritNumbers)].sort((a,b)=>a-b);
  if(!numbers.length)return;
  if(!actorId || !studentId || !numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=1000))
    throw new Error('Invalid merit request');
  const {data,error}=await client.functions.invoke('vocabulary-merit-atomic',{
    body:{studentId,meritNumbers:numbers}
  });
  if(error)throw new Error('Secure merit confirmation unavailable; no local award was recorded');
  if(data?.ok!==true ||
     !Array.isArray(data.recorded) ||
     numbers.some(n=>!data.recorded.includes(n)))
    throw new Error(data?.error??'Merit eligibility changed; refresh the review');
}
