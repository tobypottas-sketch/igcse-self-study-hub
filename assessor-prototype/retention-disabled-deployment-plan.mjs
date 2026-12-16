// Offline, zero-network planner. The resulting upload request is NOT a deployment.
// This plan is deliberately tied to the reviewed immutable source, not a moving branch.
import {createHash} from 'node:crypto';
export const REVIEWED_SOURCE='9d4dd6feba78a7db891b1d70a1d9636a121c49d1';
export const REVIEWED_MODULES=Object.freeze({
  "worker.js": "a047b23a7eb0b26e1266a409006e676a8279b1bb2b372a9d088d8100e20d1319",
  "staff-assessment.js": "3022d483df1ba4b98534a0e7c5ef23898dd86648e3e678e803601d43baac8d28",
  "student-feedback.js": "811c6b09bb06673c8095f3b6fcaf8784990ba4766371cb678a3372a1fed5555e",
  "writing-receipt.js": "31b663f132e9b3c02b86bf201e8fa82c2a97d59a64171dee3ec29a468bcb77d8",
  "clear-errors.js": "59ee499ec706b3ced6cb095b740755b8c78d2636cd8b757ed8650cf7390a887a",
  "error-check.js": "e2348fa9090b610be2db12bea2e0be146944b2f63eaa57c34ca96d2787e69f1c",
  "response-profile.js": "d09d662248abc8e99a1082595c0d42c377b35069fbac0d2676c6744966e52a78",
  "text-integrity.js": "63ef9a16c018780b67c407359e5d5388836dc4edf7a2ffb447b00489240dc897"
});
const sha256=content=>createHash('sha256').update(content,'utf8').digest('hex');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const requiredBindings={AI:'ai',FEEDBACK_QUOTA_SECRET:'secret_text',HUB_ORIGIN:'plain_text',SUPABASE_URL:'plain_text',SUPABASE_PUBLISHABLE_KEY:'plain_text'};
const requirements=['activeVersionVerified','runtimeSettingsReviewed','existingBehaviourDiffReviewed','workersLogsDisabled','tracesDisabled','noActiveTail','aiGatewayContentCaptureDisabled','freeTierHeadroomVerified','previewAccessRestricted','rollbackVerified','databaseRetentionDisabled','databaseReceiptSecretAbsent','liveAssessmentsDisabled'];
function fail(message){throw new Error(message);}
function publicKey(v){
 if(typeof v!=='string')return false;
 if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(v))return true;
 try{return JSON.parse(Buffer.from(v.split('.')[1],'base64url').toString('utf8')).role==='anon'&&v.split('.').length===3;}catch{return false;}
}
export function buildRetentionDisabledPlan({accountId,workerName,expectedActiveVersion,activeDeployment,activeVersion,reviewedSource,modules,safeguards}={}){
 if(!/^[a-f0-9]{32}$/i.test(accountId??'')||workerName!=='igcse-writing-assessor')fail('Exact assessor target required');
 if(!uuid(expectedActiveVersion)||activeDeployment?.versions?.length!==1||activeDeployment.versions[0].version_id!==expectedActiveVersion||activeDeployment.versions[0].percentage!==100||activeVersion?.id!==expectedActiveVersion)fail('Fresh single active production version required');
 if(!requirements.every(k=>safeguards?.[k]===true))fail('All deployment safeguards must be independently verified before plan generation');
 if(reviewedSource!==REVIEWED_SOURCE||!Array.isArray(modules)||modules.length!==Object.keys(REVIEWED_MODULES).length||new Set(modules.map(m=>m.name)).size!==modules.length||modules.some(m=>!Object.hasOwn(REVIEWED_MODULES,m.name)||typeof m.content!=='string'||sha256(m.content)!==REVIEWED_MODULES[m.name]))fail('Exact reviewed eight-module bundle required');
 const raw=activeVersion.resources?.bindings??activeVersion.bindings;
 if(!Array.isArray(raw)||new Set(raw.map(b=>b.name)).size!==raw.length)fail('Complete unique active bindings required');
 const byName=new Map(raw.map(b=>[b.name,b]));
 if(!Object.entries(requiredBindings).every(([name,type])=>byName.get(name)?.type===type)||raw.some(b=>!Object.hasOwn(requiredBindings,b.name)&&b.name!=='WRITING_RETENTION_ENABLED'))fail('Unexpected active bindings; no secret may be added, removed, guessed or renamed');
 if(byName.has('WRITING_RETENTION_ENABLED')&&(byName.get('WRITING_RETENTION_ENABLED').type!=='plain_text'||byName.get('WRITING_RETENTION_ENABLED').text!=='false'))fail('Retention must already be absent or disabled');
 // Verify the production destination from the active metadata, not from an arbitrary new configuration.
 if(byName.get('HUB_ORIGIN').text!=='https://tobypottas-sketch.github.io'||byName.get('SUPABASE_URL').text!=='https://grjshlamooglytsajoun.supabase.co'||!publicKey(byName.get('SUPABASE_PUBLISHABLE_KEY').text))fail('Existing public Hub/Supabase binding mismatch');
 const runtime=activeVersion.resources?.script_runtime??activeVersion;
 const date=runtime.compatibility_date,flags=runtime.compatibility_flags??[];
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date??'')||!Array.isArray(flags)||flags.some(v=>typeof v!=='string'))fail('Verified runtime date and flags required');
 return {reviewedSource,rollbackVersion:expectedActiveVersion,method:'POST',url:`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/workers/${workerName}/versions?deploy=false`,
  body:{annotations:{'workers/message':'Mandate v2 disabled writing retention; no student activation','workers/tag':reviewedSource},compatibility_date:date,compatibility_flags:[...flags],main_module:'worker.js',
   modules:modules.map(m=>({name:m.name,content_type:'application/javascript+module',content_base64:Buffer.from(m.content,'utf8').toString('base64')})),
   bindings:[{name:'AI',type:'ai'},...['FEEDBACK_QUOTA_SECRET','HUB_ORIGIN','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY'].map(name=>({name,type:'inherit',version_id:expectedActiveVersion})),{name:'WRITING_RETENTION_ENABLED',type:'plain_text',text:'false'}]},
  nextSteps:['Do not upload unless the existing production version remains unchanged and upload is authorised.','Verify staged version has exact modules, unchanged runtime and inherited binding names/types; no receipt-signing secret. Confirm active production still has 100% of traffic.','Test authenticated synthetic preview only within verified existing free quota; do not send genuine writing. Confirm auth, rate limits, redaction, disabled retention and unchanged marking behaviour.','Before promotion repeat active, quota, privacy, source and rollback checks; use the existing versioned deployment mechanism. This planner never promotes.','After controlled promotion independently verify production and rollback if any safeguard fails.']};
}
