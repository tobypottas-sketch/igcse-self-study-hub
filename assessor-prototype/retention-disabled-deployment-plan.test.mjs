import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildRetentionDisabledPlan,REVIEWED_SOURCE,REVIEWED_MODULES} from './retention-disabled-deployment-plan.mjs';
const active='11111111-1111-4111-8111-111111111111';
const flags=['activeVersionVerified','runtimeSettingsReviewed','existingBehaviourDiffReviewed','workersLogsDisabled','tracesDisabled','noActiveTail','aiGatewayContentCaptureDisabled','freeTierHeadroomVerified','previewAccessRestricted','rollbackVerified','databaseRetentionDisabled','databaseReceiptSecretAbsent','liveAssessmentsDisabled'];
const input=()=>({accountId:'a'.repeat(32),workerName:'igcse-writing-assessor',expectedActiveVersion:active,activeDeployment:{versions:[{version_id:active,percentage:100}]},activeVersion:{id:active,resources:{script_runtime:{compatibility_date:'2026-11-05',compatibility_flags:['nodejs_compat']},bindings:[{name:'AI',type:'ai'},{name:'FEEDBACK_QUOTA_SECRET',type:'secret_text'},{name:'HUB_ORIGIN',type:'plain_text',text:'https://tobypottas-sketch.github.io'},{name:'SUPABASE_URL',type:'plain_text',text:'https://grjshlamooglytsajoun.supabase.co'},{name:'SUPABASE_PUBLISHABLE_KEY',type:'plain_text',text:'sb_publishable_synthetic_test'}]}},reviewedSource:REVIEWED_SOURCE,modules:Object.keys(REVIEWED_MODULES).map(name=>({name,content:readFileSync(new URL(name,import.meta.url),'utf8')})),safeguards:Object.fromEntries(flags.map(k=>[k,true]))});
test('exact reviewed modules stage disabled retention and inherit the live quota binding without revealing its value',()=>{
 const p=buildRetentionDisabledPlan(input());
 assert.match(p.url,/versions\?deploy=false$/);
 assert.equal(p.body.modules.length,8);
 assert.deepEqual(p.body.compatibility_flags,['nodejs_compat']);
 assert.deepEqual(p.body.bindings.find(b=>b.name==='FEEDBACK_QUOTA_SECRET'),{name:'FEEDBACK_QUOTA_SECRET',type:'inherit',version_id:active});
 assert.deepEqual(p.body.bindings.find(b=>b.name==='WRITING_RETENTION_ENABLED'),{name:'WRITING_RETENTION_ENABLED',type:'plain_text',text:'false'});
 assert.ok(!p.body.bindings.some(b=>b.name==='WRITING_RECEIPT_SECRET'));
 assert.ok(!JSON.stringify(p.body.bindings).includes('synthetic_test'));
 assert.equal(p.rollbackVersion,active);
});
for(const [label,mutate] of [
 ['missing module',v=>v.modules.pop()],['duplicate module',v=>v.modules[1]=v.modules[0]],['edited module',v=>v.modules[0].content+=' '],
 ['wrong source',v=>v.reviewedSource='main'],['wrong active',v=>v.activeDeployment.versions[0].version_id='latest'],['split traffic',v=>v.activeDeployment.versions[0].percentage=50],
 ['missing quota secret',v=>v.activeVersion.resources.bindings.splice(1,1)],['unexpected legacy key',v=>v.activeVersion.resources.bindings.push({name:'ASSESSMENT_TEST_KEY',type:'secret_text'})],
 ['receipt key exists',v=>v.activeVersion.resources.bindings.push({name:'WRITING_RECEIPT_SECRET',type:'secret_text'})],
 ['retention already enabled',v=>v.activeVersion.resources.bindings.push({name:'WRITING_RETENTION_ENABLED',type:'plain_text',text:'true'})],
 ['wrong origin',v=>v.activeVersion.resources.bindings[2].text='https://other.example'],['secret key',v=>v.activeVersion.resources.bindings[4].text='sb_secret_do_not_send'],
 ['unknown free quota',v=>v.safeguards.freeTierHeadroomVerified=false],['unknown preview access',v=>delete v.safeguards.previewAccessRestricted],['unknown AI logging',v=>delete v.safeguards.aiGatewayContentCaptureDisabled],['changed behaviour not reviewed',v=>delete v.safeguards.existingBehaviourDiffReviewed]
])test('fails closed: '+label,()=>{const v=input();mutate(v);assert.throws(()=>buildRetentionDisabledPlan(v));});
