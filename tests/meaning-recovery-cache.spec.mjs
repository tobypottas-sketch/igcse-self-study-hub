import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const base = '627ec73afa81b2af638c8ee3fe16e8f4584e06eb';
const version = 'meaning-recovery-v1';
const root = resolve(import.meta.dirname, '..');
const directory = '/src/vocabulary/';
const entryPoints = ['index.html', 'vocabulary.html', 'vocabulary-battles.html'];
const classesProduction = '80afc38a47f66f353e574675b2fbfa1fe101d1f8';
const currentProduction = '61ccbf6d2fa5611ceab2d4e629d37aa9b247fd06';
const adaptiveVersion = 'adaptive-v3-2c-v1';
const homeVersion = 'admin-sandbox-v1-notifications-v1-design-v2-click-v1-homework-card-v1-merit-dates-v1';
const hubVersion = 'battle-invitations-release-v1-homework-art-v1-merit-recovery-v1-invitation-recovery-v1-merit-revision-v2-homework-detail-v2-admin-sandbox-v1-poll-scheduling-v1-invitation-style-v1-merit-integrity-v1-classroom-v1-scope-v1-polish-v1-unified-reporting-v1-timeout-v1-tab-cache-v1-rendered-v1-window-v1-spotlight-v1-architecture-v1-cold-v1-reporting-visual-v2-thenable-v1-class-teacher-names-v1-numbered-merits-v2-homework-dashboard-v3-actions-v1-notifications-v1-student-polish-v1-experience-v2-sandbox-design-v2-artwork-v2-finish-v1-public-demo-v1-last-practice-v1-homework-multiclass-v1-recipient-picker-v1-picker-polish-v1-composer-layout-v1-homework-home-card-v1-homework-task-first-v1-individual-analytics-v2-design-v1-premium-ui-v1-uk-date-v1-merit-refresh-v1-declutter-v1-stable-filters-v1-mastery-design-v1-info-v1-usage-calendar-v1-homework-editor-v1-merit-dates-v1-startup-r1-homework-revision-p0-r1-phase3a-v1-individual-detail-v1-mastery-usage-v1-phase3b-v1-ux-v1-phase3c-v2-homework-ux-v1-targeted-composer-v2';
const activeLearningRevision = 'active-learning-v2-r3';
const releaseModules = new Map([
  ['src/views/teacher-notifications.js',null],
  ['src/assessor/controller.js', null],
  ['src/assessor/view.js', null],
  ['src/writing/retention.js', null],
  ['src/writing/submissions.js', null],
  ['src/writing/teacher-report.js', '2'],
  ['src/assessment/transport.js', 'assessment-centre-v1'],
  ['src/vocabulary/exam-connections.js', 'exam-connections-v3'],
  ['src/app.js', hubVersion],
  ['src/vocabulary/data.js', 'homework-revision-p0-r1-durable-p0-v1'],
  ['src/supabase.js', null],
  ['src/vocabulary/session.js','targeted-round-v1'],
  ['src/vocabulary/attempt-persistence.js','durable-p0-v1'],
  ['src/vocabulary/mission-cache.js','durable-p0-v1'],
  ['src/vocabulary/foundational-interactions.js','durable-p0-v1'],
  ['src/views/login.js', 'public-demo-v1'],
  ['src/return-target.js', null],
  ['src/admin/classes.js', null],
  ['src/views/admin.js', 'numbered-merits-v2'],
  ['src/vocabulary/merit-awards.js', adaptiveVersion + '-numbered-merits-v2'],
  ['src/reporting/usage-link.js', 'unified-reporting-v1'],
  ['src/reporting/snapshot-cache.js', 'reporting-architecture-v1'],
  ['src/reporting/overview-coverage.js', 'cold-v1-mastery-parallel-v1'],
  ['src/reporting/activity-queries.js', 'adaptive-v3-2c-v1-reporting-architecture-v1-cold-v1-server-summary-v1'],
  ['src/vocabulary/teacher-paging.js', 'bounded-reporting-pages-v1'],
  ['src/vocabulary/merits.js', 'adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2'],
  ['src/vocabulary/student-progress.js', 'adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2'],
  ['src/vocabulary/practice-habits.js', 'adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2'],
  ['src/vocabulary/teacher-app.js', 'adaptive-v3-2c-v1-merit-integrity-v1-unified-reporting-v1-numbered-merits-v2-phase3c-v1'],
  ['src/vocabulary/teacher-views.js', 'adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2'],
  ['src/admin/activity-model.js', 'adaptive-v3-2c-v1-merit-integrity-v1-reporting-architecture-v1-cold-v1-numbered-merits-v2-last-practice-v1-individual-analytics-v1-merit-dates-v1-server-summary-v1'],
  ['src/reporting/vocabulary.js', 'adaptive-v3-2c-v1-merit-integrity-v1-numbered-merits-v2'],
  ['src/admin/fast-merit-snapshot.js', 'merit-notification-revision-v1-merit-integrity-v1-numbered-merits-v2-merit-dates-v1'],
  ['src/admin/activity-data.js', 'merit-notification-revision-v1-merit-integrity-v1-scope-v1-timeout-v1-reporting-architecture-v1-cold-v1-class-teacher-names-v1-numbered-merits-v2-last-practice-v1-individual-analytics-v1-merit-dates-v1-server-summary-v1-individual-detail-v1-mastery-usage-v1'],
  ['src/vocabulary/battles-app.js', 'shared-arena-v1-acceptance-v1'],
  ['src/vocabulary/battles-production.js', 'shared-arena-v2-acceptance-v1'],
  ['src/vocabulary/merit-v3-ui.js', 'merit-v3-intro-v1'],
  ['src/views/home.js', homeVersion],
  ['src/views/student-progress.js', 'chart-alignment-v31-classroom-v1-scope-v1-polish-v1-unified-reporting-v1-reporting-architecture-v1-class-teacher-names-v1-last-practice-v1-individual-analytics-v2-design-v1-premium-ui-v1-uk-date-v1-declutter-v1-stable-filters-v1-mastery-design-v1-info-v1-phase3a-v1-individual-detail-v1-phase3b-v1-ux-v1-phase3c-v2-homework-ux-v1'],
  ['src/reporting/class-intelligence.js','phase3b-v1-ux-v1-phase3c-v1-homework-ux-v1'],
  ['src/reporting/student-intelligence.js','student-analytics-design-v1-premium-ui-v1-uk-date-v1-declutter-v1-stable-filters-v1-phase3a-v1-phase3c-v2'],
  ['src/reporting/lifetime-practice.js', 'last-practice-v1'],
  ['src/reporting/student-progress-overview.js', 'class-teacher-names-v1'],
  ['src/admin/credential-print.js', 'credential-failure-details-v1'],
  ['src/vocabulary/router.js', 'adaptive-v3-2c-v1-xp-ledger-student-unit4-homework-invitation-recovery-v1-compact-shop-preview-layout-v2-active-learning-v2-r3-adaptive-init-r1-performance-r1-invitation-style-v1-adaptive-visual-r1-toolbar-gallery-v1-click-v1-merit-integrity-v1-unified-reporting-v1-exam-v1-numbered-merits-v2-sandbox-v1-skills-v2-portrait-effects-v1-unit-entry-scroll-v1-pathway-alignment-v1-homework-revision-p0-r1-durable-p0-v1-phase3c-targeted-v1'],
  ['src/vocabulary/battle-invitations.js', 'invitation-style-v1'],
  ['src/vocabulary/app.js', 'adaptive-v3-2c-v1-xp-student-ledger-unit4-homework-compact-shop-preview-layout-v2-active-learning-v2-r3-adaptive-init-r1-adaptive-visual-r1-toolbar-gallery-v1-click-v1-merit-integrity-v1-exam-v1-numbered-merits-v2-sandbox-v1-skills-v2-portrait-effects-v1-unit-entry-scroll-v1-pathway-alignment-v1-homework-revision-p0-r1-durable-p0-v1-phase3c-targeted-v1'],
  ['src/vocabulary/adaptive-journey.js', 'adaptive-v3-2c-v1-init-r1-adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1'],
  ['src/vocabulary/views.js', 'unit10-bank-count-v1-adaptive-visual-r1-exam-v1-skills-v2-pathway-alignment-v1-durable-p0-v1'],
  ['src/vocabulary/pathway-question-progress.js', 'adaptive-visual-r1'],
  ['src/vocabulary/engagement-model.js', 'adaptive-v3-2c-v1-unit4-xp-merit-integrity-v1-numbered-merits-v2'],
  ['src/vocabulary/rewards-leaderboard-modal.js', 'player-avatars-v1'],
  ['src/vocabulary/rewards-xp-parity.js', 'xp-student-ledger-v1'],
  ['src/vocabulary/rewards-xp-report.js', 'xp-student-ledger-v1'],
  ['src/vocabulary/cohort-xp-audit-screen.js', 'xp-ledger-v1'],
  // The browser bridge and its static dependencies load even with tracking disabled.
  ['src/vocabulary/active-learning-browser.js', activeLearningRevision],
  ['src/vocabulary/active-learning-adapter.js', activeLearningRevision],
  ['src/tracking/active-learning-transport.js', activeLearningRevision],
  ['src/tracking/durable-timing-outbox.js', activeLearningRevision],
  ['src/tracking/active-learning-clock.js', null],
  ['src/vocabulary/graphics-boot.js', null],
  ['src/vocabulary/graphics-runtime.js', null],
  ['src/vocabulary/unit-photos.js', null],
  ['src/vocabulary/graphics-registry.js', null],
  ['src/vocabulary/graphics-delivery.js', null],
  ['src/vocabulary/graphics-manifest.js', null],
  ['src/vocabulary/games/games-data.js', null],
  ['src/vocabulary/games/games-data-unit-11.js', null],
  ['src/vocabulary/games/games-data-unit-12.js', null],
  ['src/vocabulary/games/games-data-unit-13.js', null],
  ['src/vocabulary/games/games-data-unit-14.js', null],
  ['src/vocabulary/unit-themes.js', null]
]);
const edgeOnly = 'src/vocabulary/merit-atomic-evaluation.js';
const operatorOnly = 'src/vocabulary/merit-recalibration.js';
const meritV3OperatorOnly = 'src/vocabulary/merit-v3-accounting.js';
const lazyVocabularyUsage = 'src/vocabulary/staff-usage.js';
const lazyHomework = 'src/homework/centre.js';
const lazyTargetedPractice = 'src/reporting/targeted-practice.js';
const lazyStudentNotifications = 'src/homework/student-notifications.js';
const lazyEquippedIdentity = 'src/vocabulary/rewards-equipped-home.js';
const lazyRewardsSandbox = 'src/vocabulary/rewards-sandbox-view.js';
const homeworkReference = 'src/reporting/homework-progress.js';
// Separate HTML entries own these modules. A source diff alone does not make them startup dependencies.
const separateEntryModules = path => path.startsWith('src/demo/') || [
  'src/writing/ui/review-home-20261125.js',
  'src/writing/ui/studio-20261125.js'
].includes(path);
// These reporting and ingestion helpers have no import from the shared startup graph.
// These feature-specific dependencies must remain absent until the user opens their workspace.
const assessmentAndReviewOffStartup = [
  'src/assessor/email-feedback.js', 'src/assessor/essay-feedback.js', 'src/assessor/review-feedback.js',
  'src/assessor/student-client.js', 'src/assessor/student-feedback.js', 'src/assessor/student-privacy-notice.js', 'src/assessor/writing-app-adapters.js',
  'src/writing/teacher-workspace.js', 'src/writing/annotations.js', 'src/writing/formative-feedback.js', 'src/admin/writing-workflow-sandbox.js', 'src/writing/retained-review.js', 'src/writing/staff-notifications.js', 'src/writing/student-history.js',
  'src/admin/sandbox-daily-review.js', 'src/assessment/assessment.css', 'src/assessment/sandbox.js',
  'src/assessment/session.js', 'src/assessment/staff-centre.js', 'src/assessment/student-centre.js',
  // These are reached only from the lazy assessment/homework workspace or standalone studio entry.
  'src/assessment/impact-evidence.js', 'src/email-writing/router.js', 'src/homework/studio-assignment.js',
  'src/homework/practice-marks.js', 'src/writing/exam-task.js', 'src/writing/task-presentation.js',
  'src/homework/writing.js', 'src/tracking/essay-writing-wrapper.js', 'src/writing/first-draft-evidence.js',
  'src/assessment/student-view.js', 'src/assessment/teacher-view.js', 'src/assessment/writing-sandbox.js',
  'src/reporting/vocabulary-retention-report.js', 'src/reporting/retention-intelligence.js', 'src/vocabulary/daily-review-session.js',
  'src/vocabulary/daily-review-view.js', 'src/vocabulary/ngsl-teacher-results.js', 'src/vocabulary/ngsl-teacher-report-polished.js'
];
const activeLearningOffStartup = [
  'src/reporting/active-learning-v2-coverage.js',
  'src/tracking/active-learning-ingestion.js',
  'src/tracking/active-learning-union.js',
  'src/tracking/timing-ingestion-contract.js'
];
function pathsAt(base) {
  return execFileSync('git', ['diff', '--name-only', base, '--', 'src', ...entryPoints], {
    cwd: root, encoding: 'utf8'
  }).trim().split('\n').filter(Boolean);
}
const adaptiveModules = new Set(pathsAt(currentProduction));
function releaseFiles(base) {
  const changed = pathsAt(base);
  const priorFiles = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', base], {
    cwd: root, encoding: 'utf8'
  }).trim().split('\n'));
  const previous = new Map(changed.filter(path => priorFiles.has(path)).map(path => [
    path, execFileSync('git', ['show', base + ':' + path], { cwd: root })
  ]));
  return { changed, previous };
}

