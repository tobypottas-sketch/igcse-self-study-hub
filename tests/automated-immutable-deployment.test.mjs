import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { buildRelease } from '../scripts/build-immutable-release.mjs';
import {
  REQUIRED_POST_MERGE_WORKFLOWS,
  classifyReleaseChanges,
  resolveLiveProductionSha,
  evaluateCiRuns,
  evaluateReleaseEligibility,
  planRollback
} from '../scripts/release-automation.mjs';
import { classifyChanges, verifyRouteJobs } from '../scripts/ci-release-policy.mjs';
import { verifyProductionOnce, verifyProductionWithRetries } from '../scripts/verify-production-release.mjs';

const SHA_1 = '1111111111111111111111111111111111111111';
const SHA_2 = '2222222222222222222222222222222222222222';
const SHA_3 = '3333333333333333333333333333333333333333';

function passingRuns(sha) {
  return REQUIRED_POST_MERGE_WORKFLOWS.map((name, i) => ({
    id: 100 + i,
    run_number: 1,
    name,
    head_sha: sha,
    event: 'push',
    status: 'completed',
    conclusion: 'success'
  }));
}

function seedFixtureSite(root, revision = 1) {
  const put = (rel, value) => {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, value);
  };
  const awareness = readFileSync(new URL('../scripts/release-awareness.js', import.meta.url), 'utf8');
  put('scripts/release-awareness.js', awareness);
  put('index.html', `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><script type="module" src="src/app.js"></script></body></html>`);
  put('vocabulary.html', `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><script type="module" src="src/vocabulary/app.js"></script></body></html>`);
  put('microsoft-sign-in.html', `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1>Microsoft Sign In</h1><script type="module" src="src/app.js"></script></body></html>`);
  put('demo.html', `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><script type="module" src="src/app.js"></script></body></html>`);
  put('admin-sandbox.html', `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><script type="module" src="src/app.js"></script></body></html>`);
  put('styles.css', `body{--rev:${revision}}`);
  put('src/app.js', `export const revision = ${revision};`);
  put('src/homework/centre.js', `export const tabs = ['Active', 'History']; export const revision = ${revision};`);
  put('src/vocabulary/app.js', `export const vocabRevision = ${revision};`);
}

function serveDir(dir) {
  return new Promise(resolveServer => {
    const server = http.createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
      const full = join(dir, cleanPath);
      if (!existsSync(full)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200);
      res.end(readFileSync(full));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveServer({ server, baseUrl: `http://127.0.0.1:${port}/` });
    });
  });
}

// 1. Successful automatic frontend deployment
test('1. successful automatic frontend deployment builds with sourceCommitSha and passes independent verification', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'auto-deploy-1-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const src1 = join(temp, 'src1'), src2 = join(temp, 'src2');
  const out1 = join(temp, 'out1'), out2 = join(temp, 'out2');
  seedFixtureSite(src1, 1);
  seedFixtureSite(src2, 2);

  const r1 = buildRelease({ root: src1, output: out1, sourceCommitSha: SHA_1 });
  const decision = evaluateReleaseEligibility({
    targetSha: SHA_2,
    headSha: SHA_2,
    liveSourceSha: SHA_1,
    liveVersion: r1.version,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['src/homework/centre.js']
  });
  assert.equal(decision.decision, 'publish');
  assert.equal(decision.code, 'ELIGIBLE');

  const r2 = buildRelease({
    root: src2,
    output: out2,
    retain: [out1],
    sourceCommitSha: SHA_2,
    previousSourceCommitSha: SHA_1,
    publishedAt: '2026-12-14T08:00:00Z'
  });
  const manifest = JSON.parse(readFileSync(join(out2, 'release.json'), 'utf8'));
  assert.equal(manifest.sourceCommitSha, SHA_2);
  assert.equal(manifest.previousSourceCommitSha, SHA_1);
  assert.deepEqual(manifest.retained, [r1.version]);

  const { server, baseUrl } = await serveDir(out2);
  t.after(() => server.close());
  const verified = await verifyProductionWithRetries({
    baseUrl,
    expectedVersion: r2.version,
    expectedSourceSha: SHA_2,
    expectedPreviousVersion: r1.version,
    maxAttempts: 2,
    delayMs: 10
  });
  assert.equal(verified.ok, true, verified.errors.join('; '));
});

