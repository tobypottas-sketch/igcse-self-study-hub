// Automated immutable Pages release eligibility, backend safeguards, live SHA resolution and rollback planning.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRelease } from './build-immutable-release.mjs';
import { classifyGitRange, verifyRouteJobs } from './ci-release-policy.mjs';

export const SHA_RE = /^[0-9a-f]{40}$/;
export const VERSION_RE = /^[0-9a-f]{24}$/;

export const REQUIRED_POST_MERGE_WORKFLOWS = Object.freeze([
  'Vocabulary Builder CI',
  'Runtime Smoke',
  'Diagnostic exposure guard'
]);

export const IGNORED_WORKFLOW_NAMES = Object.freeze([
  'Automated immutable Pages deployment',
  'Publish verified immutable Pages release',
  'Publish verified Assessment Centre Sandbox parity (one-time)',
  'Publish verified Assessment Centre (one-time)',
  'Publish verified P0 startup reliability (one-time)',
  'Publish verified retention sandbox (one-time)'
]);

const PUBLISHABLE_FRONTEND_RE = /^(?:src\/|content\/|assets\/|[^/]+\.(?:html|css)$|\.nojekyll$|scripts\/build-immutable-release\.mjs$|scripts\/release-awareness\.js$)/;
const MIGRATION_RE = /^supabase\/(?:migrations\/|(?:sql|diagnostic)\/.+\.sql$)/i;
const EDGE_FUNCTION_RE = /^supabase\/functions\//;
const CONTENT_SQL_RE = /^docs\/vocabulary-content-updates\//;
const DESTRUCTIVE_SQL_RE = /\b(?:DROP\s+(?:TABLE|COLUMN|SCHEMA|VIEW|FUNCTION|POLICY)|TRUNCATE\s+TABLE|DELETE\s+FROM|ALTER\s+TABLE\s+\S+\s+DROP\b)/i;

const FAILED_CONCLUSIONS = new Set([
  'failure',
  'cancelled',
  'timed_out',
  'action_required',
  'startup_failure'
]);

export function isValidSha(value) {
  return typeof value === 'string' && SHA_RE.test(value);
}

export function isValidVersion(value) {
  return typeof value === 'string' && VERSION_RE.test(value);
}

