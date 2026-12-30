import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:4173';
const storageKey = 'igcse-hub:public-demo:v1';
const viewports = [[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [320, 700]];

for (const [width, height] of viewports) {
  test(`shared Class Battles arena at ${width} × ${height}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    const blocked = [];
    const errors = [];
    await page.route('**/*', route => {
      const request = route.request();
      if (request.url().startsWith(origin + '/') && request.method() === 'GET' &&
          !['fetch', 'xhr', 'websocket'].includes(request.resourceType()) &&
          !/battle-invitations\.js|battles-production\.js|\/src\/supabase\.js/.test(request.url())) {
        return route.continue();
      }
      blocked.push(request.url());
      return route.abort();
    });
    page.on('websocket', socket => blocked.push(socket.url()));
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript(key => {
      Math.random = () => 0.5;
      localStorage.setItem('sb-battle-qa-auth-token', 'sentinel');
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
        version: 1, owned: ['avatar-neon-runner', 'gold-frame', 'pixel-badge', 'word-explorer', 'sparkle'],
        equipped: { avatars: 'avatar-neon-runner', frames: 'gold-frame', badges: 'pixel-badge', titles: 'word-explorer', effects: 'sparkle' }
      }));
    }, storageKey);
    await page.clock.install();
    await page.goto(origin + '/demo.html' + (width === 768 ? '#vocabulary' : ''));
    const intro = page.getByRole('dialog', { name: 'How to earn school merits' });
    if (width === 768) {
      await expect(intro).toBeVisible();
      await intro.getByRole('button', { name: 'Got it!' }).click();
      await expect(intro).toHaveCount(0);
    }
    await page.getByRole('link', { name: /class battles|enter arena/i }).first().click();
    const arena = page.locator('#battlesApp');
    const button = name => arena.getByRole('button', { name });
    const heading = name => arena.getByRole('heading', { name });
    const capture = async label => {
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath('demo-evidence', label + '.png'), animations: 'disabled', fullPage: true });
    };
    const choose = async name => {
      await arena.locator('.battle-picker__trigger').filter({ hasText: /select your opponent|leni vale|milo fenwick|esme lowen/i }).click();
      await button(name).click();
    };
    await expect(heading('Vocabulary Battles')).toBeVisible();
    await expect(arena.locator('.battle-challenge-versus .has-frame')).toBeVisible();
    await expect(arena.locator('.battle-challenge-versus [data-cosmetic-effect="sparkle"]')).toBeVisible();
    const portraits = arena.locator('.battle-table-wrap .battle-avatar--equipped');
    await expect(portraits).toHaveCount(10);
    expect(await portraits.evaluateAll(items => items.every(item => {
      const frame = item.getBoundingClientRect();
      const portrait = item.firstElementChild.getBoundingClientRect();
      const badge = item.querySelector('.vocab-student-identity__badge').getBoundingClientRect();
      return portrait.top >= frame.top && portrait.bottom <= frame.bottom && badge.bottom <= frame.bottom;
    }))).toBe(true);
    await capture('01-landing');
    const picker = arena.locator('.battle-picker__trigger').filter({ hasText: 'Select your opponent' });
    await picker.click();
    await expect(arena.getByRole('group', { name: 'Choose a classmate options' }).getByRole('button')).toHaveCount(11);
    await expect(button('Joss Emberly · Offline')).toBeVisible();
    await capture('02-classmate-selection');
    await button('Leni Vale · Online').click();
    await page.clock.fastForward(10_000);
    await expect(button('Accept challenge')).toBeVisible();
    await capture('03-incoming-invitation');
    if (width === 768) {
      await button('Accept challenge').click();
    } else {
      await button('Decline').click();
      await expect(button('Accept challenge')).toHaveCount(0);
      await button(/send challenge/i).click();
      await expect(heading('Waiting for Leni Vale')).toBeVisible();
      await capture('04-outgoing-invitation');
      await button('Cancel invitation').click();
      await expect(heading('Invitation cancelled')).toBeVisible();
      await button('Back to challenges').click();
      await button(/send challenge/i).click();
      await expect(heading('Waiting for Leni Vale')).toBeVisible();
      await page.clock.fastForward(3000);
    }
    await expect(heading('Ready for the showdown?')).toBeVisible();
    await button(/i’m ready/i).click();
    await page.clock.fastForward(3000);
    await expect(heading('Get ready!')).toBeVisible();
    await capture('05-countdown');
    await page.clock.fastForward(5100);
    const answers = arena.locator('[data-battle-act="answer"]');
    await expect(answers).toHaveCount(4);
    await capture('06-active-battle');
    await page.clock.fastForward(5000);
    await expect(arena.locator('[data-rival-progress]')).toContainText('1 / 10');
    const firstScore = arena.locator('[data-own-score]');
    await answers.first().click();
    await expect(arena.getByRole('status')).toHaveText(/Correct!|Keep going/);
    await expect(firstScore).toContainText(/^(0|100) PTS$/);
    await page.clock.fastForward(61_000);
    await expect(heading('GOOD BATTLE')).toBeVisible();
    await capture('07-results');
    const stats = () => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.battles, storageKey);
    expect(await stats()).toMatchObject({ played: 1, wins: 0 });
    await page.clock.fastForward(61_000);
    expect(await stats()).toMatchObject({ played: 1 });
    await button('Rematch').click();
    await expect(arena.locator('.battle-wait--invited')).toBeVisible();
    await arena.getByRole('link', { name: 'Vocabulary Builder' }).click();
    await expect(page.getByRole('button', { name: 'How to Earn Merits' })).toBeVisible();
    if (width !== 768) {
      await expect(intro).toBeVisible();
      await intro.getByRole('button', { name: 'Got it!' }).click();
    }
    await expect(intro).toHaveCount(0);
    await page.clock.fastForward(70_000);
    expect(await stats()).toMatchObject({ played: 1 });
    await page.getByRole('link', { name: /class battles|enter arena/i }).first().click();
    await expect(heading('Vocabulary Battles')).toBeVisible();
    await choose('Esme Lowen · Away');
    await button(/send challenge/i).click();
    await expect(heading('Waiting for Esme Lowen')).toBeVisible();
    await page.clock.fastForward(3000);
    await expect(heading('Invitation declined')).toBeVisible();
    await page.reload();
    await expect(heading('Vocabulary Battles')).toBeVisible();
    expect(await stats()).toMatchObject({ played: 1 });
    await page.getByRole('button', { name: 'Reset Demo' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, Demo Student' })).toBeVisible();
    expect(await page.evaluate(key => [localStorage.getItem(key), localStorage.getItem('sb-battle-qa-auth-token')], storageKey)).toEqual([null, 'sentinel']);
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
  });
}

for (const [opponent, random, outcome] of [
  ['Leni Vale', 0.5, 'A DRAW!'],
  ['Milo Fenwick', 0.6, 'VICTORY!']
]) {
  test(`full round against ${opponent} renders ${outcome} and awards no XP`, async ({ page }) => {
    await page.addInitScript(value => { Math.random = () => value; }, random);
    await page.clock.install();
    await page.goto(origin + '/demo.html#battle');
    await page.locator('.battle-picker__trigger').filter({ hasText: 'Select your opponent' }).click();
    await page.getByRole('button', { name: opponent + ' · Online' }).click();
    await page.getByRole('button', { name: /send challenge/i }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for ' + opponent })).toBeVisible();
    await page.clock.fastForward(3000);
    await page.getByRole('button', { name: /i’m ready/i }).click();
    await page.clock.fastForward(3000);
    await expect(page.locator('[data-countdown]')).toBeVisible();
    await page.clock.fastForward(5100);
    const answers = await page.evaluate(async () => {
      const { buildDemoRound } = await import('/src/demo/battles.js');
      return (await buildDemoRound(1)).map(question => question.answer);
    });
    for (const correct of answers) {
      await page.locator(`[data-choice="${correct}"]`).click();
      await expect(page.getByText('Correct! +100 points')).toBeVisible();
    }
    await page.clock.fastForward(53_000);
    await expect(page.getByRole('heading', { name: outcome })).toBeVisible();
    await expect(page.getByText('10 / 10 correct · 10 answered · No XP gained or lost')).toBeVisible();
    await page.getByRole('button', { name: /return to arena/i }).click();
    await expect(page.getByRole('heading', { name: 'Vocabulary Battles' })).toBeVisible();
    await page.getByRole('link', { name: 'Demo Hub' }).click();
    await expect(page.getByText('4,200 demo XP')).toBeVisible();
  });
}

test('production arena renders and uses its authenticated adapter with fictional fixtures', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const calls = [];
  await page.exposeFunction('battleFixtureCall', action => { calls.push(action); });
  await page.route('**/src/supabase.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      const player = { id: 'fixture-player', display_name: 'Demo Student', role: 'student', active: true };
      const opponent = { id: 'fixture-peer', display_name: 'Leni Vale', avatarId: 'avatar-neon-runner' };
      const arena = { id: 'fixture-class', name: 'Demo ESL Class' };
      const roster = [opponent, { id: 'fixture-inviter', display_name: 'Nia Ashcombe', avatarId: 'avatar-lunar-mage' }];
      const invite = { id: 'incoming', status: 'pending', challenger_id: 'fixture-inviter', opponent_id: player.id, unit_number: 1 };
      const ranking = [{ id: opponent.id, name: opponent.display_name, avatarId: opponent.avatarId, wins: 9, played: 13, score: 7600 }];
      const question = { id: 'fixture-question', prompt: 'What does “opponent” mean?', options: [
        'someone you compete against', 'a referee in a game', 'a person who cheers you on', 'the winner of a tournament'
      ] };
      let pending = [];
      let status = 'pending';
      let startsAt;
      let endsAt;
      let finished = false;
      let score = 0;
      export async function getSupabaseClient() {
        await window.battleFixtureCall('auth');
        return {
          auth: { getUser: async () => ({ data: { user: player } }) },
          from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: player }) }) }) }),
          functions: { invoke: async (name, { body }) => {
            await window.battleFixtureCall(name + ':' + body.action);
            const snapshot = () => ({
              id: 'fixture-match', classId: arena.id, className: arena.name, unitNumber: 1, status,
              challengerId: player.id, challengerName: player.display_name, opponentName: opponent.display_name,
              avatarId: 'avatar-classic-explorer', opponentAvatarId: opponent.avatarId,
              startsAt, endsAt, ready: Boolean(startsAt), opponentReady: Boolean(startsAt),
              finished, outcome: finished ? 'lost' : null,
              answered: score ? 1 : 0, opponentAnswered: finished ? 10 : 0,
              score, opponentScore: finished ? 700 : null, total: 10,
              question: !finished && startsAt && Date.now() >= startsAt ? question : null
            });
            let data = {};
            switch (body.action) {
              case 'classes': data = { classes: [arena] }; break;
              case 'lobby': data = { me: player.id, students: roster, pending, active: [], avatarId: 'avatar-classic-explorer' }; break;
              case 'lobby_status': data = { pending, active: [] }; break;
              case 'leaderboard': data = { ranking }; break;
              case 'challenge': data = { id: 'fixture-match' }; break;
              case 'decline': pending = []; break;
              case 'ready': startsAt = Date.now() + 5000; endsAt = startsAt + 60000; break;
              case 'status': data = snapshot(); break;
              case 'answer': score = 100; finished = true; data = { correct: true, progress: snapshot() }; break;
            }
            return { data: { ...data, serverNow: Date.now() } };
          } }
        };
      }
      window.battleFixture = {
        invite: () => { pending = [invite]; },
        accept: () => { status = 'accepted'; }
      };
    `
  }));
  await page.clock.install();
  await page.goto(origin + '/vocabulary-battles.html');
  const capture = async label => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath('demo-evidence', label + '.png'), fullPage: true, animations: 'disabled' });
  };
  await expect(page.getByRole('heading', { name: 'Weekly Champions' })).toBeVisible();
  await capture('01-landing');
  await page.locator('.battle-picker__trigger').filter({ hasText: 'Select your opponent' }).click();
  await capture('02-classmate-selection');
  await page.getByRole('button', { name: 'Leni Vale' }).click();
  await page.getByRole('button', { name: /send challenge/i }).focus();
  await page.evaluate(() => window.battleFixture.invite());
  await page.clock.runFor(2100);
  await expect(page.getByRole('button', { name: 'Accept challenge' })).toBeVisible();
  await capture('03-incoming-invitation');
  await page.getByRole('button', { name: 'Decline' }).click();
  await page.getByRole('button', { name: /send challenge/i }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for Leni Vale' })).toBeVisible();
  await capture('04-outgoing-invitation');
  await page.evaluate(() => window.battleFixture.accept());
  await page.clock.runFor(2100);
  await page.getByRole('button', { name: /i’m ready/i }).click();
  await expect(page.locator('[data-countdown]')).toBeVisible();
  await capture('05-countdown');
  await page.clock.runFor(6000);
  await expect(page.locator('[data-choice]')).toHaveCount(4);
  await capture('06-active-battle');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('08-mobile-battle');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-choice="0"]').click();
  await expect(page.getByRole('heading', { name: 'GOOD BATTLE' })).toBeVisible();
  await capture('07-results');
  for (const action of ['classes', 'lobby', 'leaderboard', 'decline', 'challenge', 'status', 'ready', 'answer']) {
    expect(calls).toContain('vocabulary-battles:' + action);
  }
  expect(calls).toContain('auth');
});