// 2. Failed pre-merge CI (PR checks do not satisfy post-merge gate)
test('2. pre-merge pull_request CI runs never satisfy post-merge push release gate', () => {
  const prOnlyRuns = REQUIRED_POST_MERGE_WORKFLOWS.map(name => ({
    name, head_sha: SHA_2, event: 'pull_request', status: 'completed', conclusion: 'success'
  }));
  const res = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: prOnlyRuns, changedFiles: ['src/app.js']
  });
  assert.equal(res.decision, 'wait');
  assert.equal(res.code, 'CI_IN_PROGRESS');
});

// 3. Failed post-merge CI
test('3. failed or cancelled post-merge CI blocks automatic publication', () => {
  const runs = passingRuns(SHA_2);
  runs[1].conclusion = 'failure';
  const res = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: runs, changedFiles: ['src/app.js']
  });
  assert.equal(res.decision, 'block');
  assert.equal(res.code, 'CI_FAILED');
});

// 4. Incorrect target SHA
test('4. malformed or non-main-history target SHA is rejected', () => {
  const badFormat = evaluateReleaseEligibility({
    targetSha: 'not-a-sha', headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2), changedFiles: ['src/app.js']
  });
  assert.equal(badFormat.decision, 'block');
  assert.equal(badFormat.code, 'INVALID_TARGET_SHA');

  const outsideHistory = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    isTargetAncestorOfHead: false, ciRuns: passingRuns(SHA_2), changedFiles: ['src/app.js']
  });
  assert.equal(outsideHistory.decision, 'block');
  assert.equal(outsideHistory.code, 'TARGET_NOT_IN_MAIN_HISTORY');
});

// 5. Incorrect rollback SHA
test('5. malformed, out-of-history, or identical rollback SHA is rejected', () => {
  assert.equal(planRollback({ rollbackTargetSha: 'placeholder', liveSourceSha: SHA_2 }).code, 'INVALID_ROLLBACK_SHA');
  assert.equal(planRollback({ rollbackTargetSha: SHA_1, liveSourceSha: SHA_2, isTargetAncestorOfHead: false }).code, 'ROLLBACK_SHA_NOT_IN_HISTORY');
  assert.equal(planRollback({ rollbackTargetSha: SHA_2, liveSourceSha: SHA_2 }).code, 'ROLLBACK_SAME_AS_LIVE');
});

// 6. Missing production metadata & legacy transition fallback
test('6. missing production metadata fails closed; legacy manifest resolves via bounded history match', () => {
  assert.equal(resolveLiveProductionSha({ liveManifest: null }).code, 'MISSING_PRODUCTION_METADATA');
  assert.equal(resolveLiveProductionSha({ liveManifest: { version: 'bad' } }).code, 'MISSING_PRODUCTION_METADATA');
  assert.equal(resolveLiveProductionSha({ liveManifest: { version: 'a'.repeat(24), sourceCommitSha: 'bad' } }).code, 'INVALID_PRODUCTION_SOURCE_SHA');
  assert.equal(resolveLiveProductionSha({ liveManifest: { version: 'a'.repeat(24) }, candidateCommits: [SHA_1], buildVersionForCommit: () => 'b'.repeat(24) }).code, 'UNRESOLVED_PRODUCTION_SHA');

  const legacyResolved = resolveLiveProductionSha({
    liveManifest: { version: 'a'.repeat(24) },
    candidateCommits: [SHA_3, SHA_2, SHA_1],
    buildVersionForCommit: sha => (sha === SHA_3 ? 'c'.repeat(24) : 'a'.repeat(24))
  });
  assert.equal(legacyResolved.ok, true);
  // Must choose oldest contiguous match (SHA_1), not a newer migration-only commit (SHA_2)
  assert.equal(legacyResolved.sourceCommitSha, SHA_1);
  assert.equal(legacyResolved.resolution, 'history_match');
});

// 7. Concurrent merges
test('7. concurrent merges: older target superseded by newer main HEAD is skipped safely', () => {
  const res = evaluateReleaseEligibility({
    targetSha: SHA_2,
    headSha: SHA_3,
    liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['src/app.js']
  });
  assert.equal(res.decision, 'skip');
  assert.equal(res.code, 'SUPERSEDED_BY_NEWER_MAIN');
});

