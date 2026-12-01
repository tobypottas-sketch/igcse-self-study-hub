import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';

const psqlArgs = ['-XqAt', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'vocabulary_xp_fixture', '-v', 'ON_ERROR_STOP=1'];
const student = '00000000-0000-0000-0000-000000000091';
const other = '00000000-0000-0000-0000-000000000092';

function query(sql) {
  const result = spawnSync('psql', [...psqlArgs, '-c', sql], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return result.stdout.trim();
}

function session(name) {
  const child = spawn('psql', psqlArgs, {
    env: { ...process.env, PGAPPNAME: name },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let output = '';
  let errors = '';
  child.stdout.setEncoding('utf8').on('data', text => { output += text; });
  child.stderr.setEncoding('utf8').on('data', text => { errors += text; });
  const closed = new Promise(resolve => child.on('close', code => resolve({ code, output, errors })));
  return { child, closed, output: () => output };
}

async function until(check) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (check()) return;
    await pause(100);
  }
  assert.fail('Expected database lock state was not observed');
}

const writer = session('xp-test-writer');
const settleA = session('xp-test-settle-a');
const settleB = session('xp-test-settle-b');
try {
  writer.child.stdin.write(`
    set idle_in_transaction_session_timeout = '20s';
    begin;
    select vocabulary_xp_private.record_credits('${student}',
      '[{"category":"mission","earning_key":"concurrent-fixture","xp":15}]'::jsonb);
    \\echo writer-ready
  `);
  await until(() => writer.output().includes('writer-ready'));
  for (const session of [settleA, settleB]) {
    session.child.stdin.end(`
      set statement_timeout = '15s';
      select vocabulary_xp_private.settle_wallet('${student}');
    `);
  }
  await until(() => query(`
    select count(*) from pg_stat_activity
    where application_name in ('xp-test-settle-a', 'xp-test-settle-b') and wait_event_type = 'Lock'
  `) === '2');

  // The same student serialises. An unrelated student can fund their legacy
  // wallet while the writer and both settlement requests remain in flight.
  assert.equal(query(`
    set statement_timeout = '2s';
    select public.sync_verified_vocabulary_reward_wallet('${other}', 11)->>'available';
  `), '11');

  writer.child.stdin.end('commit;\n');
  const completed = await Promise.all([writer.closed, settleA.closed, settleB.closed]);
  for (const result of completed) assert.equal(result.code, 0, result.errors);
  for (const result of completed.slice(1)) {
    const entitlement = JSON.parse(result.output);
    assert.equal(entitlement.verifiedEarned, 260);
    assert.equal(entitlement.spent, 55);
    assert.equal(entitlement.available, 205);
    assert.equal(entitlement.pending, 0);
  }
} finally {
  for (const { child } of [writer, settleA, settleB]) {
    if (child.exitCode === null) child.kill();
  }
}
console.log('PostgreSQL verified same-student settlement serialization and independent student funding');