export function classifyReleaseChanges(changedFiles, { readFileContent = null } = {}) {
  const files = [...new Set((changedFiles || []).filter(Boolean))];
  const filesByCategory = {
    frontend: [],
    database_migration: [],
    edge_function: [],
    content_publication_sql: [],
    destructive_backend: [],
    non_publishable: []
  };

  for (const file of files) {
    if (MIGRATION_RE.test(file)) {
      filesByCategory.database_migration.push(file);
      if (readFileContent) {
        const sql = readFileContent(file);
        if (typeof sql === 'string' && DESTRUCTIVE_SQL_RE.test(sql)) {
          filesByCategory.destructive_backend.push(file);
        }
      }
    } else if (EDGE_FUNCTION_RE.test(file)) {
      filesByCategory.edge_function.push(file);
    } else if (/^supabase\//i.test(file) && !/\.md$/i.test(file)) {
      filesByCategory.edge_function.push(file); // Other Supabase runtime/config changes require backend verification.
    } else if (CONTENT_SQL_RE.test(file)) {
      filesByCategory.content_publication_sql.push(file);
      if (readFileContent) {
        const sql = readFileContent(file);
        if (typeof sql === 'string' && DESTRUCTIVE_SQL_RE.test(sql)) {
          filesByCategory.destructive_backend.push(file);
        }
      }
    } else if (PUBLISHABLE_FRONTEND_RE.test(file)) {
      filesByCategory.frontend.push(file);
    } else {
      filesByCategory.non_publishable.push(file);
    }
  }

  const reasons = [];
  if (filesByCategory.destructive_backend.length > 0) {
    reasons.push(`Destructive or high-risk SQL detected in: ${filesByCategory.destructive_backend.join(', ')}`);
    return {
      category: 'high_risk_backend',
      eligibleForAutoPublish: false,
      requiresBackendVerification: true,
      requiresExplicitApproval: true,
      reasons,
      filesByCategory
    };
  }

  const hasBackend =
    filesByCategory.database_migration.length > 0 ||
    filesByCategory.edge_function.length > 0 ||
    filesByCategory.content_publication_sql.length > 0;

  if (hasBackend) {
    if (filesByCategory.database_migration.length) reasons.push(`Database migrations changed: ${filesByCategory.database_migration.join(', ')}`);
    if (filesByCategory.edge_function.length) reasons.push(`Supabase Edge Functions changed: ${filesByCategory.edge_function.join(', ')}`);
    if (filesByCategory.content_publication_sql.length) reasons.push(`Content publication SQL changed: ${filesByCategory.content_publication_sql.join(', ')}`);
    return {
      category: 'backend_dependent',
      eligibleForAutoPublish: false,
      requiresBackendVerification: true,
      requiresExplicitApproval: false,
      reasons,
      filesByCategory
    };
  }

  if (filesByCategory.frontend.length > 0) {
    reasons.push(`Frontend-only publishable release (${filesByCategory.frontend.length} file${filesByCategory.frontend.length === 1 ? '' : 's'})`);
    return {
      category: 'frontend_only',
      eligibleForAutoPublish: true,
      requiresBackendVerification: false,
      requiresExplicitApproval: false,
      reasons,
      filesByCategory
    };
  }

  reasons.push('No publishable frontend or backend runtime files changed.');
  return {
    category: 'non_publishable',
    eligibleForAutoPublish: false,
    requiresBackendVerification: false,
    requiresExplicitApproval: false,
    reasons,
    filesByCategory
  };
}

export function resolveLiveProductionSha({
  liveManifest,
  candidateCommits = [],
  buildVersionForCommit = null,
  isAncestorOfHead = () => true
}) {
  if (!liveManifest || typeof liveManifest !== 'object' || !isValidVersion(liveManifest.version)) {
    return {
      ok: false,
      code: 'MISSING_PRODUCTION_METADATA',
      reason: 'Live production release.json is missing or does not contain a valid 24-hex version identifier.'
    };
  }

  if (liveManifest.sourceCommitSha !== undefined && liveManifest.sourceCommitSha !== null) {
    if (!isValidSha(liveManifest.sourceCommitSha)) {
      return {
        ok: false,
        code: 'INVALID_PRODUCTION_SOURCE_SHA',
        reason: `Live release.json contains an invalid sourceCommitSha: ${String(liveManifest.sourceCommitSha)}`
      };
    }
    if (!isAncestorOfHead(liveManifest.sourceCommitSha)) {
      return {
        ok: false,
        code: 'PRODUCTION_SHA_NOT_IN_HISTORY',
        reason: `Live production sourceCommitSha ${liveManifest.sourceCommitSha} is not an ancestor of main HEAD.`
      };
    }
    return {
      ok: true,
      sourceCommitSha: liveManifest.sourceCommitSha,
      version: liveManifest.version,
      resolution: 'manifest'
    };
  }

  // Transition fallback for legacy immutable releases published before sourceCommitSha was recorded.
  // Select the oldest contiguous matching commit so newer backend-only/migration-only commits
  // with an identical frontend version hash are never mistaken for the deployed commit.
  if (typeof buildVersionForCommit === 'function') {
    let matchedSha = null;
    for (const sha of candidateCommits) {
      if (!isValidSha(sha)) continue;
      if (!isAncestorOfHead(sha)) continue;
      const builtVersion = buildVersionForCommit(sha);
      if (builtVersion === liveManifest.version) {
        matchedSha = sha;
      } else if (matchedSha) {
        break;
      }
    }
    if (matchedSha) {
      return {
        ok: true,
        sourceCommitSha: matchedSha,
        version: liveManifest.version,
        resolution: 'history_match'
      };
    }
  }

  return {
    ok: false,
    code: 'UNRESOLVED_PRODUCTION_SHA',
    reason: `Could not resolve source commit SHA for live production version ${liveManifest.version}.`
  };
}