// 8. Out-of-order workflow completion
test('8. out-of-order workflow completion never overwrites a newer production release and waits for incomplete CI', () => {
  const olderThanLive = evaluateReleaseEligibility({
    targetSha: SHA_2,
    headSha: SHA_2,
    liveSourceSha: SHA_3,
    isLiveAncestorOfTarget: false,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['src/app.js']
  });
  assert.equal(olderThanLive.decision, 'block');
  assert.equal(olderThanLive.code, 'OLDER_THAN_LIVE_PRODUCTION');

  const partialRuns = [
    ...passingRuns(SHA_2).slice(0, 2),
    { name: REQUIRED_POST_MERGE_WORKFLOWS[2], head_sha: SHA_2, event: 'push', status: 'in_progress', conclusion: null }
  ];
  const waiting = evaluateCiRuns({ targetSha: SHA_2, ciRuns: partialRuns });
  assert.equal(waiting.status, 'pending');
  assert.equal(waiting.code, 'CI_IN_PROGRESS');
});

// 9. Duplicate deployment triggers
test('9. duplicate deployment triggers for an already-published commit are idempotently skipped', () => {
  const res = evaluateReleaseEligibility({
    targetSha: SHA_2,
    headSha: SHA_2,
    liveSourceSha: SHA_2,
    liveVersion: 'a'.repeat(24),
    ciRuns: passingRuns(SHA_2),
    changedFiles: []
  });
  assert.equal(res.decision, 'skip');
  assert.equal(res.code, 'ALREADY_PUBLISHED');
});

// 10. Failed immutable release assembly
test('10. failed immutable release assembly throws without mutating prior release output', t => {
  const temp = mkdtempSync(join(tmpdir(), 'auto-deploy-10-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const src = join(temp, 'src'), out1 = join(temp, 'out1');
  seedFixtureSite(src, 1);
  const r1 = buildRelease({ root: src, output: out1, sourceCommitSha: SHA_1 });

  assert.throws(() => buildRelease({ root: src, output: out1 }), /empty/);
  assert.throws(() => buildRelease({ root: src, output: join(temp, 'bad-sha'), sourceCommitSha: 'invalid' }), /Invalid sourceCommitSha/);
  assert.equal(JSON.parse(readFileSync(join(out1, 'release.json'), 'utf8')).version, r1.version);
});

// 11. Failed Pages publication
test('11. failed Pages publication leaving previous release live is caught by post-deploy verification', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'auto-deploy-11-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const src1 = join(temp, 'src1'), out1 = join(temp, 'out1');
  seedFixtureSite(src1, 1);
  const r1 = buildRelease({ root: src1, output: out1, sourceCommitSha: SHA_1 });

  const { server, baseUrl } = await serveDir(out1);
  t.after(() => server.close());
  const failed = await verifyProductionOnce({
    baseUrl,
    expectedVersion: 'f'.repeat(24),
    expectedSourceSha: SHA_2,
    expectedPreviousVersion: r1.version
  });
  assert.equal(failed.ok, false);
  assert.ok(failed.errors.some(e => e.includes('Expected live version')));
  assert.ok(failed.errors.some(e => e.includes('Expected live sourceCommitSha')));
});

// 12. Failed production verification (mixed-release assets & missing assets)
test('12. production verification catches mixed-release HTML assets and missing required files', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'auto-deploy-12-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const src1 = join(temp, 'src1'), src2 = join(temp, 'src2');
  const out1 = join(temp, 'out1'), out2 = join(temp, 'out2');
  seedFixtureSite(src1, 1);
  seedFixtureSite(src2, 2);
  const r1 = buildRelease({ root: src1, output: out1, sourceCommitSha: SHA_1 });
  const r2 = buildRelease({ root: src2, output: out2, retain: [out1], sourceCommitSha: SHA_2, previousSourceCommitSha: SHA_1 });

  // Inject a mixed-release reference into index.html and delete a required asset
  const html = readFileSync(join(out2, 'index.html'), 'utf8') + `<script src="./releases/${r1.version}/src/app.js"></script>`;
  writeFileSync(join(out2, 'index.html'), html);
  rmSync(join(out2, 'releases', r2.version, 'styles.css'));

  const { server, baseUrl } = await serveDir(out2);
  t.after(() => server.close());
  const check = await verifyProductionOnce({
    baseUrl,
    expectedVersion: r2.version,
    expectedSourceSha: SHA_2,
    expectedPreviousVersion: r1.version
  });
  assert.equal(check.ok, false);
  assert.ok(check.errors.some(e => e.includes('Mixed-release assets detected')));
  assert.ok(check.errors.some(e => e.includes('styles.css')));
});

