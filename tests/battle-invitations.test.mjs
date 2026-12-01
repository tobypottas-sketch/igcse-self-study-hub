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
  globalThis.window={addEventListener(){},removeEventListener(){},open:()=>({location:{replace:url=>destination=url},close(){}})};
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
    listeners.visibilitychange();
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
