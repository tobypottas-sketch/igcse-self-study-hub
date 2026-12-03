import test from 'node:test';
import assert from 'node:assert/strict';
import {startBattleInvitations} from '../src/vocabulary/battle-invitations.js';
class Element {
  constructor(){this.children=[];this.style={};this.events={};}
  setAttribute(){}
  append(...children){this.children.push(...children);}
  replaceChildren(){this.children=[];}
  addEventListener(name,fn){this.events[name]=fn;}
  remove(){this.removed=true;}
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('recipient accepts while a poll is pending; stale poll cannot restore invitation',async()=>{
  const original={document:globalThis.document,window:globalThis.window,location:globalThis.location};
  const body=new Element(), listeners={}, calls=[];
  let resolvePoll, destination, stop;
  const inv={id:'fixture',challengerName:'Student A',unitNumber:4,expiresAt:new Date(Date.now()+60000).toISOString()};
  globalThis.document={body,hidden:false,createElement:()=>new Element(),addEventListener:(n,f)=>listeners[n]=f,removeEventListener:()=>{}};
  globalThis.location={href:'https://example.test/hub/vocabulary.html'};
  globalThis.window={addEventListener(n,f){listeners[n]=f;},removeEventListener(){},open:()=>({location:{replace:url=>destination=url},close(){}})};
  let reads=0;
  const client={functions:{invoke:async(name,{body})=>{
    calls.push(body.action);
    if(body.action==='incoming'&&++reads===2)return new Promise(resolve=>resolvePoll=resolve);
    return {data:{ok:true,invitations:[inv]},error:null};
  }}};
  try{
    stop=startBattleInvitations(client,{role:'student',active:true});
    await flush();
    const host=body.children[0],card=host.children[0];
    assert.ok(card);
    assert.equal(card.children[0].textContent,'⚔  BATTLE INVITATION');
    assert.equal(card.children[1].children[0].textContent,'Student A');
    assert.equal(card.children[1].children[1].children[1].textContent,'UNIT 4');
    const [accept,decline,dismiss]=card.children[3].children;
    assert.equal(accept.style.gridColumn,'1 / -1');
    assert.equal(accept.style.minHeight,'48px');
    assert.equal(decline.style.minHeight,'44px');
    assert.equal(dismiss.style.minHeight,'44px');
    assert.equal(card.children[3].style.gridTemplateColumns,'minmax(0,1fr) minmax(0,1fr)');
    listeners.online();
    await flush();
    assert.ok(resolvePoll);
    await card.children[3].children[0].events.click();
    assert.equal(destination,'https://example.test/hub/vocabulary-battles.html?invite=fixture');
    assert.equal(globalThis.location.href,'https://example.test/hub/vocabulary.html');
    resolvePoll({data:{ok:true,invitations:[inv]},error:null});
    await flush();
    assert.deepEqual(host.children,[]);
    assert.deepEqual(calls,['incoming','incoming','accept']);
  }finally{stop?.();Object.assign(globalThis,original);}
});

test('hidden and cached documents do not poll, restoration is single-flight, and logout clears the listener',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const original={document:globalThis.document,window:globalThis.window};
  const body=new Element(), listeners={}, windowEvents={};
  const set=(target,name,fn)=>{target[name]=fn;};
  const remove=(target,name)=>{delete target[name];};
  globalThis.document={body,hidden:true,createElement:()=>new Element(),
    addEventListener:(n,f)=>set(listeners,n,f),removeEventListener:n=>remove(listeners,n)};
  globalThis.window={addEventListener:(n,f)=>set(windowEvents,n,f),
    removeEventListener:n=>remove(windowEvents,n)};
  let requests=0,resolve,authChange,unsubscribed=false;
  const client={
    auth:{onAuthStateChange(fn){authChange=fn;return {data:{subscription:{unsubscribe(){unsubscribed=true;}}}};}},
    functions:{invoke(){requests++;return new Promise(r=>{resolve=r;});}}
  };
  const stop=startBattleInvitations(client,{id:'fixture',role:'student',active:true});
  try{
    await flush();
    assert.equal(requests,0);
    document.hidden=false;
    listeners.visibilitychange();
    assert.equal(requests,1);
    windowEvents.pagehide({persisted:true});
    listeners.visibilitychange();
    assert.equal(requests,1);
    windowEvents.pageshow({persisted:true});
    resolve({data:{ok:true,invitations:[{
      id:'stale-after-cache',challengerName:'Classmate',unitNumber:4,expiresAt:new Date(Date.now()+60000).toISOString()
    }]}});
    await flush();
    assert.deepEqual(body.children[0].children,[]);
    t.mock.timers.tick(14000);
    assert.equal(requests,2);
    authChange('SIGNED_OUT',null);
    resolve({data:{ok:true,invitations:[]}});
    await flush();
    t.mock.timers.tick(60000);
    assert.equal(requests,2);
    assert.equal(unsubscribed,true);
    assert.equal(body.children[0].removed,true);
  }finally{stop();Object.assign(globalThis,original);}
});

test('active practice receives an invitation after a failed read and reconnect, despite clock skew',async()=>{
  const original={document:globalThis.document,window:globalThis.window,location:globalThis.location};
  const body=new Element(), events={}, listeners={};
  const practice=new Element();practice.answer='unfinished answer';body.append(practice);
  globalThis.document={body,hidden:false,createElement:()=>new Element(),addEventListener:(n,f)=>listeners[n]=f,removeEventListener(){}};
  globalThis.window={addEventListener:(n,f)=>events[n]=f,removeEventListener:n=>delete events[n]};
  globalThis.location={href:'https://example.test/hub/vocabulary.html'};
  const serverNow=Date.now()-3600000;
  const inv={id:'clock-skew',challengerName:'Classmate',unitNumber:4,expiresAt:new Date(serverNow+60000).toISOString()};
  let reads=0,stop;
  try{
    stop=startBattleInvitations({functions:{invoke:async()=>{
      reads++;
      if(reads===1)return {error:new Error('Network unavailable')};
      return {data:{ok:true,serverNow,invitations:[inv]}};
    }}},{role:'student',active:true});
    await flush();
    assert.equal(body.children[1].children.length,0);
    events.online();
    await flush();
    assert.equal(reads,2);
    const message=body.children[1].children[0].children[1];
    assert.equal(message.children[0].textContent,'Classmate');
    assert.equal(message.children[1].children[0].textContent,'has challenged you');
    assert.equal(message.children[1].children[1].textContent,'UNIT 4');
    assert.equal(body.children[0],practice);
    assert.equal(practice.answer,'unfinished answer');
    stop();
    assert.equal(events.online,undefined);
    assert.equal(events.focus,undefined);
  }finally{stop?.();Object.assign(globalThis,original);}
});
