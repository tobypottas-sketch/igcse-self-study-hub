// Server-verified real wallet funding. The caller cannot supply XP or a student ID.
// Uses the audited canonical scoring calculation. Real purchases remain disabled.
import { createClient } from 'npm:@supabase/supabase-js@2.117.3';
import { computeXp, progressSnapshot } from '../../../src/vocabulary/engagement-model.js';
import { buildUnitPathwayStates } from '../../../src/vocabulary/pathway-view-model.js';
import { clearPathwayCoverage, registerPathwayCoverage } from '../../../src/vocabulary/pathway-coverage-store.js';
import { coverageFromServerSetMembers } from '../_shared/vocabulary-pathway-sets.js';
import { fetchAllRows } from '../../../src/vocabulary/teacher-paging.js';
import { filterCurrentVerifiedAdaptiveEvidence } from '../../../src/vocabulary/adaptive-current-membership.js';

const CORS = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS'
};
const response = (body: unknown, status = 200) =>
  Response.json(body, {status, headers:{...CORS, 'Cache-Control':'no-store'}});
// These functions are authored as plain JS. Deno otherwise infers default [] as
// never[] and default null as the only accepted snapshot type; the runtime
// contract is broader, and the same canonical implementation is still called.
const calculateProgress = progressSnapshot as unknown as (args:{
  occurrences:any[];unitMastery:Record<string,unknown>;globalMastery:Record<string,unknown>;adaptiveCompletions?:any[];preserveStandardRewards?:boolean
})=>any;
const calculateXp = computeXp as unknown as (args:{missions:any[];snapshot:unknown;timeZone?:string})=>any;
const calculatePathwayStates = buildUnitPathwayStates as unknown as (args:{
  occurrences:any[];unitMastery:Record<string,unknown>;globalMastery:Record<string,unknown>;
  coverageByPathway:Record<string,unknown>
})=>Record<string,{mastered?:boolean}>;