export function evaluateCiRuns({
  targetSha,
  ciRuns = [],
  requiredWorkflows = REQUIRED_POST_MERGE_WORKFLOWS,
  ignoredWorkflows = IGNORED_WORKFLOW_NAMES
}) {
  const ignored = new Set(ignoredWorkflows);
  const exactRuns = (ciRuns || []).filter(run =>
    run &&
    run.head_sha === targetSha &&
    !ignored.has(run.name) &&
    run.event === 'push' &&
    (run.head_branch === undefined || run.head_branch === 'main')
  );

  // Keep the latest attempt per workflow name (highest run_number / id)
  const latestByWorkflow = new Map();
  for (const run of exactRuns) {
    const prev = latestByWorkflow.get(run.name);
    const runOrder = Number(run.run_number ?? run.id ?? 0);
    const prevOrder = prev ? Number(prev.run_number ?? prev.id ?? 0) : -1;
    if (!prev || runOrder > prevOrder || (runOrder === prevOrder && Number(run.run_attempt ?? 1) >= Number(prev.run_attempt ?? 1))) latestByWorkflow.set(run.name, run);
  }

  const failed = [];
  const inProgress = [];
  const missingRequired = [];
  const passed = [];

  for (const [name, run] of latestByWorkflow.entries()) {
    if (run.status !== 'completed') {
      inProgress.push({ name, status: run.status });
    } else if (FAILED_CONCLUSIONS.has(run.conclusion)) {
      failed.push({ name, conclusion: run.conclusion });
    } else if (run.conclusion === 'success' || run.conclusion === 'skipped' || run.conclusion === 'neutral') {
      passed.push({ name, conclusion: run.conclusion });
    } else {
      failed.push({ name, conclusion: run.conclusion ?? 'unknown' });
    }
  }

  for (const req of requiredWorkflows) {
    const run = latestByWorkflow.get(req);
    if (!run) {
      missingRequired.push(req);
    } else if (run.status === 'completed' && run.conclusion !== 'success') {
      if (!failed.some(f => f.name === req)) failed.push({ name: req, conclusion: run.conclusion });
    }
  }

  if (failed.length > 0) {
    return {
      status: 'failed',
      code: 'CI_FAILED',
      reason: `Post-merge CI failed on ${targetSha.slice(0, 8)}: ${failed.map(f => `${f.name} (${f.conclusion})`).join(', ')}`,
      failed,
      inProgress,
      missingRequired,
      passed
    };
  }

  if (inProgress.length > 0 || missingRequired.length > 0) {
    const waiting = [
      ...inProgress.map(r => `${r.name} (${r.status})`),
      ...missingRequired.map(name => `${name} (not started)`)
    ];
    return {
      status: 'pending',
      code: 'CI_IN_PROGRESS',
      reason: `Waiting for required post-merge CI on ${targetSha.slice(0, 8)}: ${waiting.join(', ')}`,
      failed,
      inProgress,
      missingRequired,
      passed
    };
  }

  return {
    status: 'passed',
    code: 'CI_PASSED',
    reason: `All ${passed.length} post-merge CI workflows succeeded on ${targetSha.slice(0, 8)}.`,
    failed,
    inProgress,
    missingRequired,
    passed
  };
}

