// Administrator-only synthetic endpoint; database checks that the
// authenticated caller is an active administrator.
// Never deploy service secrets with static frontend assets.
import {createClient} from 'npm:@supabase/supabase-js@2.117.3';
import {createRetentionHttpHandler} from '../_shared/vocabulary-retention-http.js';
function namedKey(value:string|undefined):string {
 try {
  const keys=JSON.parse(value??'{}');
  const key=keys?.default??Object.values(keys??{})[0];
  return typeof key==='string'?key:'';
 }catch{return '';}
}
const url=Deno.env.get('SUPABASE_URL')??'';
const publishable=Deno.env.get('SUPABASE_ANON_KEY')||namedKey(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS'));
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||namedKey(Deno.env.get('SUPABASE_SECRET_KEYS'));
const enabled=true;
const origin='https://tobypottas-sketch.github.io';
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const handler=enabled&&url&&publishable&&secret?createRetentionHttpHandler({
 enabled:true,sandbox:true,allowedOrigin:origin,authClient:createClient(url,publishable,options),adminClient:createClient(url,secret,options)
}):createRetentionHttpHandler({enabled:false,allowedOrigin:origin});
Deno.serve(handler);
