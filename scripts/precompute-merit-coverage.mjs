// Offline computation. Accepts a trusted, consistent live catalogue export.
// No student data, credentials, browser writes or learning-path changes.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildMeritCoverageSnapshot, validateMeritCoverageSnapshot } from '../src/reporting/merit-coverage-snapshot.js';

export function precomputeMeritCoverage(source) {
  if(typeof source?.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(source.fingerprint))throw new Error('A database-issued catalogue fingerprint is required.');
  const raw=source.catalogue;
  if(!raw||!['occurrences','items','contexts','activities'].every(key=>Array.isArray(raw[key])))throw new Error('Incomplete catalogue snapshot.');
  const snapshot=buildMeritCoverageSnapshot(raw);
  if(!validateMeritCoverageSnapshot(snapshot,raw.occurrences))throw new Error('Invalid generated coverage.');
  return {fingerprint:source.fingerprint,...snapshot};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,output]=process.argv.slice(2);
  if(!input||!output)throw new Error('Usage: node scripts/precompute-merit-coverage.mjs catalogue.json coverage.json');
  fs.writeFileSync(output,JSON.stringify(precomputeMeritCoverage(JSON.parse(fs.readFileSync(input,'utf8'))))+'\n');
}