export function evaluateReleaseEligibility({
  targetSha,
  headSha,
  liveSourceSha,
  liveVersion,
  liveHasExplicitSourceSha = true,
  targetVersion = null,
  isTargetAncestorOfHead = true,
  isLiveAncestorOfTarget = true,
  ciRuns = [],
  requiredWorkflows = REQUIRED_POST_MERGE_WORKFLOWS,
  changedFiles = [],
  readFileContent = null,
  mode = 'auto',
  backendVerified = false,
  highRiskApproved = false
}) {
  if (!isValidSha(targetSha)) {
    return { decision: 'block', code: 'INVALID_TARGET_SHA', reason: `Invalid target SHA: ${String(targetSha)}` };
  }
  if (!isTargetAncestorOfHead) {
    return { decision: 'block', code: 'TARGET_NOT_IN_MAIN_HISTORY', reason: `Target SHA ${targetSha} is not in main history.` };
  }
  if (!isValidSha(liveSourceSha)) {
    return { decision: 'block', code: 'INVALID_PREVIOUS_SHA', reason: `Invalid live production SHA: ${String(liveSourceSha)}` };
  }

  if (mode === 'auto') {
    if (isValidSha(headSha) && targetSha !== headSha) {
      return {
        decision: 'skip',
        code: 'SUPERSEDED_BY_NEWER_MAIN',
        reason: `Target ${targetSha.slice(0, 8)} is superseded by newer main HEAD ${headSha.slice(0, 8)}.`
      };
    }
    if (!isLiveAncestorOfTarget) {
      return {
        decision: 'block',
        code: 'OLDER_THAN_LIVE_PRODUCTION',
        reason: `Refusing to overwrite newer live production ${liveSourceSha.slice(0, 8)} with ${targetSha.slice(0, 8)}.`
      };
    }
    if (targetSha === liveSourceSha || (targetVersion && liveVersion && targetVersion === liveVersion && liveHasExplicitSourceSha)) {
      return {
        decision: 'skip',
        code: 'ALREADY_PUBLISHED',
        reason: `Target ${targetSha.slice(0, 8)} is already live in production (${liveVersion ?? 'current'}).`
      };
    }
  }

  const ci = evaluateCiRuns({ targetSha, ciRuns, requiredWorkflows });
  if (ci.status === 'failed') {
    return { decision: 'block', code: ci.code, reason: ci.reason, ci };
  }
  if (ci.status === 'pending') {
    return { decision: 'wait', code: ci.code, reason: ci.reason, ci };
  }

  const classification = classifyReleaseChanges(changedFiles, { readFileContent });
  if (classification.category === 'non_publishable') {
    return {
      decision: 'skip',
      code: 'NO_PUBLISHABLE_FRONTEND_CHANGES',
      reason: classification.reasons.join(' '),
      ci,
      classification
    };
  }
  if (classification.category === 'high_risk_backend' && !(mode === 'manual' && backendVerified && highRiskApproved)) {
    return {
      decision: 'block',
      code: 'HIGH_RISK_BACKEND_APPROVAL_REQUIRED',
      reason: `Blocked automatic publication: ${classification.reasons.join('; ')}. Explicit backend verification and approval are required.`,
      ci,
      classification
    };
  }
  if (classification.category === 'backend_dependent' && !(mode === 'manual' && backendVerified)) {
    return {
      decision: 'block',
      code: 'BACKEND_VERIFICATION_REQUIRED',
      reason: `Blocked automatic publication until backend changes are independently verified: ${classification.reasons.join('; ')}.`,
      ci,
      classification
    };
  }

  return {
    decision: 'publish',
    code: 'ELIGIBLE',
    reason: `Commit ${targetSha.slice(0, 8)} passed all post-merge CI gates and is eligible for immutable production publication.`,
    ci,
    classification
  };
}

