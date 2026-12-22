import {buildBanks} from '../scripts/build-battle-banks.mjs';
import {equippedAvatars} from '../supabase/functions/_shared/vocabulary-avatar.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const USER='11111111-1111-4111-8111-111111111111';
const OPP='22222222-2222-4222-8222-222222222222';
const OUT='33333333-3333-4333-8333-333333333333';
const CLASS='44444444-4444-4444-8444-444444444444';
const OTHER='55555555-5555-4555-8555-555555555555';
const ADMIN='77777777-7777-4777-8777-777777777777';
const TEST='88888888-8888-4888-8888-888888888888';
const MATCH='66666666-6666-4666-8666-666666666666';
const {privateBank}=await buildBanks();
const source=readFileSync(new URL('../supabase/functions/vocabulary-battles/index.ts',import.meta.url),'utf8');
const code=stripTypeScriptTypes(source).replace(/^import .*;\n/gm,'');


function createHarness({sandbox=false,bank=privateBank,archive=[]}={}){
 let handler;
 const matches=[];
 const vocabulary_reward_owned=[USER,OPP,OUT].map((student_id,index)=>({
  student_id,reward_id:['avatar-pixel-bot','avatar-shadow-fox','avatar-aqua-shark'][index],
  category:'avatars',equipped:true,'vocabulary_reward_catalog.enabled':true
 }));
 const memberships=[
   {student_id:USER,class_id:CLASS,ended_at:null},
   {student_id:OPP,class_id:CLASS,ended_at:null},
   {student_id:OUT,class_id:OTHER,ended_at:null}
 ];
 const profiles=[
  {id:USER,role:'student',active:true,display_name:'Alpha'},
  {id:OPP,role:'student',active:true,display_name:'Bravo'},
  {id:OUT,role:'student',active:true,display_name:'Outsider'}
 ];
 const classes=[
  {id:CLASS,class_name:'G9 ESL 4',active:true},
  {id:OTHER,class_name:'G10 ESL 5',active:true}
 ];
 const teacher_classes=sandbox?[{teacher_id:ADMIN,class_id:CLASS}]:[];
 const admin_reward_sandbox_bindings=sandbox?[{admin_id:ADMIN,student_id:TEST}]:[];
 const vocabulary_reward_sandbox_wallets=sandbox?[{student_id:TEST,enabled:true}]:[];
 profiles.push({id:ADMIN,role:'admin',active:true,must_change_password:false,display_name:'Teacher'});
 function client(){
  return {
   auth:{getUser:async token=>({data:{user:{id:token}},error:null})},
   from(table){
    let op='read',payload,filters=[],orText='';
    const q={
     select(){return this;},
     eq(k,v){filters.push(['eq',k,v]);return this;},
     gt(k,v){filters.push(['gt',k,v]);return this;},
     gte(k,v){filters.push(['gte',k,v]);return this;},
     lte(k,v){filters.push(['lte',k,v]);return this;},
     is(k,v){filters.push(['eq',k,v]);return this;},
     in(k,v){filters.push(['in',k,v]);return this;},
     or(v){orText=v;return this;},
     order(){return this;},limit(){return this;},
     insert(v){op='insert';payload=v;return this;},
     update(v){op='update';payload=v;return this;},
     maybeSingle:async()=>run(true),
     single:async()=>run(true),
     then(resolve,reject){return Promise.resolve(run(false)).then(resolve,reject);}
    };
    const sources={profiles,classes,student_class_memberships:memberships,vocabulary_battles:matches,vocabulary_reward_owned,teacher_classes,admin_reward_sandbox_bindings,vocabulary_reward_sandbox_wallets};
    if(!sources[table])throw Error('Unexpected table '+table);
    function matchesFilters(item){
      if(orText){
        const pair=orText.split(',').map(x=>x.split('.eq.'));
        if(!pair.some(([key,val])=>String(item[key])===val))return false;
      }
      return filters.every(([type,k,v])=>{
       if(type==='eq')return k.endsWith('_answers')?JSON.stringify(item[k])===v:item[k]===v;
       if(type==='in')return v.includes(item[k]);
       if(type==='gt')return new Date(item[k]).getTime()>new Date(v).getTime();
       if(type==='gte')return new Date(item[k]).getTime()>=new Date(v).getTime();
       if(type==='lte')return new Date(item[k]).getTime()<=new Date(v).getTime();
       return false;
      });
    }
    function run(single){
     if(op==='insert'){
      const row={id:MATCH,status:'pending',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+600000).toISOString(),
        starts_at:null,ends_at:null,challenger_ready_at:null,opponent_ready_at:null,challenger_answers:[],opponent_answers:[],...payload};
      matches.push(row);return {data:single?row:[row],error:null};
     }
     let rows=sources[table].filter(matchesFilters);
     if(op==='update'){
       rows.forEach(row=>Object.assign(row,payload));
     }
     return {data:single?(rows[0]?structuredClone(rows[0]):null):rows.map(row=>structuredClone(row)),error:null};
    }
    return q;
   }
  };
 }
 const env={SUPABASE_URL:'https://example.test',SUPABASE_PUBLISHABLE_KEYS:'{"default":"public"}',SUPABASE_SECRET_KEYS:'{"default":"secret"}'};
 const Deno={env:{get:k=>env[k]},serve:fn=>{handler=fn;}};
 new Function('createClient','Deno','equippedAvatars',code.replace(/const ARCHIVED_PRIVATE_BANK\s*=\s*\[\];/,()=> 'const ARCHIVED_PRIVATE_BANK='+JSON.stringify(archive)+';').replace(/const CURRENT_BANK\s*=\s*\[\];/,()=> 'const CURRENT_BANK='+JSON.stringify(bank)+';'))(client,Deno,equippedAvatars);
 async function call(user,body){
  const response=await handler(new Request('https://example.test',{method:'POST',
   headers:{Authorization:'Bearer '+user, 'Content-Type':'application/json'},body:JSON.stringify(body)}));
  return {status:response.status,payload:await response.json()};
 }
 return {call,matches,teacher_classes,admin_reward_sandbox_bindings};
}

