// Candidate entry point. No enabled deployment or hosted migration is authorised.
import {createClient} from 'npm:@supabase/supabase-js@2.117.3';
import {createAssessmentHandler} from '../_shared/supervised-assessment-http.js';
function namedKey(raw:string|undefined):string{
 try{const keys=JSON.parse(raw??'{}');const key=keys?.default??Object.values(keys??{})[0];return typeof key==='string'?key:'';}catch{return '';}
}
const url=Deno.env.get('SUPABASE_URL')??'';
const publishable=Deno.env.get('SUPABASE_ANON_KEY')||namedKey(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS'));
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||namedKey(Deno.env.get('SUPABASE_SECRET_KEYS'));
const liveEnabled=Deno.env.get('SUPERVISED_ASSESSMENT_ENABLED')==='true';
// Admin-only sandbox may be accepted independently of real-student activation.
const sandboxEnabled=Deno.env.get('SUPERVISED_ASSESSMENT_SANDBOX_ENABLED')!=='false';
const enabled=liveEnabled||sandboxEnabled;
const allowedOrigin='https://tobypottas-sketch.github.io';
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
Deno.serve(enabled&&url&&publishable&&secret?createAssessmentHandler({enabled:true,sandboxOnly:!liveEnabled,allowedOrigin,
 authClient:createClient(url,publishable,options),adminClient:createClient(url,secret,options)})
 :createAssessmentHandler({enabled:false,allowedOrigin}));