for (const [label, previousRelease, priorHubVersion] of [
  ['pre-Meaning', base, null],
  ['pre-Classes', 'c75daed884bd17aa70a614b8ff731e2af3e73f6f', version],
  ['pre-merit-popup', classesProduction, 'classes-navigation-v1'],
  ['pre-merit-batch', '93fdbb3a208c8b3c4ccb72bb2e20f2dbaed29cf9', 'merit-popup-clear-all-v1'],
  ['pre-adaptive', currentProduction, 'merit-popup-batch-v1'],
  ['pre-Home cache correction', 'a803c3f111032c940c9cd82cf1db7c6fb226fb6b', adaptiveVersion],
  ['pre-startup recovery', 'd5649775d77cfddb29cbadcc117fa0426d45abef', 'home-merits-ci-cache-v1'],
  ['pre-conditional merits', '0698fa4f96682a3e31d786e7284899b86d9de975', 'battle-invitations-release-v1-homework-art-v1-merit-recovery-v1-invitation-recovery-v1']
]) {
  test(`cold and returning browsers upgrade from ${label}`, async t => {
    const { changed, previous } = releaseFiles(previousRelease);

    let oldRelease = true;
    let deployedBaseline = null;
    const requests = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname.slice(1);
      requests.push(url.pathname + url.search);
      if (path === 'fixture.html') {
        res.writeHead(200, { 'content-type':'text/html', 'cache-control':'no-store' });
        return res.end('<!doctype html><title>Cache verification without app roots</title>');
      }
      try {
        const file = resolve(root, path);
        if (!file.startsWith(root + sep)) return res.writeHead(404).end();
        const body = (oldRelease && previous.get(path)) || deployedBaseline?.get(path) || readFileSync(file);
        const script = path.endsWith('.js');
        res.writeHead(200, {
          'content-type': script ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html',
          'cache-control': script && url.search ? 'public, max-age=86400, immutable' : 'no-store'
        });
        res.end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const origin = `http://127.0.0.1:${server.address().port}`;

    async function load(page) {
      await page.goto(origin + '/fixture.html');
      return page.evaluate(async ({ directory, entryPoints }) => {
        const hub = await (await fetch('/' + entryPoints[0])).text();
        const vocabulary = await (await fetch('/' + entryPoints[1])).text();
        const hubEntry = hub.match(/src="(src\/app\.js\?[^"]+)"/)[1];
        const router = vocabulary.match(/src="(src\/vocabulary\/router\.js\?[^"]+)"/)[1];
        const routerSource = await (await fetch('/' + router)).text();
        const routes = Array.from(new Set([...routerSource.matchAll(
          /import\('\.?\/(app\.js\?[^']+|teacher-app\.js\?[^']+)'\)/g
        )].map(match => directory + match[1])));
        if (routes.length !== 2) throw new Error('Expected one student module and one teacher module');
        const credentialEntry = hub.match(/src="(src\/admin\/credential-print\.js(?:\?[^"]+)?)"/)?.[1];
        const arena = await (await fetch('/'+entryPoints[2])).text();
        const arenaEntry = arena.match(/src="(src\/vocabulary\/(?:battles-production|battles-app)\.js\?[^"]+)"/)?.[1];
        const scripts = [hubEntry, router, credentialEntry, arenaEntry].filter(Boolean).map(path => '/' + path);
        const pathwayProgress = vocabulary.match(/src="(src\/vocabulary\/pathway-question-progress\.js(?:\?[^"]+)?)"/)?.[1];
        if (pathwayProgress) scripts.push('/' + pathwayProgress);
        const graphicsBoot = vocabulary.match(/src="(src\/vocabulary\/graphics-boot\.js(?:\?[^\"]+)?)"/)?.[1];
        if (graphicsBoot) scripts.push('/' + graphicsBoot);
        const cohort = routerSource.match(/import\('\.\/(cohort-xp-audit-screen\.js\?[^']+)'\)/)?.[1];
        if (cohort) scripts.push(directory + cohort);
        const invitations = routerSource.match(/import\('\.\/(battle-invitations\.js\?[^']+)'\)/)?.[1];
        if (invitations) scripts.push(directory + invitations);
        const student = routes.find(path=>path.startsWith(directory+'app.js?'));
        const studentSource = await (await fetch(student)).text();
        for (const match of studentSource.matchAll(/import\('\.\/(rewards-xp-(?:parity|report)\.js\?[^']+)'\)/g))
          scripts.push(directory + match[1]);
        await Promise.all([...scripts, ...routes].map(path => import(path)));
        return performance.getEntriesByType('resource').map(entry => new URL(entry.name))
          .filter(url => url.pathname.startsWith('/src/'))
          .map(url => url.pathname + url.search);
      }, { directory, entryPoints });
    }

    const warm = await browser.newPage();
    const before = await load(warm);
    const priorBuilderVersion = priorHubVersion ? version : 'meaning-recognise-v1';
    assert.ok(before.includes(directory + 'foundational-activity-builder.js?v=' + priorBuilderVersion));
    if (priorHubVersion) assert.ok(before.includes('/src/app.js?v=' + priorHubVersion));
    assert.ok(requests.some(url => url.startsWith(directory + 'question-quality-gate.js')));
    oldRelease = false;

    const requestCount = requests.length;
    const moduleDiscrepancies = [];
    for (const [label, page] of [['returning', warm], ['fresh', await browser.newPage()]]) {
      const hits = await load(page);
      assert.ok(!hits.some(url => [lazyHomework, lazyTargetedPractice, lazyStudentNotifications, homeworkReference].some(path => url.startsWith('/' + path))), 'Homework stays off the startup path');
      for (const path of [...activeLearningOffStartup, ...assessmentAndReviewOffStartup]) {
        assert.ok(!hits.some(url => url.split('?')[0] === '/' + path), `${label}: ${path} stays off the startup path`);
      }
      assert.equal(await page.evaluate(async revision => {
        const bridge = await import(`/src/vocabulary/active-learning-browser.js?v=${revision}`);
        return bridge.VOCABULARY_ACTIVE_TIME_V2_ENABLED;
      }, activeLearningRevision), false, `${label}: Active Learning Time V2 stays disabled`);
      const homeworkRevision = await page.evaluate(async revision => {
        const url = `/src/app.js?v=${revision}`;
        const entry = await (await fetch(url)).text();
        return entry.match(/import\('\.\/(homework\/centre\.js\?[^']+)'\)/)?.[1];
      }, hubVersion);
      assert.equal(homeworkRevision, lazyHomework.slice(4) + '?v=homework-student-polish-v1-experience-v2-artwork-v2-finish-v1-multiclass-v1-recipient-picker-v1-picker-polish-v1-composer-layout-v1-task-first-v1-individual-analytics-v2-editor-v1-homework-revision-p0-r1-differentiated-v1-phase3c-v2-homework-ux-v1-targeted-composer-v2');
      assert.ok(!hits.some(url=>['/src/admin/sandbox-shop.js','/src/admin/sandbox-student-data.js'].some(path=>url.startsWith(path))), 'Admin sandbox stays off the shared startup path');
      assert.ok(!hits.some(url => url.split('?')[0] === '/' + lazyRewardsSandbox), 'Student rewards sandbox stays off the shared startup path');
      assert.ok(!hits.some(url=>url.split('?')[0]==='/'+lazyVocabularyUsage),'Vocabulary Usage stays off shared startup');
      assert.ok(!hits.some(url=>url==='/'+lazyEquippedIdentity+'?v=player-avatars-v1-portrait-effects-v1'),'Vocabulary equipped identity remains lazy; arena imports its own shared renderer');
      const portraitRevision=await page.evaluate(async revision=>{
        const entry=await (await fetch('/src/vocabulary/app.js?v='+revision)).text();
        return entry.match(/import\('\.\/(rewards-equipped-home\.js\?[^']+)'\)/)?.[1];
      },releaseModules.get('src/vocabulary/app.js'));
      assert.equal(portraitRevision,'rewards-equipped-home.js?v=player-avatars-v1-portrait-effects-v1');
      const usageRevision=await page.evaluate(async revision=>{
        const entry=await (await fetch('/src/app.js?v='+revision)).text();
        return entry.match(/import\('\.\/(vocabulary\/staff-usage\.js\?[^']+)'\)/)?.[1];
      },hubVersion);
      assert.equal(usageRevision,'vocabulary/staff-usage.js?v=unified-reporting-v1-window-v1-spotlight-v1-architecture-v1-calendar-v1-parallel-v1');
      assert.ok(!hits.some(url => [operatorOnly,meritV3OperatorOnly].some(path=>url.split('?')[0] === '/' + path)), 'Merit migration code stays off browser startup');
      assert.ok(!hits.some(url => separateEntryModules(url.split('?')[0].slice(1))), 'Public demo and Review Academy stay off shared startup');
      const modules = new Set([...changed, ...releaseModules.keys(), 'src/vocabulary/foundational-activity-builder.js', 'src/vocabulary/question-quality-gate.js']);
      for (const path of [...modules].filter(path => path.startsWith('src/') && !separateEntryModules(path) && ![edgeOnly, operatorOnly, meritV3OperatorOnly, lazyHomework, lazyTargetedPractice, lazyStudentNotifications, homeworkReference, 'src/admin/sandbox-shop.js', 'src/admin/sandbox-student-data.js', lazyRewardsSandbox, lazyVocabularyUsage, ...activeLearningOffStartup, ...assessmentAndReviewOffStartup].includes(path))) {
        const revision = releaseModules.has(path) ? releaseModules.get(path) : adaptiveModules.has(path) ? adaptiveVersion : version;
        const expected = '/' + path + (revision ? '?v=' + revision : '');
        // The old cached vocabulary entry can still import its read-only paging helper.
        // The new reporting graph must use the bounded helper, and a fresh browser
        // must never fetch the legacy alias. Neither is on the aggregate RPC path.
        const legacyPagingAlias = path === 'src/vocabulary/teacher-paging.js' && label === 'returning' &&
          ['a803c3f111032c940c9cd82cf1db7c6fb226fb6b','d5649775d77cfddb29cbadcc117fa0426d45abef','0698fa4f96682a3e31d786e7284899b86d9de975'].includes(previousRelease);
        const expectedUrls = legacyPagingAlias ? [expected, '/src/vocabulary/teacher-paging.js?v=adaptive-v3-2c-v1'] : path === 'src/vocabulary/data.js' ? [expected, '/src/vocabulary/data.js?v=adaptive-v3-2c-v1'] : path === 'src/vocabulary/rewards-equipped-home.js' ? ['/src/vocabulary/rewards-equipped-home.js'] : path === 'src/vocabulary/engagement-model.js'
          ? [expected, '/' + path + '?v=' + adaptiveVersion + '-merit-integrity-v1-numbered-merits-v2']
          : path === 'src/vocabulary/views.js' ? [expected, '/' + path]
          : path === 'src/vocabulary/mission-cache.js' ? [expected, '/' + path] : [expected];
        const actualUrls = [...new Set(hits.filter(url => url.split('?')[0] === '/' + path))].sort();
        try {
          assert.deepEqual(actualUrls, expectedUrls.sort(), `${label}: ${path}`);
        } catch (error) {
          if (error.code !== 'ERR_ASSERTION') throw error;
          moduleDiscrepancies.push(`${label}: ${path}\n  expected: ${JSON.stringify(expectedUrls)}\n  actual:   ${JSON.stringify(actualUrls)}`);
        }
      }
    }
    assert.equal(moduleDiscrepancies.length, 0, `Module cache discrepancies (${moduleDiscrepancies.length}):\n${moduleDiscrepancies.join('\n')}`);
    assert.ok(requests.includes(directory + 'question-quality-gate.js?v=' + version));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=' + version));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=classes-navigation-v1'));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=merit-popup-clear-all-v1'));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=merit-popup-batch-v1'));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=' + adaptiveVersion));
    assert.ok(!requests.slice(requestCount).includes('/src/app.js?v=home-merits-ci-cache-v1'));
    if (previousRelease === currentProduction) {
      // These dependencies are intentionally absent from the common startup graph.
      // Verify their actual unversioned imports on feature entry, not a fabricated adaptive alias.
      const features = await browser.newPage();
      await features.goto(origin + '/fixture.html');
      const featureHits = await features.evaluate(async () => {
        await Promise.all([
          import('/src/assessor/student-feedback.js'),
          import('/src/homework/centre.js'),
          import('/src/writing/task-presentation.js')
        ]);
        return performance.getEntriesByType('resource').map(entry => {
          const url = new URL(entry.name);
          return url.pathname + url.search;
        });
      });
      for (const path of ['src/assessor/student-privacy-notice.js', 'src/homework/practice-marks.js', 'src/writing/exam-task.js', 'src/writing/task-presentation.js']) {
        assert.deepEqual([...new Set(featureHits.filter(url => url.split('?')[0] === '/' + path))], ['/' + path], path + ' loads with its feature');
      }
      await features.close();
      // Reproduce against the production source immediately preceding PR #998.
      // Same loader, actual browser, unchanged lazy owners; no real accounts.
      deployedBaseline = releaseFiles('b1f2d7814a6b762e1cfce9c3ef65cd97cc663ef5').previous;
      const production = await browser.newPage();
      const productionHits = await load(production);
      for (const path of ['src/assessor/student-privacy-notice.js', 'src/homework/practice-marks.js', 'src/writing/exam-task.js', 'src/writing/task-presentation.js']) {
        assert.ok(!productionHits.some(url => url.split('?')[0] === '/' + path), 'Deployed baseline also defers ' + path);
      }
      console.log('Verified deployed baseline and candidate both defer all four feature modules');
      await production.close();
      deployedBaseline = null;
      await exerciseMeritPopup(warm, origin);
      await exerciseMeritPopup(warm, origin, true);
      await exerciseAdaptiveStudent(warm, origin);
    }
  });
}