test('class listing contains only the current student own active class',async()=>{
 const h=createHarness();
 const one=await h.call(USER,{action:'classes'});
 assert.equal(one.status,200);
 assert.deepEqual(one.payload.classes,[{id:CLASS,name:'G9 ESL 4'}]);
 const other=await h.call(OUT,{action:'classes'});
 assert.deepEqual(other.payload.classes,[{id:OTHER,name:'G10 ESL 5'}]);
});

test('cross-class challenge cannot create match or change any data',async()=>{
 const h=createHarness();
 const denied=await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OUT,unitNumber:1});
 assert.equal(denied.status,403);
 assert.equal(h.matches.length,0);
 const foreign=await h.call(USER,{action:'lobby',classId:OTHER});
 assert.equal(foreign.status,403);
});

test('an unstaged server creates no new rounds', async()=>{
 const h=createHarness({bank:[]});
 const attempt=await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:1});
 assert.equal(attempt.status,503);
 assert.equal(h.matches.length,0);
});

test('two classmates share one server-owned set and cannot double-answer a question',async()=>{
 const h=createHarness();
 const create=await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:1});
 assert.equal(create.status,200);
 assert.equal(h.matches.length,1);
 assert.equal(h.matches[0].question_ids.length,10);
 const forbidden=await h.call(USER,{action:'accept',battleId:MATCH});
 assert.equal(forbidden.status,403,'only the invited student may accept');
 assert.equal(h.matches[0].status,'pending');
 const accept=await h.call(OPP,{action:'accept',battleId:MATCH});
 assert.equal(accept.status,200);assert.equal(accept.payload.status,'accepted');
 const waiting=await h.call(USER,{action:'status',battleId:MATCH});
 assert.equal(waiting.payload.question,null,'players cannot begin until both are ready');
 assert.equal(waiting.payload.startsAt,null);
 assert.equal(waiting.payload.avatarId,'avatar-pixel-bot');
 assert.equal(waiting.payload.opponentAvatarId,'avatar-shadow-fox');
 const light=await h.call(USER,{action:'status',battleId:MATCH,includeAvatars:false});
 assert.equal(light.status,200);
 assert.equal(Object.hasOwn(light.payload,'avatarId'),false);
 assert.equal(Object.hasOwn(light.payload,'opponentAvatarId'),false);
 assert.equal(light.payload.id,waiting.payload.id);
 assert.equal(light.payload.ready,waiting.payload.ready);
 const unauthorizedLight=await h.call(OUT,{action:'status',battleId:MATCH,includeAvatars:false});
 assert.equal(unauthorizedLight.status,403);
 const early=await h.call(USER,{action:'answer',battleId:MATCH,index:0,choice:0});
 assert.equal(early.status,409,'no answer allowed before both students are ready');
 const readyOne=await h.call(USER,{action:'ready',battleId:MATCH});
 assert.equal(readyOne.status,200);
 const stillWaiting=await h.call(USER,{action:'status',battleId:MATCH});
 assert.equal(stillWaiting.payload.startsAt,null);
 const readyTwo=await h.call(OPP,{action:'ready',battleId:MATCH});
 assert.equal(readyTwo.status,200);
 assert.ok(readyTwo.payload.startsAt,'second Ready schedules the shared start immediately');
 assert.equal(Date.parse(readyTwo.payload.endsAt)-Date.parse(readyTwo.payload.startsAt),60000);
 const repeated=await h.call(OPP,{action:'ready',battleId:MATCH});
 assert.equal(repeated.payload.startsAt,readyTwo.payload.startsAt,'repeated Ready cannot move countdown');
 const started=await h.call(USER,{action:'status',battleId:MATCH});
 assert.equal(started.payload.startsAt,readyTwo.payload.startsAt,'both devices receive the same start timestamp');
 assert.ok(started.payload.endsAt,'match deadline is scheduled');
 h.matches[0].starts_at=new Date(Date.now()-3000).toISOString();
 h.matches[0].ends_at=new Date(Date.now()+57000).toISOString();
 const first=await h.call(USER,{action:'status',battleId:MATCH});
 const second=await h.call(OPP,{action:'status',battleId:MATCH});
 assert.deepEqual(first.payload.question,second.payload.question);
 assert.equal('correct' in first.payload.question,false,'correct answer never sent to browser');
 const answer=await h.call(USER,{action:'answer',battleId:MATCH,index:0,choice:0});
 assert.equal(answer.status,200);
 assert.equal(h.matches[0].challenger_answers.length,1);
 assert.equal(answer.payload.progress.answered,1);
 assert.equal(answer.payload.progress.opponentAnswered,0);
 assert.equal(answer.payload.progress.score,answer.payload.points);
 assert.equal(answer.payload.progress.finished,false);
 assert.equal('correct' in answer.payload.progress.question,false);
 const nextStatus=await h.call(USER,{action:'status',battleId:MATCH});
 assert.deepEqual(answer.payload.progress.question,nextStatus.payload.question);
 const duplicate=await h.call(USER,{action:'answer',battleId:MATCH,index:0,choice:0});
 assert.equal(duplicate.status,409);
 assert.equal(h.matches[0].challenger_answers.length,1);
 const outsider=await h.call(OUT,{action:'status',battleId:MATCH});
 assert.equal(outsider.status,403);
});