test('shop equipment appears in the arena and leaving or resetting a live duel cancels settlement', async ({ page }) => {
  await page.addInitScript(() => { Math.random = () => 0.5; });
  page.on('dialog', dialog => dialog.accept());
  await page.clock.install();
  await page.goto(origin + '/demo.html#shop');
  await page.getByRole('button', { name: /^Avatars \(/ }).click();
  const avatar = page.locator('article[data-reward-id="avatar-pixel-bot"]');
  await avatar.getByRole('button', { name: 'Claim' }).click();
  await avatar.getByRole('button', { name: 'Equip' }).click();
  const hub = page.getByRole('link', { name: 'Demo Hub' });
  const arena = page.getByRole('link', { name: 'Class Battles', exact: true });
  await hub.click();
  await arena.click();
  await expect(page.locator('.battle-challenge-player').first().locator('img[src*="avatar-pixel-bot"]')).toBeVisible();

  async function startDuel() {
    await page.locator('.battle-picker__trigger').filter({ hasText: 'Select your opponent' }).click();
    await page.getByRole('button', { name: 'Leni Vale · Online' }).click();
    await page.getByRole('button', { name: /send challenge/i }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for Leni Vale' })).toBeVisible();
    await page.clock.fastForward(3000);
    await page.getByRole('button', { name: /i’m ready/i }).click();
    await page.clock.fastForward(3000);
    await expect(page.locator('[data-countdown]')).toBeVisible();
    await page.clock.fastForward(5100);
    await expect(page.locator('[data-choice]')).toHaveCount(4);
  }

  await startDuel();
  await hub.click();
  await expect(page.getByRole('heading', { name: 'Welcome, Demo Student' })).toBeVisible();
  await page.clock.fastForward(70_000);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).battles.played, storageKey)).toBe(0);
  await arena.click();
  await startDuel();
  await page.getByRole('button', { name: 'Reset Demo' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Demo Student' })).toBeVisible();
  await page.clock.fastForward(70_000);
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
});
