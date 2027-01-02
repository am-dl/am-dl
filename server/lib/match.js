const MAX_LENGTH_DIFFERENCE = 3000;

const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const same = (a, b) => normalize(a) !== '' && normalize(a) === normalize(b);
const explicit = attributes => attributes.contentRating === 'explicit';

function sameRelease(type, source, candidate) {
  if (!candidate || !same(source.name, candidate.name) || !same(source.artistName, candidate.artistName)) return false;
  if (explicit(source) !== explicit(candidate)) return false;
  if (type === 'albums') return source.trackCount > 0 && source.trackCount === candidate.trackCount;
  return Math.abs(source.durationInMillis - candidate.durationInMillis) <= MAX_LENGTH_DIFFERENCE;
}

function prefer(rows, test) {
  const hits = rows.filter(row => test(row.attributes));
  return hits.length ? hits : rows;
}

// in English, because titles are translated per country and wouldn't match
export async function findMatch(get, type, id, from, to) {
  const original = await get(from, `${type}/${id}`, { l: 'en-US' });
  const source = original?.data?.[0]?.attributes;
  if (!source) return null;
  const term = [source.artistName, source.name, type === 'songs' ? source.albumName : ''].filter(Boolean).join(' ');
  const found = await get(to, 'search', { term, types: type, limit: '25', l: 'en-US' });
  const rows = found?.results?.[type]?.data;
  let matches = (Array.isArray(rows) ? rows : []).filter(row => /^\d{1,20}$/.test(row?.id) && sameRelease(type, source, row.attributes));
  matches = prefer(matches, row => same(source.albumName, row.albumName));
  const code = type === 'albums' ? 'upc' : 'isrc';
  matches = prefer(matches, row => source[code] && source[code] === row[code]);
  return matches[0]?.id || null;
}
