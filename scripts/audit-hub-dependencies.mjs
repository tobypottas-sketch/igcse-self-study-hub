// Read-only audit of local JavaScript dependency URLs reachable from the Hub's entry pages.
// Literal static imports, re-exports and literal-prefix dynamic imports are checked.
// Mixed query variants are surfaced as audit findings, not assumed to be incompatible.
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
const root=resolve(process.cwd());
const entries=['index.html','vocabulary.html','microsoft-sign-in.html','vocabulary-battles.html','admin-sandbox.html','demo.html'];
const visited=new Set(), missing=[], versions=new Map(), external=new Set();
function add(from,spec){
 if(/^(https?:|\/\/)/i.test(spec)){external.add(spec);return;}
 if(!spec.startsWith('.')&&!from.endsWith('.html'))return;
 const full=resolve(dirname(from),spec.split(/[?#]/)[0]);
 if(!existsSync(full)||!statSync(full).isFile()){missing.push({from:relative(root,from),spec});return;}
 const key=relative(root,full), version=spec.includes('?')?spec.split('?')[1].split('#')[0]:'(unversioned)';
 if(!versions.has(key))versions.set(key,new Set());versions.get(key).add(version);
 if(/\.(?:m?js)$/.test(full))visit(full);
}
function visit(path){
 if(visited.has(path))return;visited.add(path);
 const source=readFileSync(path,'utf8');
 if(path.endsWith('.html')){
  for(const m of source.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi))add(path,m[1]);
 }else{
  for(const m of source.matchAll(/(?:\b(?:import|export)\s+(?:[^;\n]*?\bfrom\s*)?|\bimport\s*\(\s*)["']([^"'\n]+)["']/g))add(path,m[1]);
 }
}
for(const entry of entries)visit(resolve(root,entry));
const mixed=[...versions].filter(([,v])=>v.size>1).map(([path,v])=>({path,variants:[...v]}));
console.log(JSON.stringify({entryPages:entries.length,visited:visited.size,missing,external:[...external],mixed},null,2));
if(missing.length)process.exitCode=1;
