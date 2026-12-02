// A shipped Unit PNG must render even when the unit has no inline SVG fallback (Unit 6 has none: study-art-svg.js defines fallbacks for Units 1–5 only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { allGraphicNames, unitPngName, withShippedGraphics } from '../src/vocabulary/graphics-registry.js';
import { renderVocabularyUnit, renderVocabularyHome } from '../src/vocabulary/views.js';
import { STUDY_ART_KEYS, unitArtSvg } from '../src/vocabulary/study-art-svg.js';

const html = render => { const target = { innerHTML:'' }; render(target); return target.innerHTML; };
const home = n => html(target => renderVocabularyHome(target, { displayName:'A', units:[{ unitNumber:n, unitTitle:'T', mastered:0, total:50 }] }));
const unit = n => html(target => renderVocabularyUnit(target, { unitNumber:n, unitTitle:'T', progress:null }));

test('Unit 6 has a shipped PNG but no inline SVG fallback, and the renderer does not need one', () => {
  assert.equal(unitArtSvg(6), '');
  assert.ok(!STUDY_ART_KEYS.units.includes(6));
  withShippedGraphics(allGraphicNames(), () => {
    assert.match(home(6), /<span class="vocab-unit-card__art has-png" data-unit-art="6" data-art-slot aria-hidden="true"><picture data-art-delivery><source type="image\/webp"[^>]*><img class="study-art__png" data-art-png src="assets\/vocabulary\/units\/unit-06\.png\?v=study-group-optimized-v1" width="1672" height="411" alt="" decoding="async" loading="eager" fetchpriority="high" draggable="false"><\/picture><\/span>/);
    const page = unit(6);
    assert.match(page, /<figure class="vocab-unit-hero__art has-png" data-unit-hero-art="6" data-art-slot aria-hidden="true"><picture data-art-delivery><source type="image\/webp"[^>]*><img class="study-art__png" data-art-png src="assets\/vocabulary\/units\/unit-06\.png\?v=study-group-optimized-v1" width="1672" height="411" alt="" decoding="async" loading="eager" fetchpriority="high" draggable="false"><\/picture><\/figure>/);
    assert.doesNotMatch(page, /<svg class="study-art__svg[^>]*vocab-unit-hero__art-image/);
  });
});

test('the Unit 6 hero gets the art classes when only a PNG exists', () => {
  withShippedGraphics(allGraphicNames(), () => assert.match(unit(6), /<section class="vocab-unit-hero has-study-art has-png-art">/));
  withShippedGraphics([], () => { const page = unit(6); assert.match(page, /<section class="vocab-unit-hero">/); assert.doesNotMatch(page, /data-unit-hero-art|has-png-art/); });
});

test('an unshipped unit with no SVG renders no artwork at all', () => {
  withShippedGraphics(['units/unit-06.png'], () => { // only Unit 6 is shipped here; Units 8+ are not
    for (const n of [8, 12, 20]) {
      assert.doesNotMatch(home(n), /data-unit-art|<img class="study-art__png"[^>]*units\//, `Unit ${n} home card`);
      const page = unit(n);
      assert.doesNotMatch(page, /data-unit-hero-art|has-png-art|<img class="study-art__png"/, `Unit ${n} hero`);
      assert.match(page, /<section class="vocab-unit-hero">/);
    }
  });
});

test('Units 1–5 retain both SVG art slots and only add picture markup when their PNG ships', () => {
  const stripPictureDelivery = markup => markup
    .replace(/<picture data-art-delivery>[\s\S]*?<\/picture>/g, '')
    .replace(/ has-png(?:-art)?(?=[" ])/g, '')
    .replace(/ data-art-slot(?= aria-hidden)/g, '');
  for (let n = 1; n <= 5; n++) {
    const render = () => [home(n), unit(n)];
    const fallback = withShippedGraphics([], render);
    const shipped = withShippedGraphics([unitPngName(n)], render);
    for (const [i, art] of [`data-unit-art="${n}"`, `data-unit-hero-art="${n}"`].entries()) {
      const slot = fallback[i].split(art)[1];
      assert.ok(slot, `Unit ${n} has a fallback artwork slot`);
      assert.match(slot, /^[^>]*><svg /);
      assert.doesNotMatch(fallback[i], /<picture data-art-delivery>/);
      assert.match(shipped[i], /<picture data-art-delivery><source type="image\/webp"/);
      assert.equal(stripPictureDelivery(shipped[i]), stripPictureDelivery(fallback[i]), `Unit ${n}: delivery preserves SVG and other markup`);
    }
  }
});
