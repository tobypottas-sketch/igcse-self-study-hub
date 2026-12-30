import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {aggregateCohortAudit,renderCohortAudit} from '../src/vocabulary/cohort-xp-audit-screen.js';

const component=x=>({missions:x,personalBests:0,weeklyGoals:0,achievements:0,stageClears:0,pathwayMasteries:0,unitMasteries:0});
const summary={withMissions:6,zeroXp:2,timeZoneSensitive:1,missingWallets:8,walletDiscrepancies:0,earnedXpSum:1570,withoutMissionsWithXp:1,masteryWithoutMissions:2,components:component(1570)};
const first={ok:true,auditOnly:true,readyForWalletFunding:false,page:0,examined:8,totalStudents:10,more:true,summary};
const second={ok:true,auditOnly:true,readyForWalletFunding:false,page:1,examined:2,totalStudents:10,more:false,
 summary:{withMissions:1,zeroXp:0,timeZoneSensitive:0,missingWallets:2,walletDiscrepancies:0,earnedXpSum:270,withoutMissionsWithXp:1,masteryWithoutMissions:1,components:component(270)}};
test('read-only scan aggregates complete student cohort',()=>{
 assert.deepEqual(aggregateCohortAudit([first,second]),{
 ledger:{students:0,openingEarned:0,ledgerEarned:0,pending:0,spent:0,available:0,ambiguousStudents:0},
 examined:10,totalStudents:10,withMissions:7,zeroXp:2,timeZoneSensitive:1,missingWallets:10,walletDiscrepancies:0,earnedXpSum:1840,withoutMissionsWithXp:2,masteryWithoutMissions:3,components:component(1840),pages:2
 });
});
test('refuses incomplete batches, invalid summary totals or funding-enabled responses',()=>{
 assert.throws(()=>aggregateCohortAudit([first]),/full student cohort/);
 assert.throws(()=>aggregateCohortAudit([{...first,readyForWalletFunding:true},second]),/unsafe/);
 assert.throws(()=>aggregateCohortAudit([{...first,summary:{...summary,zeroXp:-1}},second]),/invalid/);
});
test('admin screen renders a safe read-only audit, not a credit button',()=>{
 const root={innerHTML:''};
 renderCohortAudit(root,{pages:[first,second],complete:true});
 assert.match(root.innerHTML,/Student XP reconciliation/);
 assert.match(root.innerHTML,/10 of 10 students checked/);
 assert.match(root.innerHTML,/Wallets not initialised/);
 assert.match(root.innerHTML,/Where student XP comes from/);
 assert.match(root.innerHTML,/Earned XP without missions/);
 assert.match(root.innerHTML,/Run audit again/);
 assert.doesNotMatch(root.innerHTML,/data-action="fund-wallets"|data-action="credit-xp"/);
});
test('error states do not invent cohort totals',()=>{
 const root={innerHTML:''};renderCohortAudit(root,{pages:[first],error:'<script>x</script>'});
 assert.match(root.innerHTML,/&lt;script&gt;x&lt;\/script&gt;/);
 assert.doesNotMatch(root.innerHTML,/<script>/);
 assert.doesNotMatch(root.innerHTML,/Total lifetime XP/);
});
test('teacher navigation and router restrict admin audit path',()=>{
 const repoRoot=new URL('../',import.meta.url);
 const router=fs.readFileSync(new URL('src/vocabulary/router.js',repoRoot),'utf8');
 const teacher=fs.readFileSync(new URL('src/vocabulary/teacher-app.js',repoRoot),'utf8');
 assert.match(router,/cohortAuditRequested && profile.role === 'admin'/);
 assert.match(router,/cohortAuditRequested && profile.role !== 'admin'/);
 assert.match(teacher,/teacherState\.profile\?\.role==='admin'/);
 assert.match(teacher,/xp-cohort-audit=1/);
});

test('component breakdown fails closed on missing or mismatched XP components',()=>{
 assert.throws(()=>aggregateCohortAudit([{...first,summary:{...summary,components:component(1560)}},second]),/reconcile/);
 assert.throws(()=>aggregateCohortAudit([{...first,summary:{...summary,components:null}},second]),/invalid XP component/);
});

test('mixed cohort audit shows opening balances, ledger awards, and unsettled historical ambiguity',()=>{
 const ledger={students:1,openingEarned:225,ledgerEarned:20,pending:20,spent:35,available:190,ambiguousStudents:1};
 const mixed={...second,summary:{...second.summary,ledger,components:component(45)}};
 const totals=aggregateCohortAudit([first,mixed]);
 assert.equal(totals.earnedXpSum,1840);
 assert.equal(totals.ledger.pending,20);
 const root={innerHTML:''};
 renderCohortAudit(root,{pages:[first,mixed],complete:true});
 for(const label of ['Legacy opening balances','Verified ledger awards','Spent XP','Available XP',
  'Students with potentially withheld historical milestones'])assert.ok(root.innerHTML.includes(label));
 assert.throws(()=>aggregateCohortAudit([first,{...mixed,summary:{...mixed.summary,ledger:{...ledger,available:191}}}]),/did not reconcile/);
});

test('audit copy distinguishes live shop from read-only reconciliation',()=>{
 const root={innerHTML:''};renderCohortAudit(root,{pages:[first,second],complete:true});
 assert.match(root.innerHTML,/shop is operational for eligible accounts/);
 assert.match(root.innerHTML,/Existing shop purchases are unaffected by this scan/);
 assert.doesNotMatch(root.innerHTML,/purchases remain disabled/i);
});