// 13. Backend-dependent release without backend verification & high-risk SQL
test('13. backend-dependent and destructive backend releases are blocked from auto-publish', () => {
  const migrationRes = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['src/app.js', 'supabase/migrations/20261214_add_col.sql']
  });
  assert.equal(migrationRes.decision, 'block');
  assert.equal(migrationRes.code, 'BACKEND_VERIFICATION_REQUIRED');

  const sqlRes = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['src/app.js', 'supabase/sql/update_rpc.sql']
  });
  assert.equal(sqlRes.decision, 'block');
  assert.equal(sqlRes.code, 'BACKEND_VERIFICATION_REQUIRED');

  const diagSqlRes = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['src/app.js', 'supabase/diagnostic/fix_policy.sql']
  });
  assert.equal(diagSqlRes.decision, 'block');
  assert.equal(diagSqlRes.code, 'BACKEND_VERIFICATION_REQUIRED');

  const edgeFnRes = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['supabase/functions/vocabulary-battles/index.ts']
  });
  assert.equal(edgeFnRes.decision, 'block');
  assert.equal(edgeFnRes.code, 'BACKEND_VERIFICATION_REQUIRED');

  const destructiveRes = evaluateReleaseEligibility({
    targetSha: SHA_2, headSha: SHA_2, liveSourceSha: SHA_1,
    ciRuns: passingRuns(SHA_2),
    changedFiles: ['supabase/migrations/20261214_drop.sql'],
    readFileContent: () => 'DROP TABLE public.old_logs;'
  });
  assert.equal(destructiveRes.decision, 'block');
  assert.equal(destructiveRes.code, 'HIGH_RISK_BACKEND_APPROVAL_REQUIRED');

  // Docs-only changes (including diagnostic READMEs) skip cleanly without blocking frontend releases
  const docsOnly = classifyReleaseChanges(['docs/notes.md', 'tests/foo.test.mjs', 'supabase/diagnostic/README.md']);
  assert.equal(docsOnly.category, 'non_publishable');
  assert.equal(docsOnly.eligibleForAutoPublish, false);

  const frontendPlusDiagDoc = classifyReleaseChanges(['src/app.js', 'supabase/diagnostic/README.md']);
  assert.equal(frontendPlusDiagDoc.category, 'frontend_only');
  assert.equal(frontendPlusDiagDoc.eligibleForAutoPublish, true);

  // Blind frontend rollback across backend changes is refused
  const unsafeRollback = planRollback({
    rollbackTargetSha: SHA_1,
    liveSourceSha: SHA_2,
    changedFilesBetweenTargetAndLive: ['src/app.js', 'supabase/migrations/20261214_add_col.sql']
  });
  assert.equal(unsafeRollback.ok, false);
  assert.equal(unsafeRollback.code, 'ROLLBACK_BACKEND_INCOMPATIBLE');
});

// 14. Successful rollback
test('14. verified frontend-only rollback succeeds, retains current release and passes production verification', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'auto-deploy-14-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const src1 = join(temp, 'src1'), src2 = join(temp, 'src2');
  const out1 = join(temp, 'out1'), out2 = join(temp, 'out2'), outRollback = join(temp, 'outRollback');
  seedFixtureSite(src1, 1);
  seedFixtureSite(src2, 2);
  const r1 = buildRelease({ root: src1, output: out1, sourceCommitSha: SHA_1 });
  const r2 = buildRelease({ root: src2, output: out2, retain: [out1], sourceCommitSha: SHA_2, previousSourceCommitSha: SHA_1 });

  const plan = planRollback({
    rollbackTargetSha: SHA_1,
    liveSourceSha: SHA_2,
    changedFilesBetweenTargetAndLive: ['src/homework/centre.js']
  });
  assert.equal(plan.ok, true);

  const rolled = buildRelease({
    root: src1,
    output: outRollback,
    retain: [out2],
    sourceCommitSha: plan.targetSha,
    previousSourceCommitSha: plan.previousSha
  });
  assert.equal(rolled.version, r1.version);

  const { server, baseUrl } = await serveDir(outRollback);
  t.after(() => server.close());
  const verified = await verifyProductionOnce({
    baseUrl,
    expectedVersion: r1.version,
    expectedSourceSha: SHA_1,
    expectedPreviousVersion: r2.version
  });
  assert.equal(verified.ok, true, verified.errors.join('; '));
});

