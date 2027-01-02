export function toNumber(value) {
  if (value == null) return null;
  const number = Number(value);
  return isNaN(number) ? null : number;
}

export function numberPair(number, total) {
  const pair = [toNumber(number) ?? 0, toNumber(total) ?? 0];
  return pair[0] || pair[1] ? [pair] : null;
}

export function pickText(source, keys) {
  for (const key of keys) {
    const text = String(source?.[key] ?? '').trim();
    if (text) return text;
  }
  return null;
}

export function ratingTag(contentRating) {
  return [contentRating === 'explicit' ? 1 : contentRating === 'clean' ? 2 : 0];
}

export function releaseDay(value) {
  return String(value || '').trim().split('T')[0] || null;
}

export function albumDetails(attributes = {}) {
  return {
    upc: attributes.upc,
    recordLabel: attributes.recordLabel,
    copyright: attributes.copyright,
    releaseDate: releaseDay(attributes.releaseDate),
    albumArtistName: pickText(attributes, ['albumArtistName', 'artistName']),
    editorialNotes: attributes.editorialNotes,
    isCompilation: attributes.isCompilation || false,
    trackCount: attributes.trackCount ?? null,
    discCount: attributes.discCount ?? null
  };
}

export function withoutEmptyTags(tags) {
  return Object.fromEntries(Object.entries(tags).filter(([, value]) => value?.[0] != null));
}
