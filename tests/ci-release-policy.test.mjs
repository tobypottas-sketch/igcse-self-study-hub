import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { classifyChanges, classifyGitRange, parseDiff, planCi, verifyRouteJobs } from '../scripts/ci-release-policy.mjs';
const sha='a'.repeat(40), other='b'.repeat(40);
const rec=(path,status='M',oldMode='100644',newMode='100644')=>({path,status,oldMode,newMode});
const classify=(paths,patch='color: teal;')=>classifyChanges(paths.map(path=>rec(path)),{cssPatch:()=>patch,scopedPatch:()=> 'const title = "Demo practice";'});
test('coherent allowlisted cosmetic and scoped routes',()=>{
 assert.deepEqual([classify(['homework.css']).category,classify(['homework.css']).route],['cosmetic','homework']);
 assert.deepEqual([classify(['demo.css']).category,classify(['demo.css']).route],['cosmetic','demo']);
 assert.deepEqual([classify(['demo.css','src/demo/showcase.js']).category,classify(['demo.css','src/demo/showcase.js']).route],['scoped_frontend','demo']);
});
test('paths sensitive to student records, identity, progress, homework, security and adaptive logic always full',()=>{
 for(const path of ['src/app.js','src/homework/centre.js','src/assessment/student-view.js','src/vocabulary/data.js','src/vocabulary/adaptive-journey.js','src/vocabulary/merit-v3-ui.js','src/views/login.js','supabase/functions/a/index.ts','supabase/config.toml','supabase/migrations/20261215.sql','docs/vocabulary-content-updates/unit.sql','styles.css','theme.css','demo.html','src/demo/app.js','src/demo/store.js'])assert.equal(classify([path]).route,'full',path);
});
test('labels, mixed scopes, additions, deletes, mode changes and policy changes fail closed',()=>{
 for(const paths of [['homework.css','src/app.js'],['homework.css','demo.css'],['demo.css','.github/workflows/runtime-smoke.yml'],['demo.css','scripts/ci-release-policy.mjs'],['demo.css','tests/ci-release-policy.test.mjs'],['homework.css','README.md'],['fake/homework.css'],['homework.css\nmalicious']])assert.equal(classify(paths).route,'full',paths.join(','));
 assert.equal(classifyChanges([{...rec('homework.css'),label:'cosmetic',status:'A'}],{cssPatch:()=> 'color:red'}).route,'full');
 for(const status of ['D','R','T','A'])assert.equal(classifyChanges([rec('demo.css',status)],{cssPatch:()=> 'x'}).route,'full');
 assert.equal(classifyChanges([rec('demo.css','M','100644','120000')],{cssPatch:()=> 'x'}).route,'full');
 assert.equal(classifyChanges([rec('demo.css')]).route,'full');
 assert.equal(classifyChanges([]).route,'full');
 assert.equal(classifyChanges([rec('src/demo/showcase.js')],{scopedPatch:()=> 'localStorage.getItem("auth")'}).route,'full');
 assert.equal(classifyChanges([rec('src/demo/showcase.js')],{scopedPatch:()=> 'import {x} from "../auth.js"'}).route,'full');
 for(const patch of ['@import "https://evil.example"','background: url(https://evil.example)','u\\72l(x)','@font-face{}','expression(x)'])assert.equal(classify(['demo.css'],patch).route,'full');
});
test('NUL raw diff parser rejects malformed and rename records',()=>{
 assert.deepEqual(parseDiff(':100644 100644 aaaaaaa bbbbbbb M\0demo.css\0'),[rec('demo.css')]);
 for(const raw of ['not a diff',':100644 100644 a b R100\0demo.css\0other.css\0',':100644 100644 a b M\0'])assert.throws(()=>parseDiff(raw));
});
function fixture(t){
 const cwd=mkdtempSync(join(tmpdir(),'ci-route-fixture-'));t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
 git('init','-q');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
 const put=(path,value)=>{mkdirSync(dirname(join(cwd,path)),{recursive:true});writeFileSync(join(cwd,path),value);};
 const commit=()=>{git('add','-A');git('commit','-qm','synthetic');return git('rev-parse','HEAD');};
 put('homework.css','a{color:navy}\n');put('demo.css','b{color:navy}\n');put('src/demo/showcase.js','export const title="Demo";\n');put('src/app.js','export const fixture=true;\n');put('supabase/migrations/old.sql','select 1;\n');
 const base=commit();return {cwd,git,put,commit,base};
}
test('real isolated git cumulative range: cosmetic, scoped and concurrent mixed commits',async t=>{
 const {cwd,put,commit,base,git}=fixture(t);
 put('demo.css','b{color:teal}\n');const cosmetic=commit();
 const start=performance.now();const c=classifyGitRange(base,cosmetic,cwd);
 assert.equal(c.route,'demo');assert.equal(c.category,'cosmetic');
 put('src/demo/showcase.js','export const title="Demo practice";\n');const scoped=commit();
 assert.equal(classifyGitRange(cosmetic,scoped,cwd).category,'scoped_frontend');
 assert.equal(classifyGitRange(base,scoped,cwd).category,'scoped_frontend');
 put('src/app.js','export const fixture=false;\n');const mixed=commit();
 assert.equal(classifyGitRange(base,mixed,cwd).route,'full');
 assert.equal(classifyGitRange(scoped,mixed,cwd).route,'full');
 assert.throws(()=>classifyGitRange(mixed,base,cwd));
 git('mv','supabase/migrations/old.sql','old.txt');const renamed=commit();
 assert.equal(classifyGitRange(mixed,renamed,cwd).category,'backend_or_security');
 const planned=await planCi({cwd,fetchManifest:async()=>({sourceCommitSha:base,version:'1'.repeat(24)})});
 assert.equal(planned.route,'full');
 const unavailable=await planCi({cwd,fetchManifest:async()=>{throw new Error('offline');}});
 assert.equal(unavailable.route,'full');assert.equal(unavailable.homework,true);assert.equal(unavailable.demo,true);
 console.log('Synthetic cumulative classification and fallback exercised in '+Math.round(performance.now()-start)+' ms');
});
const run={id:13,run_attempt:2,head_sha:sha,event:'push',head_branch:'main',path:'.github/workflows/vocabulary-builder-ci.yml',status:'completed',conclusion:'success'};
const jobs=(...names)=>names.map(name=>({name,head_sha:sha,run_id:13,run_attempt:2,status:'completed',conclusion:'success'}));
test('exact job evidence: targeted, full and cumulative fallback',()=>{
 const demo=classify(['demo.css']), hw=classify(['homework.css']), mixed=classify(['demo.css','src/app.js']);
 assert.equal(verifyRouteJobs({targetSha:sha,run,jobs:jobs('plan','release-gate','scoped-demo'),classification:demo}),true);
 assert.equal(verifyRouteJobs({targetSha:sha,run,jobs:jobs('plan','release-gate','scoped-homework'),classification:hw}),true);
 assert.equal(verifyRouteJobs({targetSha:sha,run,jobs:jobs('plan','release-gate','test','scoped-demo'),classification:mixed}),true);
 assert.equal(verifyRouteJobs({targetSha:sha,run,jobs:jobs('plan','release-gate','scoped-demo'),classification:mixed}),false);
});
test('missing, cancelled, failed, skipped, stale, duplicate, PR or workflow-spoofed evidence rejected',()=>{
 const classification=classify(['demo.css']), good=jobs('plan','release-gate','scoped-demo');
 const verify=(r,j,c=classification)=>verifyRouteJobs({targetSha:sha,run:r,jobs:j,classification:c});
 for(const patch of [{head_sha:other},{event:'pull_request'},{head_branch:'fix/foo'},{path:'.github/workflows/spoof.yml'},{conclusion:'failure'},{conclusion:'cancelled'},{run_attempt:3}])assert.equal(verify({...run,...patch},good),false);
 for(const conclusion of ['failure','cancelled','skipped','neutral',null])assert.equal(verify(run,[...good.slice(0,2),{...good[2],conclusion}]),false);
 assert.equal(verify(run,good.slice(0,2)),false);
 assert.equal(verify(run,[...good,good[2]]),false);
 assert.equal(verify(run,[...good.slice(0,2),{...good[2],head_sha:other}]),false);
 assert.equal(verify(run,good,{route:'cosmetic-label'}),false);
});

