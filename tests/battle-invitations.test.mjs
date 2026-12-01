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
