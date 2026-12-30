import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp } from '../src/app.js';

test('Classes receives active teacher/admin candidates while Accounts separates students and staff', async t => {
  const profiles = [
    { id:'caller', display_name:'Synthetic Caller', school_email:'caller@example.test', role:'admin', active:true },
    { id:'teacher', display_name:'Synthetic Teacher', school_email:'teacher@example.test', role:'teacher', active:true },
    { id:'admin', display_name:'Synthetic Admin', school_email:'admin@example.test', role:'admin', active:true },
    { id:'inactive-teacher', display_name:'Inactive Teacher', role:'teacher', active:false },
    { id:'inactive-admin', display_name:'Inactive Admin', role:'admin', active:false },
    { id:'student', display_name:'Synthetic Student', school_email:'student@example.test', role:'student', active:true }
  ];
  const listeners = new Map();
  let holdRefresh = false;
  let releaseRefresh;
  const pendingRefresh = new Promise(resolve => { releaseRefresh = resolve; });
  const intervals = [];
  const setInterval = globalThis.setInterval;
  t.mock.method(globalThis, 'setInterval', (...args) => {
    const timer = setInterval(...args);
    intervals.push(timer);
    return timer;
  });
  t.after(() => intervals.forEach(clearInterval));
  const root = { querySelector:() => null, innerHTML:'', addEventListener:(type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]) };
  const previous = globalThis.document;
  t.after(() => { globalThis.document = previous; });
  globalThis.document = { getElementById:() => root, addEventListener() {} };
  const client = {
    auth:{ getUser:async () => ({ data:{ user:{ id:'caller' } }, error:null }) },
    rpc() { throw new Error('Activity is outside this test'); },
    functions:{ invoke:async () => ({ data:{ ok:true }, error:null }) },
    from(table) { return {
      select() { return this; }, eq() { return this; }, order() { return this; },
      single:async () => ({ data:profiles[0], error:null }),
      then(resolve,reject) { return (holdRefresh ? pendingRefresh : Promise.resolve()).then(() => ({ data:table === 'profiles' ? profiles : [], error:null })).then(resolve,reject); }
    }; }
  };
  const click = async (action, data = {}) => { const target = { dataset:{ action, ...data }, closest(selector) { return selector === '[data-action]' ? this : null; } }; for (const listener of listeners.get('click')) await listener({ target }); };
  await bootApp(client);
  await click('admin');
  await click('admin-section-classes');
  const options = root.innerHTML.match(/<select name="teacherId" required>([\s\S]*?)<\/select>/)?.[1] ?? '';
  assert.match(options, /value="teacher"/);
  assert.match(options, /value="admin">Synthetic Admin — admin@example\.test \(Admin\)/);
  assert.doesNotMatch(options, /value="(?:inactive-teacher|inactive-admin|student)"/);
  await click('admin-section-accounts');
  const studentDirectory = root.innerHTML.match(/<section class="admin-directory-section">([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.doesNotMatch(studentDirectory, /data-user-id="(?:caller|admin|inactive-admin)"/);
  assert.match(root.innerHTML, /data-user-id="admin"/);
  holdRefresh = true;
  await click('admin-set-active', { userId:'teacher', nextActive:'false' });
  let opened = false;
  const opening = click('admin-section-classes').then(() => { opened = true; });
  await new Promise(resolve => setImmediate(resolve));
  if (!opened) {
    releaseRefresh();
    await opening;
    assert.fail('Class assignment controls waited for the unresolved background refresh.');
  }
  await opening;
  const updatedOptions = root.innerHTML.match(/<select name="teacherId" required>([\s\S]*?)<\/select>/)?.[1] ?? '';
  assert.doesNotMatch(updatedOptions, /value="teacher"/, 'deactivation takes effect before the background refresh resolves');
  assert.match(updatedOptions, /value="admin"/);
  releaseRefresh();
});
