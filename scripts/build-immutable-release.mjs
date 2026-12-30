// Produces an isolated Pages candidate. No deployment or repository mutation.
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync,existsSync,readdirSync,statSync,copyFileSync} from 'node:fs';
import {resolve,join,dirname,relative,posix} from 'node:path';
import {fileURLToPath} from 'node:url';
const allowed = /^(?:src\/|content\/|assets\/|supabase\/functions\/_shared\/|[^/]+\.(?:html|css)$|\.nojekyll$)/;
function filesAt(root, dir=root){
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
   const full=join(dir,entry.name), path=relative(root,full).split('\\').join('/');
   if(entry.isDirectory())return /^(?:src|content|assets|supabase)(?:\/|$)/.test(path)?filesAt(root,full):[];
   return entry.isFile()&&allowed.test(path)?[path]:[];
 }).sort();
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const moduleRefs = /((?:\b(?:import|export)\s+(?:[^;\n]*?\bfrom\s*)?|\bimport\s*\(\s*)["'])(\.{1,2}\/[^"'\n]+?\.m?js)(?:\?v=[^"'\n]+)?(["'])/g;
export function canonicalizeImports(source){
 return source.replace(moduleRefs,(_m,before,path,after)=>before+path+after);
}
const validSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
export function buildRelease({root,output,retain=[],sourceCommitSha=null,previousSourceCommitSha=null,publishedAt=null}){
 root=resolve(root);output=resolve(output);
 if(sourceCommitSha!==null&&!validSha(sourceCommitSha))throw Error('Invalid sourceCommitSha: expected 40-character lowercase hex SHA.');
 if(previousSourceCommitSha!==null&&!validSha(previousSourceCommitSha))throw Error('Invalid previousSourceCommitSha: expected 40-character lowercase hex SHA.');
 if(output===root||output.startsWith(root+'/src/')||output.startsWith(root+'/content/')||output.startsWith(root+'/assets/'))throw Error('Use an isolated output directory.');
 if(existsSync(output)&&readdirSync(output).length)throw Error('Release output must be empty; refusing stale retained files.');
 if(retain.length>1)throw Error('Only one previous active release may be retained.');
 const paths=filesAt(root);
 const entries=paths.filter(p=>/^[^/]+\.html$/.test(p));
 if(!entries.includes('index.html'))throw Error('Missing Hub entry.');
 const hashes=Object.fromEntries(paths.map(path=>[path,hash(readFileSync(join(root,path)))]));
 const awareness = join(root,'scripts/release-awareness.js');
 const awarenessSource = existsSync(awareness) ? readFileSync(awareness,'utf8') : '';
 const version=hash(JSON.stringify({builder:hash(readFileSync(fileURLToPath(import.meta.url))),awareness:hash(awarenessSource),files:hashes})).slice(0,24);
 const base='releases/'+version;
 const retained=new Set();
 for(const previous of retain){
   const rootDir=resolve(previous,'releases');
   const previousManifest=JSON.parse(readFileSync(resolve(previous,'release.json'),'utf8'));
   for(const id of [previousManifest.version]){
     if(!/^[a-f0-9]{24}$/.test(id)||id===version||retained.has(id))continue;
     const manifest=JSON.parse(readFileSync(join(rootDir,id,'release.json'),'utf8'));
     if(manifest.version!==id)throw Error('Retained release manifest mismatch');
     for(const [path,expected] of Object.entries(manifest.files)){
       if(!allowed.test(path)||path.includes('..'))throw Error('Invalid retained path');
       const src=join(rootDir,id,path),dest=join(output,'releases',id,path);
       if(hash(readFileSync(src))!==expected)throw Error('Retained release digest mismatch: '+path);
       mkdirSync(dirname(dest),{recursive:true});copyFileSync(src,dest);
     }
     const dest=join(output,'releases',id,'release.json');mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(rootDir,id,'release.json'),dest);retained.add(id);
   }
 }
 const published={};
 function write(path,bytes){const dest=join(output,path);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,bytes);}
 for(const path of paths){
   const raw=readFileSync(join(root,path));
   const bytes=/\.m?js$/.test(path)?Buffer.from(canonicalizeImports(raw.toString('utf8'))):raw;
   write(base+'/'+path,bytes);published[path]=hash(bytes);
   // Legacy URLs remain available during migration. New entry documents exclusively use the immutable module namespace.
   if(!entries.includes(path)){
     // Preserve the original mutable-URL namespace for tabs opened before the first immutable release.
     // New pages import solely from the immutable graph. A retained build carries this bridge forward.
     const legacy=retain.length?join(resolve(retain[0]),path):null;
     write(path,legacy&&existsSync(legacy)&&statSync(legacy).isFile()?readFileSync(legacy):raw);
   }
 }
 if(retain.length){for(const path of filesAt(resolve(retain[0])))if(!paths.includes(path)&&!(/^[^/]+\.html$/.test(path)))write(path,readFileSync(join(resolve(retain[0]),path)));}
 function asset(path){
   const bare=path.replace(/^\.\//,'').split(/[?#]/)[0];
   if(!Object.hasOwn(hashes,bare)||/\.html$/.test(bare))return path;
   return './'+base+'/'+bare;
 }
 for(const path of entries){
   let html=readFileSync(join(root,path),'utf8');
   html=html.replace(/(<(?:script|link|img|source)\b[^>]*?\b(?:src|href)\s*=\s*["'])([^"']+)(["'])/gi,(_m,a,b,c)=>a+asset(b)+c);
   // Inline module scripts can import a local entry directly; resolve against the original root.
   html=html.replace(moduleRefs,(_m,a,b,c)=>a+asset(b)+c);
   html=html.replace(/data-release="[^"]*"/g,'data-release="'+version+'"');
   // Inline a tiny release monitor so retired assets cannot prevent version discovery.
   if(awarenessSource) html=html.replace(/<\/head>/i,()=>'<meta name="hub-release" content="'+version+'">\n<script>\n'+awarenessSource+'\n</script>\n</head>');
   write(path,html);
 }
 const releaseMetadata = {
   ...(sourceCommitSha ? { sourceCommitSha } : {}),
   ...(previousSourceCommitSha ? { previousSourceCommitSha } : {}),
   ...(publishedAt ? { publishedAt } : {})
 };
 write(base+'/release.json',JSON.stringify({version,...releaseMetadata,files:published},null,2)+'\n');
 write('release.json',JSON.stringify({version,...releaseMetadata,retained:[...retained],entryPages:entries},null,2)+'\n');
 function size(dir){return readdirSync(dir,{withFileTypes:true}).reduce((total,entry)=>total+(entry.isDirectory()?size(join(dir,entry.name)):statSync(join(dir,entry.name)).size),0);}
 const bytes=size(output);if(bytes>900000000)throw Error('Pages candidate exceeds conservative 900 MB published-site budget: '+bytes);
 return {version,...releaseMetadata,files:paths.length,entries:entries.length,retained:retained.size,bytes};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 let sourceCommitSha=null,previousSourceCommitSha=null,publishedAt=null;
 const positional=[];
 for(let i=0;i<args.length;i++){
   if(args[i]==='--source-sha'&&args[i+1]){sourceCommitSha=args[++i];continue;}
   if(args[i]==='--previous-sha'&&args[i+1]){previousSourceCommitSha=args[++i];continue;}
   if(args[i]==='--published-at'&&args[i+1]){publishedAt=args[++i];continue;}
   positional.push(args[i]);
 }
 const [root,output,...retain]=positional;
 if(!root||!output)throw Error('Usage: node scripts/build-immutable-release.mjs SOURCE OUTPUT [PREVIOUS_OUTPUT...] [--source-sha SHA] [--previous-sha SHA] [--published-at ISO]');
 console.log(JSON.stringify(buildRelease({root,output,retain,sourceCommitSha,previousSourceCommitSha,publishedAt})));
}
