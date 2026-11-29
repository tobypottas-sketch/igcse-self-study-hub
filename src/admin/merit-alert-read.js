// Read-only transport for the homepage and quick review. Awarding remains on the legacy path.
export function isMeritAccessError(error) {
  return [401,403].includes(error?.status) || ['42501','PGRST301','PGRST303'].includes(error?.code)
    || error?.message==='Unable to verify assigned classes.';
}
export async function loadMeritAlert(client,scope='mine') {
  if(!['mine','all'].includes(scope)) throw new Error('Invalid merit scope.');
  const {data,error}=await client.functions.invoke('merit-review',{body:{action:'list',scope}});
  if(error) {
    const response=error.context;
    const detail=await response?.json?.().catch(()=>null);
    throw Object.assign(new Error(detail?.error??'Pending merits are unavailable.'),{status:response?.status??error.status});
  }
  if(!data || !Array.isArray(data.students) || !Number.isInteger(data.assignedClassCount) || data.assignedClassCount<0
    || !Number.isInteger(data.pendingMerits) || data.pendingMerits<0
    || data.students.some(s=>!s || typeof s.studentId!=='string' || typeof s.displayName!=='string' || typeof s.className!=='string'
      || !Array.isArray(s.pendingMeritNumbers) || s.pendingMeritNumbers.some(n=>!Number.isInteger(n)||n<1||n>1000)
      || s.pendingMerits!==s.pendingMeritNumbers.length || s.pendingMerits<1)
    || data.students.reduce((sum,s)=>sum+s.pendingMerits,0)!==data.pendingMerits) {
    throw new Error('Invalid merit snapshot.');
  }
  return data;
}