// 15 & 16. Consecutive releases, stale browser sessions, and unsaved student work preservation
test('15 & 16. three consecutive releases retain exactly one predecessor and release-awareness preserves unsaved work without reloading', t => {
  const temp = mkdtempSync(join(tmpdir(), 'auto-deploy-15-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const src1 = join(temp, 'src1'), src2 = join(temp, 'src2'), src3 = join(temp, 'src3');
  const out1 = join(temp, 'out1'), out2 = join(temp, 'out2'), out3 = join(temp, 'out3');
  seedFixtureSite(src1, 1);
  seedFixtureSite(src2, 2);
  seedFixtureSite(src3, 3);

  const r1 = buildRelease({ root: src1, output: out1, sourceCommitSha: SHA_1 });
  const r2 = buildRelease({ root: src2, output: out2, retain: [out1], sourceCommitSha: SHA_2, previousSourceCommitSha: SHA_1 });
  const r3 = buildRelease({ root: src3, output: out3, retain: [out2], sourceCommitSha: SHA_3, previousSourceCommitSha: SHA_2 });

  // During R2: stale R1 tab assets remain intact
  assert.equal(existsSync(join(out2, 'releases', r1.version, 'src/app.js')), true);
  // During R3: R2 is retained, R1 is retired (exact 1-release retention policy)
  assert.equal(existsSync(join(out3, 'releases', r2.version, 'src/app.js')), true);
  assert.equal(existsSync(join(out3, 'releases', r1.version, 'src/app.js')), false);

  // Release awareness script never forces a reload so unsaved student answers/drafts are preserved
  const awareness = readFileSync(new URL('../scripts/release-awareness.js', import.meta.url), 'utf8');
  assert.doesNotMatch(awareness, /location\.reload\s*\(/);
  assert.match(awareness, /Finish and save your current work before refreshing this tab/);
  assert.match(awareness, /You can keep working; refresh after finishing and saving your work/);
});

for(const [kind,path] of [['cosmetic','demo.css'],['scoped_frontend','src/demo/showcase.js']]){
 test('isolated '+kind+' route: exact job proof, immutable retention and independent serving verification',async t=>{
   const root=mkdtempSync(join(tmpdir(),'routed-release-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
   const source1=join(root,'source1'),source2=join(root,'source2'),prior=join(root,'prior'),candidate=join(root,'candidate');
   seedFixtureSite(source1);seedFixtureSite(source2);
   const put=(root,value)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,value);};
   put(source1,kind==='cosmetic'?'body{color:navy}':'export const title="Demo";');
   put(source2,kind==='cosmetic'?'body{color:teal}':'export const title="Demo practice";');
   const route=classifyChanges([{path,status:'M',oldMode:'100644',newMode:'100644'}],{
     cssPatch:()=> 'color: teal',scopedPatch:()=> 'export const title="Demo practice";'
   });
   assert.equal(route.category,kind);assert.equal(route.route,'demo');
   const run={id:2,run_attempt:1,head_sha:SHA_2,event:'push',head_branch:'main',path:'.github/workflows/vocabulary-builder-ci.yml',status:'completed',conclusion:'success'};
   const jobs=['plan','scoped-demo','release-gate'].map(name=>({name,head_sha:SHA_2,run_id:2,run_attempt:1,status:'completed',conclusion:'success'}));
   assert.equal(verifyRouteJobs({targetSha:SHA_2,run,jobs,classification:route}),true);
   assert.equal(verifyRouteJobs({targetSha:SHA_2,run,jobs:jobs.filter(j=>j.name!=='scoped-demo'),classification:route}),false);
   const decision=evaluateReleaseEligibility({targetSha:SHA_2,headSha:SHA_2,liveSourceSha:SHA_1,ciRuns:passingRuns(SHA_2),changedFiles:[path]});
   assert.equal(decision.decision,'publish');
   const started=performance.now();
   const priorRelease=buildRelease({root:source1,output:prior,sourceCommitSha:SHA_1});
   const next=buildRelease({root:source2,output:candidate,retain:[prior],sourceCommitSha:SHA_2,previousSourceCommitSha:SHA_1});
   const {server,baseUrl}=await serveDir(candidate);t.after(()=>server.close());
   const verified=await verifyProductionOnce({baseUrl,expectedVersion:next.version,expectedSourceSha:SHA_2,expectedPreviousVersion:priorRelease.version});
   assert.equal(verified.ok,true,verified.errors.join('; '));
   console.log('Synthetic '+kind+' build and independent local verification: '+Math.round(performance.now()-started)+'ms');
 });
}
