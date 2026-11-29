import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMeritAlert, isMeritAccessError } from '../src/admin/merit-alert-read.js';
import { renderAdmin } from '../src/views/admin.js';
import { readFileSync } from 'node:fs';

const snapshot={assignedClassCount:1,pendingMerits:2,students:[{studentId:'synthetic',displayName:'<Synthetic>',className:'Class A',pendingMerits:2,pendingMeritNumbers:[1,2]}]};
test('personal and oversight reads use one narrow list call each',async()=>{
  const calls=[];
  const client={functions:{invoke:async(name,options)=>{calls.push([name,options.body]);return {data:snapshot};}}};
  assert.deepEqual(await loadMeritAlert(client),snapshot);
  assert.deepEqual(await loadMeritAlert(client,'all'),snapshot);
  assert.deepEqual(calls,[['merit-review',{action:'list',scope:'mine'}],['merit-review',{action:'list',scope:'all'}]]);
  await assert.rejects(loadMeritAlert(client,'invalid'),/Invalid merit scope/);
  assert.equal(calls.length,2);
});
test('authorization failures are distinguishable from temporary endpoint failures',async()=>{
  for(const status of [401,403,503]){
    const client={functions:{invoke:async()=>({error:{context:Response.json({error:'Rejected'},{status})}})}};
    await assert.rejects(loadMeritAlert(client),e=>e.status===status&&isMeritAccessError(e)===(status!==503));
  }
});
test('missing or inconsistent responses do not masquerade as zero merits',async()=>{
  for(const data of [null,{}, {...snapshot,pendingMerits:0}, {...snapshot,students:[{...snapshot.students[0],pendingMeritNumbers:[0,1]}]}]){
    await assert.rejects(loadMeritAlert({functions:{invoke:async()=>({data})}}),/Invalid merit snapshot/);
  }
  const empty={students:[],pendingMerits:0,assignedClassCount:0};
  assert.deepEqual(await loadMeritAlert({functions:{invoke:async()=>({data:empty})}}),empty);
});
test('quick review is read-only and uses a fresh legacy record for award controls',()=>{
  const root={innerHTML:''},profile={role:'teacher',display_name:'Synthetic'};
  renderAdmin(root,{section:'activity',profile,meritReview:true,reviewSnapshot:snapshot,activityScope:'mine'});
  assert.match(root.innerHTML,/2 pending merits/);
  assert.match(root.innerHTML,/&lt;Synthetic&gt;/);
  assert.match(root.innerHTML,/data-action="activity-review-student"/);
  assert.doesNotMatch(root.innerHTML,/data-action="activity-award-merit"|data-action="activity-scope-all"/);
  renderAdmin(root,{section:'activity',profile:{...profile,role:'admin'},meritReview:true,reviewLoading:true,activityScope:'all'});
  assert.match(root.innerHTML,/data-action="activity-scope-all" aria-pressed="true"/);
  assert.match(root.innerHTML,/Checking pending merits/);
  assert.doesNotMatch(root.innerHTML,/No new merits waiting/);
});
test('phase A app uses only the list transport and preserves legacy confirmation',()=>{
  const source=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
  assert.match(source,/const request = readMerits\('mine'\)/);
  assert.match(source,/await markMeritAwarded\(client,studentId,meritNumber\)/);
  assert.doesNotMatch(source,/awardReviewedMerit|confirm_reviewed_merit/);
  assert.match(source,/if \(currentState.meritReview \|\| !studentId/);
  assert.match(source,/await renderActivitySection\(\{selectedStudentId:studentId,notice:'',reviewReturn:true\},true\)/);
});
