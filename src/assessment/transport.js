// Release gate: both client flag and server-side pilot class approval needed.
// The hosted Edge Function has not been deployed.
export const ASSESSMENT_CENTRE_ENABLED=false;
export function assessmentTransport(client){
 return async body=>{
  const {data,error}=await client.functions.invoke('supervised-assessment-action',{body});
  if(error||data==null||data.error)throw Error('Assessment unavailable');
  return data;
 };
}