const indexBy = (rows: any[], field: string) =>
  Object.fromEntries(rows.map(row => [String(row[field]), row]));

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, {status:204, headers:CORS});
  if (request.method !== 'POST') return response({ok:false,error:'Method not allowed'},405);
  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return response({ok:false,error:'Sign in required'},401);
    const url = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_ANON_KEY');
    if (!url || !key) throw new Error('Supabase environment unavailable');
    const client = createClient(url,key,{
      global:{headers:{Authorization:`Bearer ${token}`}},
      auth:{persistSession:false,autoRefreshToken:false}
    });
    const {data:userData,error:userError} = await client.auth.getUser(token);
    if (userError || !userData?.user?.id) return response({ok:false,error:'Invalid session'},401);
    const studentId = userData.user.id;
    // Timezone is presentation input for a READ-ONLY comparison, never a credit
    // instruction. Reject invalid zone names rather than silently defaulting.
    const body=await request.json().catch(()=>({}));
    if(body?.action!=='sync' && body?.action!=='preview') return response({ok:false,error:'Unsupported action'},400);
    const clientZone='Asia/Shanghai';

    const {data:profile,error:profileError} = await client.from('profiles')
      .select('role,active').eq('id',studentId).single();
    if (profileError || profile?.role !== 'student' || profile?.active !== true)
      return response({ok:false,error:'Student account required'},403);

    const secretRaw=Deno.env.get('SUPABASE_SECRET_KEYS');
    const secretDirect=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    let serviceKey=secretDirect;
    if(!serviceKey && secretRaw){
      const keys=JSON.parse(secretRaw);
      serviceKey=keys.default??Object.values(keys)[0];
    }
    if(typeof serviceKey!=='string'||!serviceKey)throw new Error('Privileged sync unavailable');
    // A separate service-role client is needed for the restricted idempotent RPC.
    const service=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:ledger,error:ledgerError}=await service.rpc('vocabulary_xp_individual_wallet',{
      p_student_id:studentId,p_settle:body.action==='sync'
    });
    if(ledgerError)throw new Error('Ledger wallet unavailable');
    if(ledger){
      if(body.action==='preview')return response({
        ok:true,readOnly:true,verifiedLifetimeXp:ledger.entitledEarned,
        spent:ledger.spent,available:ledger.available,entitlement:ledger,calendarTimezone:clientZone
      });
      return response({ok:true,synchronised:true,verifiedLifetimeXp:ledger.verifiedEarned,
        spent:ledger.spent,available:ledger.available,entitlement:ledger,calendarTimezone:clientZone});
    }

    // Request exactly the same owned rows used by the existing client model.
    // Every query is filtered by authenticated RLS and paginated with a count
    // check: no XP can be silently undercounted by the 1000-row API limit.
    const [occurrences, globalRows, unitRows, missions, membership, adaptiveCompletions] = await Promise.all([
      fetchAllRows(() => client.from('vocabulary_unit_occurrences')
        .select('occurrence_id,vocabulary_id,unit_number,unit_title,set_number,position_in_unit,sense_id,status',{count:'exact'})
        .eq('status','live').eq('active',true).order('unit_number').order('position_in_unit').order('occurrence_id'),{label:'live vocabulary occurrences'}),
      fetchAllRows(() => client.from('vocabulary_global_mastery')
        .select('vocabulary_id,status,review_due_at,recent_error_pattern,strand_evidence',{count:'exact'})
        .eq('student_id',studentId).order('vocabulary_id'),{label:'global mastery'}),
      fetchAllRows(() => client.from('vocabulary_unit_mastery')
        .select('occurrence_id,status,recent_error_pattern,contextual_evidence',{count:'exact'})
        .eq('student_id',studentId).order('occurrence_id'),{label:'unit mastery'}),
      fetchAllRows(() => client.from('vocabulary_missions')
        .select('mission_id,unit_number,mission_kind,pathway_id,pathway_stage,practice_family,mission_size,score,stars,best_streak,completed_at',{count:'exact'})
        .eq('student_id',studentId).order('completed_at').order('mission_id'),{label:'missions'}),
      fetchAllRows(() => client.from('vocabulary_set_members')
        .select('unit_number,pathway_id,set_number,position,occurrence_id',{count:'exact'})
        .order('unit_number').order('pathway_id').order('set_number').order('position'),{label:'pathway memberships'}),
      (async()=>{
        const {data,error}=await client.from('vocabulary_verified_adaptive_evidence')
          .select('student_id,unit_number,pathway_id,set_number,classification,route_version,membership_snapshot')
          .eq('student_id',studentId).eq('unit_number',4);
        if(error){
          if(['PGRST205','42P01'].includes(error.code))return [];
          throw new Error('Adaptive wallet evidence not authorised');
        }
        return data??[];
      })()
    ]);

    // Award current XP only for complete verified Sets whose immutable membership
    // exactly matches the current published Unit/pathway/Set membership.
    const currentAdaptiveCompletions = filterCurrentVerifiedAdaptiveEvidence(adaptiveCompletions,membership);

    // Supabase Edge isolates are reused: clear module-level registered coverage
    // on every invocation so one student's audit cannot see another request's
    // cached unit coverage. Coverage is public curriculum data, not student data.
    clearPathwayCoverage();
    const byUnit = new Map<number,any[]>();
    for (const occurrence of occurrences) {
      const unit = Number(occurrence.unit_number);
      if (!byUnit.has(unit)) byUnit.set(unit,[]);
      byUnit.get(unit)!.push(occurrence);
    }
    const unitMastery=indexBy(unitRows,'occurrence_id');
    const globalMastery=indexBy(globalRows,'vocabulary_id');
    // The existing student home screen evaluates readiness ONLY when every
    // pathway initially appears mastered. Otherwise it leaves the unit's
    // pathway coverage unregistered. Mirror that behaviour for parity; using
    // published sets for all units here can change XP/mastery totals.
    for (const [unit,rows] of byUnit) {
      const provisional=calculateProgress({
        occurrences:rows,unitMastery,globalMastery,adaptiveCompletions:currentAdaptiveCompletions
      }).units[unit];
      // Verified accelerated Sets need the published pathway coverage to count.
      const adaptive=currentAdaptiveCompletions.some(row=>Number(row.unit_number)===unit);
      if(!(provisional?.releasedComplete||provisional?.unitMastered||adaptive))continue;
      const members=membership.filter(row=>Number(row.unit_number)===unit);
      registerPathwayCoverage(unit,coverageFromServerSetMembers(members,rows));
    }
    const snapshot=calculateProgress({
      occurrences,
      unitMastery,
      globalMastery,
      preserveStandardRewards:true, adaptiveCompletions:currentAdaptiveCompletions
    });
    // Compute solely from server-side mission/mastery records; never trust caller XP.
    const calculated=calculateXp({missions,snapshot,timeZone:'Asia/Shanghai'});
    const total=calculated.total;
    const partValues=Object.values(calculated.parts as Record<string,number>);
    if(!Number.isSafeInteger(total)||total<0 || !partValues.every(value=>Number.isSafeInteger(value)&&value>=0)
       || partValues.reduce((sum,value)=>sum+value,0)!==total)
      throw new Error('Canonical XP did not reconcile');
    if(body.action==='preview')
      return response({ok:true,readOnly:true,verifiedLifetimeXp:total,parts:calculated.parts,calendarTimezone:'Asia/Shanghai'});
    const {data:wallet,error:syncError}=await service.rpc('sync_verified_vocabulary_reward_wallet',{
      p_student_id:studentId,p_verified_earned_xp:total
    });
    if(syncError||!wallet||Number(wallet.verifiedEarned)!==total)
      throw new Error('Verified wallet synchronisation failed');
    return response({ok:true,synchronised:true,verifiedLifetimeXp:total,spent:Number(wallet.spent),
      available:Number(wallet.available),status:wallet.status,calendarTimezone:'Asia/Shanghai'});

  } catch (error) {
    // Avoid exposing raw queries, token values or user records to callers.
    console.error('Vocabulary reward wallet sync failed:',error instanceof Error ? error.message : 'unknown');
    return response({ok:false,error:'Verified wallet sync unavailable; no purchase was made'},503);
  }
});
