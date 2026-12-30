// Independent post-publication production verification for immutable GitHub Pages releases.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASE_REF_RE = /(?:\.\/)?releases\/([a-f0-9]{24})\//g;
const META_RELEASE_RE = /<meta\s+name="hub-release"\s+content="([a-f0-9]{24})"/i;

export const DEFAULT_ENTRY_PAGES = Object.freeze([
  'index.html',
  'vocabulary.html',
  'microsoft-sign-in.html',
  'demo.html',
  'admin-sandbox.html'
]);

export const DEFAULT_REQUIRED_ASSETS = Object.freeze([
  'src/app.js',
  'styles.css',
  'src/homework/centre.js',
  'src/vocabulary/app.js'
]);

async function fetchText(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { 'Cache-Control': 'no-cache' } });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

export async function verifyProductionOnce({
  baseUrl,
  expectedVersion,
  expectedSourceSha = null,
  expectedPreviousVersion = null,
  entryPages = DEFAULT_ENTRY_PAGES,
  requiredAssets = DEFAULT_REQUIRED_ASSETS,
  fetchImpl = globalThis.fetch
}) {
  const base = baseUrl.replace(/\/+$/, '') + '/';
  const bust = `verify=${Date.now()}`;
  const errors = [];
  const checks = {};

  // 1. Root release.json availability & expected metadata
  const manifestRes = await fetchText(fetchImpl, `${base}release.json?${bust}`);
  if (!manifestRes.ok) {
    return { ok: false, errors: [`Root release.json unavailable (HTTP ${manifestRes.status})`], checks };
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestRes.text);
  } catch (err) {
    return { ok: false, errors: [`Root release.json is not valid JSON: ${err.message}`], checks };
  }
  checks.rootManifest = { version: manifest.version, sourceCommitSha: manifest.sourceCommitSha ?? null, retained: manifest.retained };

  if (manifest.version !== expectedVersion) {
    errors.push(`Expected live version ${expectedVersion}, got ${manifest.version}`);
  }
  if (expectedSourceSha && manifest.sourceCommitSha !== expectedSourceSha) {
    errors.push(`Expected live sourceCommitSha ${expectedSourceSha}, got ${manifest.sourceCommitSha ?? 'missing'}`);
  }
  if (!Array.isArray(manifest.entryPages) || !manifest.entryPages.includes('index.html')) {
    errors.push('Root release.json entryPages is missing index.html');
  }
  if (expectedPreviousVersion && expectedPreviousVersion !== expectedVersion) {
    if (!Array.isArray(manifest.retained) || !manifest.retained.includes(expectedPreviousVersion)) {
      errors.push(`Expected retained previous release ${expectedPreviousVersion} in manifest.retained`);
    }
  }

  // 2. Versioned release manifest consistency
  const innerRes = await fetchText(fetchImpl, `${base}releases/${expectedVersion}/release.json?${bust}`);
  if (!innerRes.ok) {
    errors.push(`Versioned manifest releases/${expectedVersion}/release.json unavailable (HTTP ${innerRes.status})`);
  } else {
    try {
      const inner = JSON.parse(innerRes.text);
      if (inner.version !== expectedVersion) errors.push(`Versioned manifest version mismatch: ${inner.version}`);
      if (expectedSourceSha && inner.sourceCommitSha !== expectedSourceSha) {
        errors.push(`Versioned manifest sourceCommitSha mismatch: ${inner.sourceCommitSha ?? 'missing'}`);
      }
      if (!inner.files || typeof inner.files !== 'object' || !inner.files['src/app.js']) {
        errors.push('Versioned manifest files map is missing src/app.js');
      }
      checks.versionedManifest = { ok: true, fileCount: Object.keys(inner.files || {}).length };
    } catch (err) {
      errors.push(`Versioned manifest is not valid JSON: ${err.message}`);
    }
  }

  // 3. Entry pages: availability, meta hub-release, auth entry points, and ZERO mixed-release assets
  checks.entryPages = {};
  for (const page of entryPages) {
    const res = await fetchText(fetchImpl, `${base}${page}?${bust}`);
    if (!res.ok) {
      errors.push(`Entry page ${page} unavailable (HTTP ${res.status})`);
      continue;
    }
    const metaMatch = res.text.match(META_RELEASE_RE);
    if (!metaMatch || metaMatch[1] !== expectedVersion) {
      errors.push(`Entry page ${page} hub-release meta mismatch: expected ${expectedVersion}, got ${metaMatch?.[1] ?? 'missing'}`);
    }
    const referencedVersions = new Set([...res.text.matchAll(RELEASE_REF_RE)].map(m => m[1]));
    if (referencedVersions.size === 0) {
      errors.push(`Entry page ${page} references no immutable release assets`);
    }
    for (const refVersion of referencedVersions) {
      if (refVersion !== expectedVersion) {
        errors.push(`Mixed-release assets detected on ${page}: references ${refVersion} instead of ${expectedVersion}`);
      }
    }
    if (page === 'index.html' && !/HubReleaseAwareness|hub-release/i.test(res.text)) {
      errors.push('index.html is missing release-awareness bootstrap');
    }
    if (page === 'microsoft-sign-in.html' && !/microsoft|sign-?in/i.test(res.text)) {
      errors.push('microsoft-sign-in.html is missing authentication entry content');
    }
    checks.entryPages[page] = { status: res.status, referencedVersions: [...referencedVersions] };
  }

  // 4. Required immutable JS and CSS assets
  checks.requiredAssets = {};
  for (const asset of requiredAssets) {
    const res = await fetchText(fetchImpl, `${base}releases/${expectedVersion}/${asset}`);
    if (!res.ok || res.text.trim().length === 0) {
      errors.push(`Required asset releases/${expectedVersion}/${asset} unavailable or empty (HTTP ${res.status})`);
    } else {
      checks.requiredAssets[asset] = { status: res.status, bytes: res.text.length };
    }
  }

  // 5. Previous retained release availability (for rollback / in-flight tabs)
  if (expectedPreviousVersion && expectedPreviousVersion !== expectedVersion) {
    const prevManifest = await fetchText(fetchImpl, `${base}releases/${expectedPreviousVersion}/release.json`);
    const prevApp = await fetchText(fetchImpl, `${base}releases/${expectedPreviousVersion}/src/app.js`);
    if (!prevManifest.ok) errors.push(`Retained previous manifest releases/${expectedPreviousVersion}/release.json unavailable (HTTP ${prevManifest.status})`);
    if (!prevApp.ok) errors.push(`Retained previous asset releases/${expectedPreviousVersion}/src/app.js unavailable (HTTP ${prevApp.status})`);
    checks.previousRelease = { version: expectedPreviousVersion, manifestStatus: prevManifest.status, appStatus: prevApp.status };
  }

  return { ok: errors.length === 0, errors, checks };
}