test('expired battle blocks score changes even on a previously opened question',async()=>{
 const h=createHarness();
 await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:9});
 await h.call(OPP,{action:'accept',battleId:MATCH});
 await h.call(USER,{action:'ready',battleId:MATCH});
 await h.call(OPP,{action:'ready',battleId:MATCH});
 await h.call(USER,{action:'status',battleId:MATCH});
 h.matches[0].starts_at=new Date(Date.now()-65000).toISOString();
 h.matches[0].ends_at=new Date(Date.now()-5000).toISOString();
 const late=await h.call(USER,{action:'answer',battleId:MATCH,index:0,choice:0});
 assert.equal(late.status,409);
 assert.equal(h.matches[0].challenger_answers.length,0);
});

test('Battle lobby returns only equipped avatars of authorised classmates',async()=>{
 const h=createHarness();
 const {payload}=await h.call(USER,{action:'lobby',classId:CLASS});
 assert.equal(payload.avatarId,'avatar-pixel-bot');
 assert.deepEqual(payload.students,[{id:OPP,display_name:'Bravo',avatarId:'avatar-shadow-fox'}]);
});

test('bound administrator can duel assigned student; sandbox battles are unranked',async()=>{
 const h=createHarness({sandbox:true});
 assert.equal((await h.call(ADMIN,{action:'classes'})).status,200);
 assert.equal((await h.call(ADMIN,{action:'lobby',classId:OTHER})).status,403);
 assert.equal((await h.call(ADMIN,{action:'challenge',classId:CLASS,opponentId:OUT})).status,403);
 assert.equal((await h.call(ADMIN,{action:'challenge',classId:CLASS,opponentId:OPP})).status,200);
 assert.equal(h.matches[0].sandbox_match,true);
 const incoming=await h.call(OPP,{action:'incoming'});
 assert.match(incoming.payload.invitations[0].challengerName,/Teacher.*Sandbox/);
 assert.equal((await h.call(OPP,{action:'accept',battleId:MATCH})).status,200);
 assert.equal((await h.call(ADMIN,{action:'ready',battleId:MATCH})).status,200);
 assert.equal((await h.call(OPP,{action:'ready',battleId:MATCH})).status,200);
 assert.equal((await h.call(ADMIN,{action:'status',battleId:MATCH})).payload.sandboxMatch,true);
 h.matches[0].starts_at=new Date(Date.now()-5000).toISOString();
 h.matches[0].ends_at=new Date(Date.now()+55000).toISOString();
 assert.equal((await h.call(ADMIN,{action:'answer',battleId:MATCH,index:0,choice:0})).status,200);
 assert.equal((await h.call(OPP,{action:'answer',battleId:MATCH,index:0,choice:1})).status,200);
 h.matches[0].ends_at=new Date(Date.now()-1000).toISOString();
 assert.equal((await h.call(OPP,{action:'status',battleId:MATCH})).payload.finished,true);
 assert.deepEqual((await h.call(OPP,{action:'leaderboard',classId:CLASS})).payload.ranking,[]);
 h.teacher_classes.length=0;
 assert.equal((await h.call(OPP,{action:'status',battleId:MATCH})).status,409);
});
test('student can invite bound teacher but unbound administrator cannot enter',async()=>{
 const h=createHarness({sandbox:true});
 assert.equal((await h.call(OPP,{action:'challenge',classId:CLASS,opponentId:ADMIN})).status,200);
 assert.equal((await h.call(ADMIN,{action:'incoming'})).payload.invitations.length,1);
 assert.equal((await h.call(ADMIN,{action:'accept',battleId:MATCH})).status,200);
 h.admin_reward_sandbox_bindings.length=0;
 assert.equal((await h.call(ADMIN,{action:'status',battleId:MATCH})).status,403);
});