// Actual HTML parser and the authenticated router must leave staff-only links
// inert on student startup, then restore them in their original cascade order.
test('staff stylesheet templates are inert until restored', async t => {
  const requests=[];
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    requests.push(path);
    if(path==='/fixture.html'){
      const html=readFileSync(resolve(root,'vocabulary.html'),'utf8')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
      res.writeHead(200,{'content-type':'text/html'});res.end(html);return;
    }
    if(path.endsWith('.css')){res.writeHead(200,{'content-type':'text/css'});res.end('/* fixture */');return;}
    res.writeHead(404);res.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections();}));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/fixture.html');
  const deferred=await page.evaluate(()=>[...document.querySelectorAll('template[data-vocab-staff-style]')].map(t=>t.content.firstElementChild.getAttribute('href')));
  assert.equal(deferred.length,7);
  assert.equal(await page.locator('link[rel=stylesheet]').count(),77);
  for(const url of deferred)assert.ok(!requests.includes('/'+url.split('?')[0]),url+' absent from startup');
  const router=readFileSync(resolve(root,'src/vocabulary/router.js'),'utf8');
  const start=router.indexOf("    if (profile.role === 'teacher' || profile.role === 'admin') {");
  const end=router.indexOf('    const diagnosticWalkthroughRequested',start);
  assert.ok(start>=0&&end>start);
  await page.evaluate(async source=>{
    await new Function('profile','return (async()=>{'+source+'})()')({role:'teacher'});
  },router.slice(start,end));
  assert.equal(await page.locator('template[data-vocab-staff-style]').count(),0);
  assert.equal(await page.locator('link[rel=stylesheet]').count(),84);
  for(const url of deferred)assert.ok(requests.includes('/'+url.split('?')[0]),url+' loaded for staff');
});

