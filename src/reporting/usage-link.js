// Only a fixed, non-sensitive reporting destination is accepted from the URL.
export function takeVocabularyUsageLink(location, history) {
  if (!location || new URLSearchParams(location.search ?? '').get('report') !== 'vocabulary') return false;
  history?.replaceState(null, '', location.pathname);
  return true;
}