for(const students of [10,20,40]){
 test('synthetic classroom: '+students+' simultaneous students in independent duels',async t=>{
  // Separate in-memory match fixtures; all requests exercise the real Edge
  // Function handler. No hosted Supabase, student credentials or writes.
  const pairs=Array.from({length:students/2},()=>createHarness());
  const durations=[];
  const checked=async(h,user,body)=>{
   const start=performance.now();
   const response=await h.call(user,body);
   durations.push(performance.now()-start);
   assert.equal(response.status,200,JSON.stringify(response.payload));
   return response.payload;
  };
  await Promise.all(pairs.map(async h=>{
   await checked(h,USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:1});
   await checked(h,OPP,{action:'accept',battleId:MATCH});
  }));
  await Promise.all(pairs.map(async h=>{
   await Promise.all([USER,OPP].map(user=>checked(h,user,{action:'ready',battleId:MATCH})));
   const [a,b]=await Promise.all([USER,OPP].map(user=>checked(h,user,{action:'status',battleId:MATCH})));
   assert.ok(a.startsAt);assert.equal(a.startsAt,b.startsAt);assert.equal(a.endsAt,b.endsAt);
   assert.equal(Date.parse(a.endsAt)-Date.parse(a.startsAt),60000);
   h.matches[0].starts_at=new Date(Date.now()-1000).toISOString();
   h.matches[0].ends_at=new Date(Date.now()+59000).toISOString();
  }));
  for(let index=0;index<10;index++){
   await Promise.all(pairs.map(async h=>{
    const [a,b]=await Promise.all([USER,OPP].map(user=>checked(h,user,{action:'answer',battleId:MATCH,index,choice:0})));
    for(const response of [a,b]){
     assert.equal(response.progress.answered,index+1);
     if(index<9){assert.ok(response.progress.question);assert.equal('correct' in response.progress.question,false);}
     else assert.equal(response.progress.question,null);
    }
    if(index<9)assert.deepEqual(a.progress.question,b.progress.question);
   }));
  }
  await Promise.all(pairs.map(async h=>{
   const [a,b]=await Promise.all([USER,OPP].map(user=>checked(h,user,{action:'status',battleId:MATCH,includeAvatars:false})));
   assert.equal(a.finished,true);assert.equal(b.finished,true);assert.equal(a.answered,10);assert.equal(b.answered,10);
   assert.equal(a.score,b.opponentScore);assert.equal(b.score,a.opponentScore);
   assert.equal(a.outcome,'draw');assert.equal(b.outcome,'draw');
   assert.equal(h.matches[0].challenger_answers.length,10);assert.equal(h.matches[0].opponent_answers.length,10);
  }));
  durations.sort((a,b)=>a-b);
  t.diagnostic(JSON.stringify({students,duels:pairs.length,requests:durations.length,answers:students*10,p50HandlerMs:Math.round(durations[Math.floor(durations.length*.5)]*100)/100,p95HandlerMs:Math.round(durations[Math.floor(durations.length*.95)]*100)/100,scope:'in-memory handler only; not hosted/network latency'}));
 });
}


