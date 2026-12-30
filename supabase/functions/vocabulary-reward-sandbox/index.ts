// Isolated test shop: no access to real XP wallets or student purchases.
// Only pre-enabled sandbox accounts can see prices, purchase or equip.
import { createClient } from 'npm:@supabase/supabase-js@2.117.3';

const cors={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS'
};
function configuredKey(primary:string,fallback:string):string|undefined{
  const direct=Deno.env.get(primary);
  if(direct)return direct;
  const raw=Deno.env.get(fallback);
  if(!raw)return undefined;
  try{
    const value=JSON.parse(raw);
    return typeof value.default==='string'?value.default:
      Object.values(value).find((entry):entry is string=>typeof entry==='string');
  }catch{return undefined;}
}
const respond=(data:unknown,status=200)=>Response.json(data,{
  status,headers:{...cors,'Cache-Control':'no-store'}
});
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(req.method!=='POST')return respond({ok:false,error:'Method not allowed'},405);
  try{
    const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    const url=Deno.env.get('SUPABASE_URL');
    const anonKey=configuredKey('SUPABASE_ANON_KEY','SUPABASE_PUBLISHABLE_KEYS');
    if(!token||!url||!anonKey)return respond({ok:false,error:'Authentication unavailable'},401);
    const client=createClient(url,anonKey,{global:{headers:{Authorization:`Bearer ${token}`}},
      auth:{persistSession:false,autoRefreshToken:false}});
    const {data:userData,error:userError}=await client.auth.getUser(token);
    if(userError||!userData?.user?.id)return respond({ok:false,error:'Invalid session'},401);
    const actorId=userData.user.id;
    let studentId=actorId;
    const {data:profile,error:profileError}=await client.from('profiles')
      .select('role,active,must_change_password').eq('id',actorId).single();
    if(profileError||profile?.active!==true||!['student','admin'].includes(profile.role))
      return respond({ok:false,error:'Sandbox access required'},403);
    let reader=client;
    if(profile.role==='admin'){
      if(profile.must_change_password!==false)return respond({ok:false,error:'Sandbox access required'},403);
      const key=configuredKey('SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SECRET_KEYS');
      if(!key)return respond({ok:false,error:'Sandbox unavailable'},503);
      reader=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
      const {data:binding,error:bindingError}=await reader.from('admin_reward_sandbox_bindings')
        .select('student_id').eq('admin_id',actorId).maybeSingle();
      if(bindingError||!binding)return respond({ok:false,error:'Sandbox access not configured'},403);
      studentId=binding.student_id;
      const {data:target,error:targetError}=await reader.from('profiles').select('role,active')
        .eq('id',studentId).single();
      if(targetError||target?.role!=='student'||target.active!==true)
        return respond({ok:false,error:'Sandbox unavailable'},403);
    }

    const {data:wallet,error:walletError}=await reader.from('vocabulary_reward_sandbox_wallets')
      .select('granted_xp,spent_xp,enabled').eq('student_id',studentId).maybeSingle();
    if(walletError)return respond({ok:false,error:'Sandbox unavailable'},503);
    if(!wallet?.enabled)return respond({ok:true,sandboxEnabled:false});

    const body=await req.json().catch(()=>({}));
    const action=String(body?.action??'status');
    if(!['status','buy','equip','unequip'].includes(action))return respond({ok:false,error:'Unknown action'},400);
    if(action==='unequip'){
      const category=typeof body?.category==='string'?body.category:'';
      if(!['themes','frames','badges','titles','effects','avatars'].includes(category))
        return respond({ok:false,error:'Invalid category'},400);
      const key=configuredKey('SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SECRET_KEYS');
      if(!key)return respond({ok:false,error:'Sandbox unavailable'},503);
      const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
      const {error}=await admin.rpc('unequip_vocabulary_sandbox_reward',{p_student_id:studentId,p_category:category});
      if(error)return respond({ok:false,error:'Unable to remove equipped reward'},400);
    }
    if(action==='buy'||action==='equip'){
      const rewardId=typeof body?.rewardId==='string'?body.rewardId:'';
      if(!/^[a-z0-9-]{2,50}$/.test(rewardId))
        return respond({ok:false,error:'Invalid reward'},400);
      const key=configuredKey('SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SECRET_KEYS');
      if(!key)throw new Error('Missing server configuration');
      const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
      const functionName=action==='buy'?'redeem_vocabulary_sandbox_reward':'equip_vocabulary_sandbox_reward';
      const {error}=await admin.rpc(functionName,{p_student_id:studentId,p_reward_id:rewardId});
      if(error){
        const message=/not enough|insufficient|not owned|unavailable|already owned/i.test(error.message)
          ?error.message:'Unable to process sandbox reward';
        return respond({ok:false,error:message},400);
      }
    }
    const [balance,items,owned]=await Promise.all([
      reader.from('vocabulary_reward_sandbox_wallets').select('granted_xp,spent_xp')
        .eq('student_id',studentId).single(),
      reader.from('vocabulary_reward_catalog')
        .select('reward_id,name,category,xp_price,description,icon').order('xp_price'),
      reader.from('vocabulary_reward_sandbox_owned')
        .select('reward_id,category,price_paid,equipped,acquired_at')
        .eq('student_id',studentId)
    ]);
    if(balance.error||items.error||owned.error)
      return respond({ok:false,error:'Sandbox data unavailable'},503);
    const granted=Number(balance.data.granted_xp),spent=Number(balance.data.spent_xp);
    return respond({ok:true,sandboxEnabled:true,shopMode:'sandbox',
      wallet:{granted,spent,available:Math.max(0,granted-spent)},
      rewards:items.data??[],owned:owned.data??[]});
  }catch(error){
    console.error('Sandbox shop error:',error instanceof Error?error.message:'unknown');
    return respond({ok:false,error:'Sandbox service unavailable'},503);
  }
});
