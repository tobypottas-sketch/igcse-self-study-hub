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

// Keep assessment styling out of the shared startup cascade. On demand,
 // insert before the accessibility layer when one is present.
export function loadAssessmentStyles(doc){
 if(doc.querySelector('link[data-assessment-style]'))return;
 const link=doc.createElement('link');
 link.rel='stylesheet';link.href=new URL('./assessment.css?v=assessment-signature-v2',import.meta.url).href;
 link.setAttribute('data-assessment-style','');
 const a11y=doc.querySelector('link[href*="vocabulary-a11y.css"]');
 if(a11y)a11y.before(link);else doc.head.append(link);
}