test('acceptance returns a private ready-room snapshot and is safely retryable',async()=>{
 const h=createHarness();
 await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:1});
 const accepted=await h.call(OPP,{action:'accept',battleId:MATCH});
 assert.equal(accepted.status,200);
 assert.equal(accepted.payload.match.id,MATCH);
 assert.equal(accepted.payload.match.status,'accepted');
 assert.equal(accepted.payload.match.question,null);
 assert.equal(accepted.payload.match.ready,false);
 assert.equal(accepted.payload.match.total,10);
 assert.equal('question_ids' in accepted.payload.match,false);
 assert.equal('challenger_answers' in accepted.payload.match,false);
 const expiry=h.matches[0].expires_at;
 const retry=await h.call(OPP,{action:'accept',battleId:MATCH});
 assert.equal(retry.status,200);
 assert.equal(h.matches[0].expires_at,expiry);
 assert.equal((await h.call(USER,{action:'accept',battleId:MATCH})).status,403);
 assert.equal((await h.call(OUT,{action:'accept',battleId:MATCH})).status,403);
});
test('lightweight lobby status exposes only the caller own matches and enforces class access',async()=>{
 const h=createHarness();
 await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:1});
 const pending=await h.call(OPP,{action:'lobby_status',classId:CLASS});
 assert.equal(pending.payload.pending.length,1);
 assert.equal('students' in pending.payload,false);
 await h.call(OPP,{action:'accept',battleId:MATCH});
 const active=await h.call(USER,{action:'lobby_status',classId:CLASS});
 assert.equal(active.payload.active[0].id,MATCH);
 assert.equal(active.payload.pending.length,0);
 assert.equal((await h.call(OUT,{action:'lobby_status',classId:CLASS})).status,403);
});


test('rotated private bank preserves old match scoring without offering archived questions in new rounds',async()=>{
 const active=privateBank.filter(q=>q.unit===1);
 assert.ok(active.length>=10);
 const archive=active.map(q=>({...q,id:q.id.replace('integrity-v1-','integrity-v99-')}));
 const h=createHarness({bank:active,archive});
 assert.equal((await h.call(USER,{action:'challenge',classId:CLASS,opponentId:OPP,unitNumber:1})).status,200);
 const row=h.matches[0];
 assert.ok(row.question_ids.every(id=>active.some(q=>q.id===id.split(':')[0])));
 const old=archive[0];
 row.question_ids=[old.id+':0123'];
 assert.equal((await h.call(OPP,{action:'accept',battleId:MATCH})).status,200);
 await h.call(USER,{action:'ready',battleId:MATCH});
 await h.call(OPP,{action:'ready',battleId:MATCH});
 row.starts_at=new Date(Date.now()-1000).toISOString();
 row.ends_at=new Date(Date.now()+59000).toISOString();
 const status=await h.call(USER,{action:'status',battleId:MATCH});
 assert.equal(status.payload.question.prompt,old.prompt);
 assert.equal('correct' in status.payload.question,false);
 const answer=await h.call(USER,{action:'answer',battleId:MATCH,index:0,choice:old.correct});
 assert.equal(answer.status,200);
 assert.equal(answer.payload.points,100);
 row.ends_at=new Date(Date.now()-1000).toISOString();
 const finished=await h.call(USER,{action:'status',battleId:MATCH});
 assert.equal(finished.payload.score,100);
 assert.equal(finished.payload.finished,true);
});
