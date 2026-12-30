// Conservative, content-derived test routing. No labels, titles, inputs or author claims.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA = /^[a-f0-9]{40}$/;
const CSS = new Map([['homework.css','homework'],['demo.css','demo']]);
const SCOPED = new Map([['src/demo/showcase.js','demo']]); // Public demo only; connect-src 'none', no genuine accounts.
const BACKEND = /^(?:supabase\/|docs\/vocabulary-content-updates\/)|(?:^|\/)(?:auth|security|permissions|rls)(?:[\/._-]|$)/i;
const CORE = /^(?:src\/|content\/|assets\/|[^/]+\.(?:html|css)$)/;
const POLICY = /^(?:\.github\/workflows\/|scripts\/(?:ci-release-policy|release-automation|build-immutable-release|verify-production-release)|tests\/ci-release-policy)/;

export function parseDiff(raw) {
  if (typeof raw !== 'string' || (raw && !raw.endsWith('\0'))) throw new Error('Invalid NUL-delimited diff');
  const chunks = raw ? raw.slice(0,-1).split('\0') : [];
  if (chunks.length % 2) throw new Error('Unexpected diff format');
  const records = [];
  for(let i=0;i<chunks.length;i+=2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/.exec(chunks[i]);
    if (!m || !chunks[i+1]) throw new Error('Unexpected diff record');
    records.push({oldMode:m[1],newMode:m[2],status:m[3],path:chunks[i+1]});
  }
  return records;
}

export function classifyChanges(records, { cssPatch = () => null, scopedPatch = () => null } = {}) {
  const fallback = (category, reason, extra={}) => ({category,route:'full',reason,...extra});
  if (!Array.isArray(records) || !records.length) return fallback('unknown_or_mixed','Empty or unavailable cumulative diff');
  const paths=records.map(r=>r?.path ?? '');
  const meta={
    homework:paths.some(p=>p==='homework.css'||p.startsWith('src/homework/')||p.startsWith('assets/homework/')),
    demo:paths.some(p=>p==='demo.css'||p.startsWith('src/demo/')||p==='demo.html'),
    policyChanged:paths.some(p=>POLICY.test(p))
  };
  if(paths.some(p=>BACKEND.test(p))) return fallback('backend_or_security','Backend/security path present',meta);
  if(records.some(r=>!r||r.status!=='M'||r.oldMode!=='100644'||r.newMode!=='100644'||!r.path||/[\x00-\x1f\\]/.test(r.path))) return fallback('unknown_or_mixed','Add/delete/rename/type/mode or invalid path',meta);
  if(meta.policyChanged) return fallback('unknown_or_mixed','CI/policy changes require full regression',meta);
  if(paths.some(p=>!CSS.has(p)&&!SCOPED.has(p))) return fallback(paths.every(p=>CORE.test(p))?'core':'unknown_or_mixed','Unallowlisted path requires full regression',meta);
  const scopes=new Set(paths.map(p=>CSS.get(p)||SCOPED.get(p)));
  if(scopes.size!==1) return fallback('unknown_or_mixed','Multiple scopes',meta);
  for(const p of paths.filter(p=>CSS.has(p))) {
    const patch=cssPatch(p);
    // Reject new CSS imports/URL tokens, escapes and other executable/remote-loading constructs.
    // The unchanged baseline may already have local asset URLs; deletion of a URL is not a reason to fast-route.
    if(typeof patch!=='string'||!patch||/(?:url\s*\(|@\s*import|@\s*font-face|expression\s*\(|image-set\s*\(|https?:|data:|\/\/|-moz-binding|\\|<\s*\/style)/i.test(patch))
      return fallback('unknown_or_mixed','CSS patch not safely eligible',meta);
  }
  for(const p of paths.filter(p=>SCOPED.has(p))) {
    const patch=scopedPatch(p);
    if(typeof patch!=='string'||!patch||/(?:\b(?:import|fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|cookie|credential|token|auth|location|window|document|navigator|eval|Function|globalThis|postMessage|sendBeacon|Worker|open|constructor)\b|\\|<\s*script|\b(?:src|href|on[a-z]+)\s*=)/i.test(patch))
      return fallback('unknown_or_mixed','Scoped code patch contains sensitive or unreviewed constructs',meta);
  }
  return {category:paths.every(p=>CSS.has(p))?'cosmetic':'scoped_frontend',route:[...scopes][0],reason:'Single audited scope',...meta};
}

function git(args,cwd){return execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:32*1024*1024});}
export function classifyGitRange(base,target,cwd=process.cwd()){
  if(!SHA.test(base)||!SHA.test(target))throw new Error('Invalid range SHA');
  execFileSync('git',['merge-base','--is-ancestor',base,target],{cwd,stdio:'ignore'});
  const raw=git(['diff','--raw','--no-renames','-z',base,target,'--'],cwd);
  const records=parseDiff(raw);
  const patchFor=path=>{
    const diff=git(['diff','--no-ext-diff','--no-textconv','--unified=0',base,target,'--',path],cwd);
    return diff.split('\n').filter(line=>(line.startsWith('+')||line.startsWith('-'))&&!line.startsWith('+++')&&!line.startsWith('---')).map(line=>line.slice(1)).join('\n');
  };
  const classification=classifyChanges(records,{cssPatch:patchFor,scopedPatch:patchFor});
  return {...classification,base,target,paths:records.map(r=>r.path)};
}

export async function planCi({cwd=process.cwd(),fetchManifest=async()=>{
  const r=await fetch('https://tobypottas-sketch.github.io/igcse-self-study-hub/release.json?ci='+Date.now(),{headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw new Error('Live manifest unavailable');return r.json();
}}={}){
  const target=git(['rev-parse','HEAD'],cwd).trim();
  const parent=git(['rev-parse','HEAD^'],cwd).trim();
  try {
    const live=await fetchManifest();
    if(!SHA.test(live?.sourceCommitSha??'')||!/^[a-f0-9]{24}$/.test(live?.version??''))throw new Error('Invalid live metadata');
    return classifyGitRange(live.sourceCommitSha,target,cwd);
  } catch(error) {
    return {category:'unknown_or_mixed',route:'full',reason:'Live diff unavailable: '+error.message,base:parent,target,homework:true,demo:true,policyChanged:true};
  }
}

// Release-side attestation checks job results, not user annotations or a green skipped workflow.
export function verifyRouteJobs({targetSha,run,jobs=[],classification}){
  if(!classification||!['full','homework','demo'].includes(classification.route)||!SHA.test(targetSha??'')||!run||run.head_sha!==targetSha||run.event!=='push'||run.head_branch!=='main'||
     run.path!=='.github/workflows/vocabulary-builder-ci.yml'||run.status!=='completed'||run.conclusion!=='success')return false;
  const required=['release-gate','plan'];
  if(classification.route==='full')required.push('test');
  if(classification.route==='homework'||classification.homework)required.push('scoped-homework');
  if(classification.route==='demo'||classification.demo)required.push('scoped-demo');
  return required.every(name=>{
    const found=jobs.filter(x=>x.name===name&&x.head_sha===targetSha&&String(x.run_id)===String(run.id)&&Number(x.run_attempt)===Number(run.run_attempt));
    return found.length===1&&found[0].status==='completed'&&found[0].conclusion==='success';
  });
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const plan=await planCi();
  console.log(JSON.stringify(plan,null,2));
  if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,[
    'route='+plan.route,'category='+plan.category,'base='+plan.base,'target='+plan.target,
    'homework='+Boolean(plan.homework),'demo='+Boolean(plan.demo),'policy_changed='+Boolean(plan.policyChanged)
  ].join('\n')+'\n');
}
