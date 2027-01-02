const scalar = value => Array.isArray(value) ? value[0] : value;
const string = value => {
    value = scalar(value);
    if (typeof value !== 'string') return '';
    let result = value.trim().slice(0, 4096);
    // slice() can cut an emoji in half and then the tag ends in a broken character
    if (/[\uD800-\uDBFF]$/.test(result)) result = result.slice(0, -1);
    return result;
};
const integer = value => {
    value = scalar(value);
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff ? n : null;
};
const first = (...values) => values.find(value => value !== undefined && value !== null && value !== '');

export function buildMvMetadataTags(metadata = {}, trackData = null) {
    if (!metadata || typeof metadata !== 'object') metadata = {};
    const supplied = trackData?.tags || {};
    const tags = { stik: [6] };
    const addText = (key, value) => { const s = string(value); if (s) tags[key] = [s]; };
    const addID = (key, value) => { const n = integer(value); if (n) tags[key] = [n]; };
    addText('\xa9nam', first(supplied['\xa9nam'], metadata.title));
    addText('\xa9ART', first(supplied['\xa9ART'], metadata.artist));
    addText('aART', first(supplied.aART, metadata.albumArtist, metadata.artist));
    const genres = first(supplied['\xa9gen'], metadata.genreNames, metadata.genre);
    if (genres !== undefined) {
        const values = (Array.isArray(genres) ? genres : [genres]).map(string).filter(Boolean);
        if (values.length) tags['\xa9gen'] = [...new Set(values)];
    }
    const date = first(supplied['\xa9day'], metadata.releaseDate, metadata.year);
    addText('\xa9day', typeof date === 'number' && Number.isInteger(date) && date >= 1000 && date <= 9999 ? String(date) : date);
    addText('sonm', first(supplied.sonm, metadata.sortTitle, metadata.title));
    addText('soar', first(supplied.soar, metadata.sortArtist, metadata.artist));
    const rating = scalar(first(supplied.rtng, metadata.rating, metadata.contentRating));
    if (rating !== undefined) tags.rtng = [rating === 1 || rating === '1' || rating === 'explicit' ? 1 :
        rating === 2 || rating === '2' || rating === 'clean' ? 2 : 0];
    addID('cnID', first(supplied.cnID, metadata.mvId, metadata.videoId));
    addID('geID', first(supplied.geID, metadata.genreId));
    const isrc = string(first(supplied['----:com.apple.iTunes:ISRC'], metadata.isrc)).toUpperCase();
    if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) tags['----:com.apple.iTunes:ISRC'] = [isrc];
    return tags;
}

// decoded size, not what the catalog says. used to be always 1,
// so a 640x480 video was tagged HD
export function withMvVideoDefinition(tags, width, height) {
    const result = { ...tags };
    delete result.hdvd;
    if (Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0) {
        // wide films can be under 720 lines high and still be HD, so check the width too
        result.hdvd = [Math.max(width, height) >= 1280 || Math.min(width, height) >= 720 ? 1 : 0];
    }
    return result;
}