export function planRollback({
  rollbackTargetSha,
  liveSourceSha,
  isTargetAncestorOfHead = true,
  isLiveAncestorOfHead = true,
  changedFilesBetweenTargetAndLive = [],
  readFileContent = null,
  backendCompatibleOverride = false
}) {
  if (!isValidSha(rollbackTargetSha)) {
    return { ok: false, code: 'INVALID_ROLLBACK_SHA', reason: `Invalid rollback target SHA: ${String(rollbackTargetSha)}` };
  }
  if (!isValidSha(liveSourceSha)) {
    return { ok: false, code: 'INVALID_LIVE_SHA', reason: `Invalid live production SHA: ${String(liveSourceSha)}` };
  }
  if (!isTargetAncestorOfHead) {
    return { ok: false, code: 'ROLLBACK_SHA_NOT_IN_HISTORY', reason: `Rollback SHA ${rollbackTargetSha} is not in main history.` };
  }
  if (!isLiveAncestorOfHead) {
    return { ok: false, code: 'LIVE_SHA_NOT_IN_HISTORY', reason: `Live SHA ${liveSourceSha} is not in main history.` };
  }
  if (rollbackTargetSha === liveSourceSha) {
    return { ok: false, code: 'ROLLBACK_SAME_AS_LIVE', reason: 'Rollback target SHA matches the currently live release.' };
  }

  const diffClassification = classifyReleaseChanges(changedFilesBetweenTargetAndLive, { readFileContent });
  if (
    (diffClassification.category === 'backend_dependent' || diffClassification.category === 'high_risk_backend') &&
    !backendCompatibleOverride
  ) {
    return {
      ok: false,
      code: 'ROLLBACK_BACKEND_INCOMPATIBLE',
      reason: `Refusing blind frontend rollback across backend changes (${diffClassification.reasons.join('; ')}). Confirm backend compatibility before overriding.`,
      classification: diffClassification
    };
  }

  return {
    ok: true,
    code: 'ROLLBACK_PLANNED',
    targetSha: rollbackTargetSha,
    previousSha: liveSourceSha,
    classification: diffClassification
  };
}

