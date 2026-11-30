import test from 'node:test';
import assert from 'node:assert/strict';
import { renderLoginCards } from '../src/admin/credential-print.js';
import { renderLogin } from '../src/views/login.js';

test('printable login cards contain only the student login details needed for handout', () => {
  const html = renderLoginCards([
    { displayName:'Synthetic Student', email:'student@example.test', temporaryPassword:'TigerRiver42' }
  ], 'G9 ESL', 'https://hub.example.test/');
  const card = html.match(/<article class="student-login-card">([\s\S]*?)<\/article>/)?.[1];
  assert.ok(card);
  assert.deepEqual(card.replace(/<[^>]+>/g, ' ').trim().split(/\s+/), [
    'Synthetic', 'Student', 'Email', '/', 'username', 'student@example.test', 'Password', 'TigerRiver42'
  ]);
  assert.match(html, /data-action="admin-print-credentials"/);
  assert.doesNotMatch(card, /teacher note|admin note|hub\.example\.test/i);
});

test('printable login cards escape credential text before rendering', () => {
  const html = renderLoginCards([{ displayName:'<img src=x onerror=1>', email:'safe@example.test', temporaryPassword:'CloudRiver42' }], 'Class', 'https://hub.example.test/');
  assert.doesNotMatch(html, /<img src=x onerror=1>/);
  assert.match(html, /&lt;img src=x onerror=1&gt;/);
});

test('partial class credential issuance clearly lists failed students outside the printable cards', () => {
  const html = renderLoginCards(
    [{ displayName:'Created Student', email:'created@example.test', temporaryPassword:'CloudRiver42' }],
    'G9 ESL',
    'https://hub.example.test/',
    [{ displayName:'Failed Student', email:'failed@example.test', reason:'Unable to set student password.' }]
  );
  assert.match(html, /1 login card created; 1 student failed/i);
  assert.match(html, /Failed Student/);
  assert.match(html, /Unable to set student password/);
  assert.match(html, /data-credential-failures/);
  const printablePage = html.match(/<section class="student-login-page">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(printablePage);
  assert.doesNotMatch(printablePage, /Failed Student|failed@example\.test/);
  assert.doesNotMatch(html, /failed@example\.test/);
});

test('failure details escape student names and omit raw backend diagnostics', () => {
  const html = renderLoginCards([], 'Class', '', [{
    displayName:'<img src=x onerror=1>', email:'private@example.test',
    reason:'database exception: internal_account_table'
  }]);
  assert.match(html, /&lt;img src=x onerror=1&gt;/);
  assert.match(html, /Unable to finish updating the account/);
  assert.doesNotMatch(html, /<img src=x|private@example\.test|internal_account_table/);
});

test('normal login tells students to ask their teacher instead of offering self-service reset', () => {
  const root = { innerHTML:'' };
  renderLogin(root);
  assert.match(root.innerHTML, /Lost your login details\? Ask your teacher\./);
  assert.doesNotMatch(root.innerHTML, /data-action="forgot-password"/);
});