async function exerciseMeritPopup(page, origin, numbered = false, geometryOnly = false) {
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin + '/fixture.html');
  await page.evaluate(async ({url,numbered}) => {
    const {bootApp} = await import(url);
    const root = document.createElement('main');
    root.id = 'app';
    const layout = document.createElement('link');
    layout.rel = 'stylesheet';
    layout.href = '/home-skills.css';
    document.head.append(layout);
    document.body.append(root);
    const profile = {id:'teacher', role:'teacher', active:true, display_name:'Test Teacher'};
    const students = [
      {id:'student-a',display_name:'Amina',class_name:'Class 1'},
      {id:'student-b',display_name:'Ben',class_name:'Class 1'},
      {id:'student-c',display_name:'Chen',class_name:'Class 2'}
    ];
    const missions = students.flatMap(({id}) => ['recognise','match','apply'].map(pathway_stage => ({
      student_id:id, unit_number:1, pathway_id:'meaning', pathway_stage,
      mission_kind:'pathway', outcome:'pass', completed_at:'2026-11-29T00:00:00Z'
    })));
    const awards = [];
    const pending = new Map(students.map(({id})=>[id,[17]]));
    const calls = {auth:0,writes:[],complete:null,addNewMerit() {
      pending.get('student-a').push(18);
      for (const pathway_stage of ['recognise','match','apply','recall','mastery']) {
        missions.push({...missions[0],unit_number:2,pathway_stage});
      }
    }};
    window.meritBatch = calls;
    await bootApp({
      auth:{getUser:async () => {calls.auth++;return {data:{user:{id:'teacher'}}};}},
      from(table) {
        if (table==='profiles') return {select:()=>({eq:()=>({single:async()=>({data:profile})})})};
        if (table==='apps') return {select:()=>({order:async()=>({data:[]})})};
        throw new Error('Unexpected table: ' + table);
      },
      functions:{invoke:(name,{body})=>new Promise(resolve=>{
        if (name!=='vocabulary-merit-atomic' || body.expectedActorId!=='teacher') throw new Error('Unexpected merit request');
        calls.writes.push(body.entries);
        calls.complete = error => {
          if (!error) awards.push(...body.entries.map(e=>({student_id:e.studentId,merit_number:e.number})));
          resolve({error,data:{ok:!error,recordedCount:body.entries.length}});
        };
      })},
      rpc:name => {
        if (name==='teacher_homework_updates') return {data:{count:0,rows:[]}};
        if (name==='pending_writing_for_staff') return {range:async()=>({data:[]})};
        if (numbered && name==='read_conditional_merit_inputs') return {data:{state:'numbered',
          numbered:{assignedClassCount:2,students:students.map(s=>({studentId:s.id,displayName:s.display_name,
            className:s.class_name,pendingNumbers:pending.get(s.id).filter(number=>
              !awards.some(a=>a.student_id===s.id&&a.merit_number===number))}))}}};
        if (name==='read_conditional_merit_inputs') return {error:{code:'PGRST202'}};
        if (name!=='read_fast_merit_inputs') throw new Error('Unexpected RPC: ' + name);
        return {data:{state:'ready',version:'canonical-readiness-v1',coverage:{},inputs:{
          students,missions,awards,mastery:[],occurrences:[],assignedClassCount:2
        }}};
      }
    });
  }, {url:'/src/app.js?v=' + hubVersion,numbered});

  const dialog = page.locator('[data-merit-dialog]');
  const clear = dialog.locator('[data-student-id="student-a"]');
  const all = dialog.locator('[data-action="merit-popup-clear-all"]');
  const badge = page.locator('#app [data-merit-bell]');
  const calls = () => page.evaluate(() => ({auth:window.meritBatch.auth,writes:window.meritBatch.writes}));
  const awaitWrites = n => page.waitForFunction(n => window.meritBatch.writes.length===n,n);
  const count = n => page.waitForFunction(n => document.querySelector('#app .home-merit-bell__count')?.textContent===String(n),n);
  const row = (studentId,number) => ({studentId,number});

  await clear.waitFor();
  await page.waitForFunction(() => {
    const row = document.querySelector('[data-student-id="student-a"]')?.closest('li');
    return row && getComputedStyle(row).gridTemplateColumns.split(' ').length === 3;
  });
  await count(3);
  // The deployed notification dialog separates the title, merits heading and count.
  assert.equal(await dialog.getByRole('heading',{level:2}).innerText(),'Notifications');
  assert.equal(await dialog.locator('[data-merit-notification-section] h3').innerText(),'Merits awaiting award');
  assert.equal(await dialog.locator('.merit-dialog__summary').innerText(),'3 merits ready to award');
  const desktopBounds = await dialog.boundingBox();
  assert.ok(desktopBounds.width <= 1000 && desktopBounds.width >= 700);
  await page.setViewportSize({width:768,height:600});
  const tabletBounds = await dialog.boundingBox();
  assert.ok(tabletBounds.x >= 0 && tabletBounds.x + tabletBounds.width <= 768);
  const initial = await calls();
  const clearBounds = await clear.boundingBox();
  const dialogBefore = await dialog.boundingBox();
  await clear.click();
  await awaitWrites(1);
  assert.equal(await clear.getAttribute('aria-busy'),'true');
  assert.equal(await clear.innerText(),'Mark awarded');
  const busyBounds = await clear.boundingBox();
  const dialogBusy = await dialog.boundingBox();
  // The visible confirmation status expands the already-deployed centred dialog.
  // Its absolute Y changes by design, but the spinner must not resize or move the
  // button within the dialog. Compare the exact displacement to production too.
  assert.equal(await dialog.locator('[data-merit-clear-status]').innerText(),'Confirming merits…');
  assert.deepEqual({width:busyBounds.width,height:busyBounds.height},{width:clearBounds.width,height:clearBounds.height});
  const geometry = {buttonX:busyBounds.x-clearBounds.x,buttonY:busyBounds.y-clearBounds.y,
    dialogX:dialogBusy.x-dialogBefore.x,dialogY:dialogBusy.y-dialogBefore.y,
    dialogWidth:dialogBusy.width-dialogBefore.width,dialogHeight:dialogBusy.height-dialogBefore.height};
  assert.equal(geometry.buttonX,geometry.dialogX,'Busy button horizontal position within dialog unchanged');
  assert.equal(geometry.buttonY,geometry.dialogY,'Busy button vertical position within dialog unchanged');
  assert.equal(geometry.dialogWidth,0,'Dialog width unchanged');
  assert.equal(geometry.dialogHeight,0,'Fixed centre stays stable when confirmation status appears');
  console.log('MERIT_BUSY_GEOMETRY '+JSON.stringify({baseline:geometryOnly,numbered,...geometry}));
  assert.equal(await clear.isDisabled(),true);
  await clear.evaluate(button => button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.deepEqual(await calls(),{auth:initial.auth,writes:[[row('student-a',numbered?17:1)]]});
  if (geometryOnly) {
    await page.evaluate(() => window.meritBatch.complete(null));
    await count(2);
    return geometry;
  }
  await page.evaluate(() => {window.meritBatch.addNewMerit();window.meritBatch.complete(null);});
  await count(2);
  assert.equal(await clear.count(),0);
  await dialog.locator('[data-merit-dismiss]').click();
  await count(3);
  await badge.click();
  assert.equal(await clear.getAttribute('data-merit-numbers'),numbered?'[18]':'[2]');
  assert.deepEqual(await dialog.locator('.merit-dialog__class-heading span').allTextContents(),['2 merits','1 merit']);
  assert.ok(await badge.isVisible());

  const acceptDialog = d => d.accept();
  page.on('dialog', acceptDialog);
  const expectedBulk = [row('student-a',numbered?18:2),row('student-b',numbered?17:1),row('student-c',numbered?17:1)];
  await all.click();
  await awaitWrites(2);
  assert.equal(await all.getAttribute('aria-busy'),'true');
  assert.match(await all.innerText(),/^Mark all awarded/);
  await all.evaluate(button => button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.deepEqual((await calls()).writes[1],expectedBulk);
  await page.evaluate(() => window.meritBatch.complete({message:'Synthetic failure'}));
  await page.getByText('Merits could not be confirmed. Please retry.').waitFor();
  await count(3);

  await all.click();
  await awaitWrites(3);
  assert.deepEqual(await calls(),{auth:initial.auth,writes:[[row('student-a',numbered?17:1)],expectedBulk,expectedBulk]});
  await page.evaluate(() => window.meritBatch.complete(null));
  await page.waitForFunction(() => !document.querySelector('#app .home-merit-bell__count'));
  assert.equal(await dialog.locator('.merit-dialog__class-heading').count(),0);
  page.off('dialog', acceptDialog);
  return geometry;
}

async function exerciseAdaptiveStudent(page, origin) {
  let stage = 'recall';
  let recorded = [];
  let interruptFirst = true;
  let firstAttemptId;
  let signalFirst;
  const firstSubmission = new Promise(resolve => { signalFirst=resolve; });
  const attempts = [];
  await page.exposeFunction('fixtureAdaptiveAction', (action,fields) => {
    if (action === 'settle') {
      assert.equal(fields.stage,stage);
      assert.equal(recorded.length,10);
      if (stage === 'mastery') return {ok:true,nextAction:'set_completed'};
      recorded = [];
      stage = 'mastery';
      return {ok:true,nextAction:'start_mastery'};
    }
    return {ok:true,route:'accelerated',challengeId:'synthetic-challenge',stage,committedAttempts:recorded,
      questions:Array.from({length:10},(_,i)=>({
        questionId:stage+i,occurrenceId:'target'+i,prompt:'Type the word for target '+(i+1),
        questionFamily:stage==='recall'?'type_word_from_definition':'gloss_in_context_type',
        contentSource:stage==='recall'?'item':'context',contextId:stage==='recall'?null:'context'+i
      })).slice(recorded.length)};
  });
  await page.exposeFunction('fixtureAdaptiveAttempt', payload => {
    firstAttemptId ??= payload.attemptId;
    signalFirst();
    if (interruptFirst) return new Promise(()=>{});
    attempts.push(payload);
    recorded.push({questionId:payload.adaptiveQuestionId,correct:true,assisted:false});
    return {ok:true,correct:true};
  });

  const mount = async () => {
    await page.goto(origin + '/fixture.html');
    await page.evaluate(async url => {
      const {createAdaptiveJourney}=await import(url);
      const journey=createAdaptiveJourney({
        root:document.body,storage:localStorage,userId:'synthetic-student',pathway:'meaning',setNumber:1,
        client:{functions:{invoke:async (_name,{body})=>({data:await window.fixtureAdaptiveAction(body.action,body)})}},
        submit:payload=>window.fixtureAdaptiveAttempt(payload),
        onExit:()=>{},
        onComplete:outcome=>{document.body.textContent=outcome;}
      });
      await journey.start();
    }, '/src/vocabulary/adaptive-journey.js?v=' + releaseModules.get('src/vocabulary/adaptive-journey.js'));
  };

  await mount();
  const progress=page.locator('[data-challenge-progress]');
  const answer=page.getByRole('textbox',{name:'Type your answer'});
  const submit=page.getByRole('button',{name:'Check answer'});
  await answer.fill('word1');
  await submit.click();
  await page.waitForFunction(()=>Boolean(localStorage.getItem('vocabulary-adaptive:v1:synthetic-student:meaning:1')));
  await firstSubmission;
  assert.ok(firstAttemptId);
  interruptFirst=false;
  await mount();
  await progress.getByText('Recall · 2 of 10 · Set 1').waitFor();
  assert.equal(attempts[0].attemptId,firstAttemptId);
  for (const phase of ['Recall','Mastery']) {
    for (let i=phase==='Recall'?2:1;i<=10;i++) {
      await progress.getByText(`${phase} · ${i} of 10 · Set 1`).waitFor();
      await answer.fill('word'+i);
      await submit.click();
    }
  }
  await page.getByText('mastered',{exact:true}).waitFor();
  assert.equal(attempts.length,20);
  assert.equal(new Set(attempts.map(p=>p.adaptiveQuestionId)).size,20);
}

