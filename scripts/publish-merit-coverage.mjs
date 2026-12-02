import {pathToFileURL} from 'node:url';
import {buildMeritCoverageSnapshot,validateMeritCoverageSnapshot} from '../src/reporting/merit-coverage-snapshot.js';

export async function publishMeritCoverage(rpc){
  for(let attempt=0;attempt<3;attempt++){
    const source=await rpc('export_merit_catalogue',{});
    if(typeof source?.revision!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(source.revision))throw Error('Missing catalogue revision');
    if(!source.catalogue||!['occurrences','items','contexts','activities'].every(k=>Array.isArray(source.catalogue[k])))throw Error('Incomplete catalogue');
    const snapshot=buildMeritCoverageSnapshot(source.catalogue);
    if(!validateMeritCoverageSnapshot(snapshot,source.catalogue.occurrences))throw Error('Invalid coverage');
    const accepted=await rpc('publish_merit_catalogue',{p_revision:source.revision,p_version:snapshot.version,p_coverage:snapshot.units});
    if(accepted===true)return {revision:source.revision,units:Object.keys(snapshot.units).length};
    if(accepted!==false)throw Error('Unexpected publisher response');
  }
  throw Error('Catalogue changed during every publish attempt');
}
export function serviceRpc(env=process.env){
  const url=new URL(env.SUPABASE_URL??'');
  if(url.protocol!=='https:')throw Error('HTTPS required');
  const key=env.SUPABASE_SERVICE_ROLE_KEY;
  if(!key)throw Error('Server-only service role credentials required');
  return async(name,args)=>{
    const res=await fetch(new URL('/rest/v1/rpc/'+name,url),{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(args)});
    if(!res.ok)throw Error(name+' failed: HTTP '+res.status);
    return res.json();
  };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(await publishMeritCoverage(serviceRpc()));