test('deployment predecessor guard executes as actual Bash-quoted workflow command',t=>{
 const workflow=readFileSync(new URL('../.github/workflows/auto-publish-immutable-pages.yml',import.meta.url),'utf8');
 const command=workflow.split('\n').find(line=>line.includes('node -e')&&line.includes('PRIOR_VERSION')&&line.includes('live-before-deploy.json'))?.trim();
 assert.ok(command);
 const dir=mkdtempSync(join(tmpdir(),'release-guard-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'live-before-deploy.json'),version='1'.repeat(24);
 const exec=(manifest,mode='manifest')=>{
   writeFileSync(file,JSON.stringify(manifest));
   return execFileSync('bash',['-c',command],{env:{...process.env,RUNNER_TEMP:dir,PRIOR:sha,PRIOR_VERSION:version,RESOLUTION:mode},stdio:'pipe'});
 };
 assert.doesNotThrow(()=>exec({sourceCommitSha:sha,version}));
 assert.throws(()=>exec({sourceCommitSha:other,version}));
 assert.throws(()=>exec({sourceCommitSha:sha,version:'2'.repeat(24)}));
 assert.throws(()=>exec({version}));
 assert.doesNotThrow(()=>exec({version},'history_match'));
 assert.throws(()=>exec({sourceCommitSha:other,version},'history_match'));
});
