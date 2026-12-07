// Single authoritative registry for Vocabulary Builder unit photographs.
// Shared by Student Vocabulary Builder, Teacher/Admin Student Sandbox, and Public Demo.
// All assets are hosted locally as WebP (zero external runtime requests).

export const UNIT_PHOTO_ROOT = 'assets/vocabulary/unit-photos';

export const UNIT_PHOTO_SIZES = Object.freeze({
  card: Object.freeze({ width: 640, height: 360 }),
  master: Object.freeze({ width: 1600, height: 900 })
});

const pad2 = n => String(Math.trunc(Number(n))).padStart(2, '0');

const entry = (unitNumber, title, pexelsId, focalPoint = '50% 50%', heroFocalPoint = focalPoint) => {
  const slug = `unit-${pad2(unitNumber)}`;
  return Object.freeze({
    unitNumber,
    title,
    pexelsId,
    sourceUrl: `https://www.pexels.com/photo/${pexelsId}/`,
    licence: 'https://www.pexels.com/license/',
    cardSrc: `${UNIT_PHOTO_ROOT}/${slug}-640.webp`,
    masterSrc: `${UNIT_PHOTO_ROOT}/${slug}-1600.webp`,
    cardWidth: UNIT_PHOTO_SIZES.card.width,
    cardHeight: UNIT_PHOTO_SIZES.card.height,
    width: UNIT_PHOTO_SIZES.master.width,
    height: UNIT_PHOTO_SIZES.master.height,
    focalPoint,
    heroFocalPoint
  });
};

export const UNIT_PHOTOS = Object.freeze({
  1: entry(1, 'Sports and Free Time', 34015721, '50% 50%'),
  2: entry(2, 'Digital Life', 7236612, '50% 45%'),
  3: entry(3, 'Food', 5971866, '50% 50%'),
  4: entry(4, 'Transport', 5665053, '50% 55%'),
  5: entry(5, 'Holidays', 32175157, '55% 50%'),
  6: entry(6, 'Learning and Study Skills', 9490246, '45% 50%'),
  7: entry(7, 'Interviews', 5668863, '50% 25%'),
  8: entry(8, 'Work', 9242850, '50% 24%'),
  9: entry(9, 'Communication', 6829486, '50% 28%'),
  10: entry(10, 'Education', 8617741, '50% 24%'),
  11: entry(11, 'Human Achievements', 13169503, '50% 35%'),
  12: entry(12, 'Organisations and Volunteers', 6590928, '50% 26%')
});

const failedPhotos = new Set();

export function reportUnitPhotoFailure(src) {
  if (src) failedPhotos.add(String(src));
}

export function unitPhoto(unitNumber) {
  const num = Number(unitNumber);
  if (!Number.isInteger(num)) return null;
  return UNIT_PHOTOS[num] ?? null;
}

export function allUnitPhotoNumbers() {
  return Object.keys(UNIT_PHOTOS).map(Number);
}

export function unitPhotoDelivery(unitNumber, { hero = false } = {}) {
  const photo = unitPhoto(unitNumber);
  if (!photo) return null;
  const src = hero ? photo.masterSrc : photo.cardSrc;
  if (failedPhotos.has(src)) return null;
  const width = hero ? photo.width : photo.cardWidth;
  const height = hero ? photo.height : photo.cardHeight;
  const srcset = `${photo.cardSrc} ${photo.cardWidth}w, ${photo.masterSrc} ${photo.width}w`;
  const sizes = hero
    ? '(max-width: 860px) 94vw, (max-width: 1180px) 44vw, 520px'
    : '(max-width: 620px) 94vw, (max-width: 960px) 46vw, 380px';
  const focalPoint = hero ? photo.heroFocalPoint : photo.focalPoint;
  return { src, srcset, sizes, width, height, focalPoint, unitNumber: photo.unitNumber };
}

const supportEntry = (id, title, pexelsId, alt) => Object.freeze({
  id,
  title,
  pexelsId,
  alt,
  sourceUrl: `https://www.pexels.com/photo/${pexelsId}/`,
  licence: 'https://www.pexels.com/license/',
  cardSrc: `${UNIT_PHOTO_ROOT}/support-${id}-640.webp`,
  masterSrc: `${UNIT_PHOTO_ROOT}/support-${id}-1600.webp`,
  cardWidth: UNIT_PHOTO_SIZES.card.width,
  cardHeight: UNIT_PHOTO_SIZES.card.height,
  width: UNIT_PHOTO_SIZES.master.width,
  height: UNIT_PHOTO_SIZES.master.height
});

export const SUPPORT_PHOTOS = Object.freeze({
  'mixed-practice': supportEntry(
    'mixed-practice',
    'Mixed Practice',
    5306450,
    'Two students reviewing vocabulary notes together with a laptop at a study desk'
  ),
  'vocabulary-bank': supportEntry(
    'vocabulary-bank',
    'Vocabulary Bank',
    9158766,
    'A student writing vocabulary notes in a notebook beside an open reference book'
  )
});

export function supportPhotoDelivery(id) {
  const photo = SUPPORT_PHOTOS[id] ?? null;
  if (!photo) return null;
  return {
    src: photo.cardSrc,
    srcset: `${photo.cardSrc} ${photo.cardWidth}w, ${photo.masterSrc} ${photo.width}w`,
    sizes: '(max-width: 860px) 92vw, 520px',
    width: photo.cardWidth,
    height: photo.cardHeight,
    alt: photo.alt
  };
}