// --- Git & GitHub CLI helpers used when run as a script in GitHub Actions ---

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function gitIsAncestor(ancestor, descendant, cwd) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function buildVersionForGitCommit(sha, repoRoot) {
  const temp = mkdtempSync(join(tmpdir(), 'hub-ver-'));
  try {
    const srcDir = join(temp, 'src');
    const outDir = join(temp, 'out');
    mkdirSync(srcDir, { recursive: true });
    execFileSync('bash', ['-c', `git archive "${sha}" | tar -x -C "${srcDir}"`], { cwd: repoRoot });
    const commitBuilder = join(srcDir, 'scripts', 'build-immutable-release.mjs');
    if (existsSync(commitBuilder)) {
      const raw = execFileSync(process.execPath, [commitBuilder, srcDir, outDir], { encoding: 'utf8' }).trim();
      return JSON.parse(raw).version;
    }
    return buildRelease({ root: srcDir, output: outDir }).version;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function fetchLiveManifest(baseUrl) {
  const url = `${baseUrl.replace(/\/+$/, '')}/release.json?auto_check=${Date.now()}`;
  const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  if (!res.ok) return null;
  return res.json();
}

async function fetchWorkflowRunsForSha({ repo, token, targetSha }) {
  const runs = [];
  for (let page = 1; page <= 3; page += 1) {
    const url = `https://api.github.com/repos/${repo}/actions/runs?head_sha=${targetSha}&per_page=100&page=${page}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });
    if (!res.ok) throw new Error(`GitHub Actions API returned HTTP ${res.status} for ${targetSha}`);
    const data = await res.json();
    const batch = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  return runs;
}

function writeGitHubOutputs(outputs) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${String(v ?? '')}`);
  writeFileSync(outPath, `${lines.join('\n')}\n`, { flag: 'a' });
}

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  writeFileSync(summaryPath, `${markdown}\n`, { flag: 'a' });
}

async function main() {
  const repoRoot = process.cwd();
  const repo = process.env.GITHUB_REPOSITORY || 'tobypottas-sketch/igcse-self-study-hub';
  const token = process.env.GITHUB_TOKEN || '';
  const liveBaseUrl = process.env.LIVE_SITE_URL || 'https://tobypottas-sketch.github.io/igcse-self-study-hub/';
  const headSha = git(['rev-parse', 'HEAD'], repoRoot);
  const requestedSha = (process.env.TARGET_SHA || '').trim();
  const targetSha = requestedSha || headSha;

  const liveManifest = await fetchLiveManifest(liveBaseUrl);
  const recentCommits = git(['rev-list', '--first-parent', '-n', '25', 'HEAD'], repoRoot).split('\n').filter(Boolean);
  const resolved = resolveLiveProductionSha({
    liveManifest,
    candidateCommits: recentCommits,
    buildVersionForCommit: sha => buildVersionForGitCommit(sha, repoRoot),
    isAncestorOfHead: sha => gitIsAncestor(sha, headSha, repoRoot)
  });

  if (!resolved.ok) {
    writeGitHubOutputs({ decision: 'block', code: resolved.code, reason: resolved.reason });
    appendStepSummary(`## Automated Release Evaluation: BLOCKED\n\n- **Code:** \`${resolved.code}\`\n- **Reason:** ${resolved.reason}\n`);
    console.error(JSON.stringify(resolved, null, 2));
    process.exit(1);
  }

  const liveSourceSha = resolved.sourceCommitSha;
  const changedFiles = liveSourceSha === targetSha
    ? []
    : git(['diff', '--no-renames', '--name-only', '-z', `${liveSourceSha}..${targetSha}`], repoRoot).split('\0').filter(Boolean);

  const evaluateForTarget = (ciRuns, latestHeadSha = headSha) => evaluateReleaseEligibility({
    targetSha,
    headSha: latestHeadSha,
    liveSourceSha,
    liveVersion: resolved.version,
    liveHasExplicitSourceSha: Boolean(liveManifest?.sourceCommitSha),
    isTargetAncestorOfHead: gitIsAncestor(targetSha, headSha, repoRoot),
    isLiveAncestorOfTarget: gitIsAncestor(liveSourceSha, targetSha, repoRoot),
    ciRuns,
    changedFiles,
    readFileContent: rel => {
      try {
        return execFileSync('git', ['show', `${targetSha}:${rel}`], { cwd: repoRoot, encoding: 'utf8' });
      } catch {
        return null;
      }
    },
    mode: 'auto'
  });

  let ciRuns = token ? await fetchWorkflowRunsForSha({ repo, token, targetSha }) : [];
  let result = evaluateForTarget(ciRuns);

  // If all watched required workflows passed and only non-watched path-matched push workflows remain
  // in progress, poll within a bounded window so completion of a late path-matched workflow still deploys,
  // while re-checking origin/main so a superseded commit is never published.
  const requiredSet = new Set(REQUIRED_POST_MERGE_WORKFLOWS);
  const pollMaxAttempts = Number(process.env.CI_POLL_MAX_ATTEMPTS || 30);
  const pollIntervalMs = Number(process.env.CI_POLL_INTERVAL_MS || 20000);
  for (let attempt = 1; attempt <= pollMaxAttempts && result.decision === 'wait' && token; attempt += 1) {
    const missingReq = result.ci?.missingRequired || [];
    const pendingList = result.ci?.inProgress || [];
    const waitingOnWatched = missingReq.length > 0 || pendingList.some(r => requiredSet.has(r.name));
    if (waitingOnWatched || pendingList.length === 0) break;
    await new Promise(r => setTimeout(r, pollIntervalMs));
    let latestHeadSha = headSha;
    try {
      const remoteLine = git(['ls-remote', 'origin', 'refs/heads/main'], repoRoot);
      const remoteSha = remoteLine.split(/\s+/)[0];
      if (isValidSha(remoteSha)) latestHeadSha = remoteSha;
    } catch {
      // Fall back to local checkout HEAD if remote ref lookup is unavailable.
    }
    ciRuns = await fetchWorkflowRunsForSha({ repo, token, targetSha });
    result = evaluateForTarget(ciRuns, latestHeadSha);
  }

  if (result.decision === 'publish') {
    // Recompute from the actual current production predecessor, not a PR label or plan output.
    const current = await fetchLiveManifest(liveBaseUrl);
    if (current?.version !== resolved.version || (resolved.resolution === 'manifest' ? current?.sourceCommitSha !== liveSourceSha : current?.sourceCommitSha != null)) {
      result = {decision:'block',code:'LIVE_CHANGED_DURING_VERIFICATION',reason:'Live predecessor changed; recompute and verify the cumulative diff.'};
    } else {
      const remoteHead=git(['ls-remote','origin','refs/heads/main'],repoRoot).split(/\s+/)[0];
      if(remoteHead!==targetSha) result={decision:'skip',code:'SUPERSEDED_BY_NEWER_MAIN',reason:'Main advanced before release assembly.'};
      else {
        const route=classifyGitRange(liveSourceSha,targetSha,repoRoot);
        ciRuns=await fetchWorkflowRunsForSha({repo,token,targetSha});
        const freshCi=evaluateCiRuns({targetSha,ciRuns});
        const requiredPaths = new Map([['Runtime Smoke','.github/workflows/runtime-smoke.yml'],['Diagnostic exposure guard','.github/workflows/diagnostic-exposure-guard.yml']]);
        const mandatoryRuns=ciRuns.filter(r=>r.head_branch==='main'&&requiredPaths.get(r.name)===r.path);
        const mandatory=evaluateCiRuns({targetSha,ciRuns:mandatoryRuns,requiredWorkflows:[...requiredPaths.keys()]});
        const eligibleRuns=ciRuns.filter(run=>run.head_sha===targetSha&&run.event==='push'&&run.head_branch==='main'&&run.name==='Vocabulary Builder CI'&&run.path==='.github/workflows/vocabulary-builder-ci.yml')
          .sort((a,b)=>Number(b.run_number)-Number(a.run_number)||Number(b.run_attempt)-Number(a.run_attempt)||Number(b.id)-Number(a.id));
        const run=eligibleRuns[0];
        let jobs=[];
        if(run){
          const response=await fetch(`https://api.github.com/repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,{
            headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},signal:AbortSignal.timeout(15000)
          });
          if(!response.ok)throw new Error('Cannot read exact route job evidence: '+response.status);
          const payload=await response.json();
          if(!Array.isArray(payload.jobs)||payload.total_count!==payload.jobs.length)throw new Error('Incomplete job evidence');
          jobs=payload.jobs;
        }
        if(freshCi.status!=='passed'||mandatory.status!=='passed'||!verifyRouteJobs({targetSha,run,jobs,classification:route})) {
          result={decision:'block',code:'ROUTE_EVIDENCE_MISSING',reason:'Required exact-commit '+route.route+' job evidence is missing or failed; do not publish.',route};
        } else result={...result,route};
      }
    }
  }

  writeGitHubOutputs({
    decision: result.decision,
    code: result.code,
    reason: result.reason.replace(/\r?\n/g, ' '),
    target_sha: targetSha,
    previous_sha: liveSourceSha,
    previous_version: resolved.version,
    resolution: resolved.resolution
  });

  appendStepSummary([
    `## Automated Release Evaluation: \`${result.decision.toUpperCase()}\``,
    '',
    `- **Code:** \`${result.code}\``,
    `- **Reason:** ${result.reason}`,
    `- **Target SHA:** \`${targetSha}\``,
    `- **Live Production SHA:** \`${liveSourceSha}\` (resolved via \`${resolved.resolution}\`, version \`${resolved.version}\`)`,
    result.route ? `- **CI route:** \`${result.route.route}\` (${result.route.category})` : null,
    result.classification ? `- **Change Classification:** \`${result.classification.category}\`` : null
  ].filter(Boolean).join('\n'));

  console.log(JSON.stringify({ ...result, targetSha, previousSha: liveSourceSha, previousVersion: resolved.version }, null, 2));

  if (result.decision === 'block') {
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exit(1);
  });
}