export async function verifyProductionWithRetries(options) {
  const maxAttempts = Number(options.maxAttempts ?? 15);
  const delayMs = Number(options.delayMs ?? 10000);
  const sleep = options.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));

  let lastResult = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    lastResult = await verifyProductionOnce(options);
    if (lastResult.ok) {
      return { ...lastResult, attempts: attempt };
    }
    if (attempt < maxAttempts) {
      await sleep(delayMs);
    }
  }
  return { ...lastResult, attempts: maxAttempts };
}

async function main() {
  const args = process.argv.slice(2);
  const opts = {
    baseUrl: process.env.LIVE_SITE_URL || 'https://tobypottas-sketch.github.io/igcse-self-study-hub/',
    expectedVersion: process.env.EXPECTED_VERSION || '',
    expectedSourceSha: process.env.EXPECTED_SOURCE_SHA || null,
    expectedPreviousVersion: process.env.EXPECTED_PREVIOUS_VERSION || null,
    maxAttempts: Number(process.env.VERIFY_ATTEMPTS || 15),
    delayMs: Number(process.env.VERIFY_DELAY_MS || 10000)
  };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--base-url' && args[i + 1]) opts.baseUrl = args[++i];
    else if (args[i] === '--version' && args[i + 1]) opts.expectedVersion = args[++i];
    else if (args[i] === '--source-sha' && args[i + 1]) opts.expectedSourceSha = args[++i];
    else if (args[i] === '--previous-version' && args[i + 1]) opts.expectedPreviousVersion = args[++i];
    else if (args[i] === '--attempts' && args[i + 1]) opts.maxAttempts = Number(args[++i]);
    else if (args[i] === '--delay-ms' && args[i + 1]) opts.delayMs = Number(args[++i]);
  }
  if (!opts.expectedVersion) {
    console.error('Usage: node scripts/verify-production-release.mjs --version <24-hex> [--source-sha <40-hex>] [--previous-version <24-hex>] [--base-url URL]');
    process.exit(2);
  }
  const result = await verifyProductionWithRetries(opts);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exit(1);
  });
}
