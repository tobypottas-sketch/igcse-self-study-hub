// Unit photography and PNG-only fallback rendering: Units 1-12 render local WebP photographs from the authoritative registry;
// unshipped future units (e.g. Unit 20) render no artwork until registered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allGraphicNames, withShippedGraphics } from '../src/vocabulary/graphics-registry.js';
import { renderVocabularyUnit, renderVocabularyHome } from '../src/vocabulary/views.js';
import { STUDY_ART_KEYS, unitArtSvg } from '../src/vocabulary/study-art-svg.js';

const html = render => { const target = { innerHTML:'' }; render(target); return target.innerHTML; };
const home = n => html(target => renderVocabularyHome(target, { displayName:'A', units:[{ unitNumber:n, unitTitle:'T', mastered:0, total:50 }] }));
const unit = n => html(target => renderVocabularyUnit(target, { unitNumber:n, unitTitle:'T', progress:null }));

test('Unit 6 has a registered photograph and needs no inline SVG fallback', () => {
  assert.equal(unitArtSvg(6), '');
  assert.ok(!STUDY_ART_KEYS.units.includes(6));
  assert.match(home(6), /<span class="vocab-unit-card__art has-png has-photo" data-unit-art="6" data-art-slot aria-hidden="true"><img class="study-art__png vocab-unit-photo__img" data-art-png data-unit-photo="6" src="assets\/vocabulary\/unit-photos\/unit-06-640\.webp" srcset="assets\/vocabulary\/unit-photos\/unit-06-640\.webp 640w, assets\/vocabulary\/unit-photos\/unit-06-1600\.webp 1600w" sizes="[^"]+" width="640" height="360" alt="" decoding="async" loading="eager" fetchpriority="high"/);
  const page = unit(6);
  assert.match(page, /<figure class="vocab-unit-hero__art has-png has-photo" data-unit-hero-art="6" data-art-slot aria-hidden="true"><img class="study-art__png vocab-unit-photo__img" data-art-png data-unit-photo="6" src="assets\/vocabulary\/unit-photos\/unit-06-1600\.webp" /);
  assert.doesNotMatch(page, /<svg class="study-art__svg[^>]*vocab-unit-hero__art-image/);
});

test('the Unit 6 hero gets the photographic art classes', () => {
  assert.match(unit(6), /<section class="vocab-unit-hero has-study-art has-png-art has-photo-art">/);
});

test('an unshipped future unit with no photograph or SVG renders no artwork at all', () => {
  withShippedGraphics(['units/unit-06.png'], () => {
    for (const n of [13, 20]) {
      assert.doesNotMatch(home(n), /data-unit-art|<img class="study-art__png"[^>]*unit/, `Unit ${n} home card`);
      const page = unit(n);
      assert.doesNotMatch(page, /data-unit-hero-art|has-png-art|has-photo-art|<img class="study-art__png"[^>]*unit/, `Unit ${n} hero`);
      assert.match(page, /<section class="vocab-unit-hero">/);
    }
  });
});

test('Units 1–5 keep their SVG fallback behind the local WebP photograph', () => {
  for (let n = 1; n <= 5; n++) {
    const pad = String(n).padStart(2, '0');
    const cardHtml = home(n);
    const heroHtml = unit(n);
    assert.match(cardHtml, new RegExp(`data-unit-art="${n}"[^>]*><svg [^>]*>.*<img[^>]*src="assets/vocabulary/unit-photos/unit-${pad}-640\\.webp"`, 's'));
    assert.match(heroHtml, new RegExp(`data-unit-hero-art="${n}"[^>]*><svg [^>]*>.*<img[^>]*src="assets/vocabulary/unit-photos/unit-${pad}-1600\\.webp"`, 's'));
  }
});
