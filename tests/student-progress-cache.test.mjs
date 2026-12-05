import test from 'node:test';
import assert from 'node:assert/strict';
import { createReportingCache } from '../src/reporting/snapshot-cache.js';

test('simultaneous loads join one read and receive the latest partial snapshot',async()=>{
  const cache=createReportingCache();
  const received=[];
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const first=cache.load('teacher:mine:week',async publish=>{
    publish('roster');
    await wait;
    return 'complete';
  });
  await Promise.resolve();
  const second=cache.load('teacher:mine:week',()=>assert.fail('duplicate query'),value=>received.push(value));
  assert.equal(first,second);
  assert.deepEqual(received,['roster']);
  release();
  assert.equal(await second,'complete');
  assert.equal(cache.get('teacher:mine:week').value,'complete');
  assert.equal(cache.get('teacher:mine:month'),undefined);
  assert.equal(cache.get('admin:all:week'),undefined);
});

test('scope revocation discards late snapshots even when a new request reuses the key',async()=>{
  const cache=createReportingCache();
  let release;
  const pending=cache.load('scope',()=>new Promise(resolve=>{release=resolve;}));
  await Promise.resolve();
  cache.clear();
  await cache.load('scope',async()=> 'new');
  release('old');
  await pending;
  assert.equal(cache.get('scope').value,'new');
});

test('timeouts retain the previous snapshot and access denial drops it',async()=>{
  const cache=createReportingCache();
  await cache.load('scope',async()=> 'previous');
  await assert.rejects(cache.load('scope',async()=>{throw {code:'57014'};}));
  assert.equal(cache.get('scope').value,'previous');
  await assert.rejects(cache.load('scope',async()=>{throw {code:'42501'};}));
  assert.equal(cache.get('scope'),undefined);
});
