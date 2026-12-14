import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { UNIT_PHOTOS, SUPPORT_PHOTOS, allUnitPhotoNumbers, unitPhoto, unitPhotoDelivery, supportPhotoDelivery } from '../src/vocabulary/unit-photos.js';
import { renderVocabularyHome, renderVocabularyUnit } from '../src/vocabulary/views.js';

const root = path => new URL(`../${path}`, import.meta.url);

test('all 14 unit photographs exist locally as WebP 640w and 1600w assets with credits manifest', () => {
  assert.deepEqual(allUnitPhotoNumbers(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  const credits = readFileSync(root('assets/vocabulary/unit-photos/CREDITS.md'), 'utf8');
  for (const n of allUnitPhotoNumbers()) {
    const photo = unitPhoto(n);
    assert.ok(photo, `Unit ${n} registered`);
    assert.ok(credits.includes(String(photo.pexelsId)), `CREDITS.md documents Pexels ID ${photo.pexelsId}`);
    for (const src of [photo.cardSrc, photo.masterSrc]) {
      assert.ok(!/^https?:\/\//i.test(src), `${src} must be local`);
      const file = root(src);
      assert.ok(existsSync(file), `${src} exists on disk`);
      const bytes = readFileSync(file);
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', `${src} RIFF header`);
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', `${src} WEBP header`);
      assert.ok(statSync(file).size > 5_000 && statSync(file).size < 400_000, `${src} reasonable size`);
    }
    const card = unitPhotoDelivery(n, { hero: false });
    const hero = unitPhotoDelivery(n, { hero: true });
    assert.equal(card.src, photo.cardSrc);
    assert.equal(hero.src, photo.masterSrc);
    assert.equal(card.width, 640);
    assert.equal(card.height, 360);
    assert.equal(hero.width, 1600);
    assert.equal(hero.height, 900);
    assert.ok(card.srcset.includes('640w') && card.srcset.includes('1600w'));
  }
  assert.equal(unitPhoto(0), null);
  assert.equal(unitPhoto(15), null);
  assert.ok(!existsSync(root('.github/workflows/prepare-unit-photography.yml')), 'temporary workflow removed');
});

test('home cards and unit overview heroes render photographic layout uniformly for Units 1–14', () => {
  const units = allUnitPhotoNumbers().map(n => ({ unitNumber: n, unitTitle: UNIT_PHOTOS[n].title, mastered: n, total: 50 }));
  const homeRoot = { innerHTML: '' };
  renderVocabularyHome(homeRoot, { displayName: 'Student', units });
  assert.equal((homeRoot.innerHTML.match(/vocab-unit-card--photo/g) ?? []).length, 14);
  assert.equal((homeRoot.innerHTML.match(/data-unit-photo="/g) ?? []).length, 14);
  assert.doesNotMatch(homeRoot.innerHTML, /pexels\.com/i, 'zero external Pexels requests in rendered markup');

  for (const n of allUnitPhotoNumbers()) {
    const unitRoot = { innerHTML: '' };
    renderVocabularyUnit(unitRoot, {
      unitNumber: n, unitTitle: UNIT_PHOTOS[n].title,
      progress: { mastered: 5, total: 50, needsAnotherLook: 1, reviewDue: 2, stages: {} },
      pathwayStates: {}
    });
    assert.match(unitRoot.innerHTML, /vocab-unit-hero has-study-art has-png-art has-photo-art/);
    assert.match(unitRoot.innerHTML, /vocab-unit-hero__body/);
    assert.match(unitRoot.innerHTML, new RegExp(`data-unit-photo="${n}"`));
    assert.match(unitRoot.innerHTML, /pathways\/meaning\.png/, 'pathway illustrations remain unchanged');
  }
});

test('vocabulary.html, admin-sandbox.html, and demo.html share vocabulary-unit-photos.css', () => {
  for (const page of ['vocabulary.html', 'admin-sandbox.html', 'demo.html']) {
    const html = readFileSync(root(page), 'utf8');
    assert.match(html, /vocabulary-unit-photos\.css\?v=unit-photos-v1/, `${page} loads shared photographic stylesheet`);
  }
});

test('Mixed Practice and Vocabulary Bank support banners use local 16:9 WebP photography with credits', () => {
  const credits = readFileSync(root('assets/vocabulary/unit-photos/CREDITS.md'), 'utf8');
  for (const id of ['mixed-practice', 'vocabulary-bank']) {
    const photo = SUPPORT_PHOTOS[id];
    assert.ok(photo, `${id} registered`);
    assert.ok(credits.includes(String(photo.pexelsId)), `CREDITS.md documents Pexels ID ${photo.pexelsId}`);
    for (const src of [photo.cardSrc, photo.masterSrc]) {
      assert.ok(!/^https?:\/\//i.test(src), `${src} must be local`);
      const file = root(src);
      assert.ok(existsSync(file), `${src} exists on disk`);
      const bytes = readFileSync(file);
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    }
    const delivery = supportPhotoDelivery(id);
    assert.equal(delivery.width, 640);
    assert.equal(delivery.height, 360);
    assert.ok(delivery.srcset.includes('640w') && delivery.srcset.includes('1600w'));
  }
  const unitRoot = { innerHTML: '' };
  renderVocabularyUnit(unitRoot, { unitNumber: 1, unitTitle: 'Sports and Free Time', progress: { mastered: 0, total: 50, needsAnotherLook: 0, reviewDue: 0, stages: {} }, pathwayStates: {} });
  assert.match(unitRoot.innerHTML, /support-mixed-practice-640\.webp/);
  assert.match(unitRoot.innerHTML, /support-vocabulary-bank-640\.webp/);
  assert.doesNotMatch(unitRoot.innerHTML, /assets\/support\/(?:mixed-practice|vocabulary-bank)\.png/);
  assert.doesNotMatch(unitRoot.innerHTML, /pexels\.com/i);
  assert.match(unitRoot.innerHTML, /data-action="start-mixed-review"/);
  assert.match(unitRoot.innerHTML, /data-minutes="5"/);
  assert.match(unitRoot.innerHTML, /data-action="view-all-words"/);
});
