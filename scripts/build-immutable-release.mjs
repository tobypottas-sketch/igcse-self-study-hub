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
export function buildRelease({root,output,retain=[]}){
 root=resolve(root);output=resolve(output);
 if(output===root||output.startsWith(root+'/src/')||output.startsWith(root+'/content/')||output.startsWith(root+'/assets/'))throw Error('Use an isolated output directory.');
 const paths=filesAt(root);
 const entries=paths.filter(p=>/^[^/]+\.html$/.test(p));
 if(!entries.includes('index.html'))throw Error('Missing Hub entry.');
 const hashes=Object.fromEntries(paths.map(path=>[path,hash(readFileSync(join(root,path)))]));
 const version=hash(JSON.stringify({builder:hash(readFileSync(fileURLToPath(import.meta.url))),files:hashes})).slice(0,24);
 const base='releases/'+version;
 const retained=new Set();
 for(const previous of retain){
   const rootDir=resolve(previous,'releases');
   for(const id of readdirSync(rootDir)){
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
   if(!entries.includes(path))write(path,raw);
 }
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
   write(path,html);
 }
 write(base+'/release.json',JSON.stringify({version,files:published},null,2)+'\n');
 write('release.json',JSON.stringify({version,retained:[...retained],entryPages:entries},null,2)+'\n');
 return {version,files:paths.length,entries:entries.length,retained:retained.size};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [root,output,...retain]=process.argv.slice(2);
 if(!root||!output)throw Error('Usage: node scripts/build-immutable-release.mjs SOURCE OUTPUT [PREVIOUS_OUTPUT...]');
 console.log(JSON.stringify(buildRelease({root,output,retain})));
}
