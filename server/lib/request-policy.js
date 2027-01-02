const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && /^\d{1,20}$/.test(String(value));
const flag = value => value === '0' || value === '1';
const bool = value => typeof value === 'boolean';
const region = value => typeof value === 'string' && /^[a-z]{2}$/i.test(value);
const text = value => typeof value === 'string' && value.length <= 4096 && !value.includes('\0');
const link = value => {
    if (!text(value) || !/^https:\/\/(?:beta\.|classical\.)?music\.apple\.com\//i.test(value)) return false;
    try {
        return /^\/(?:[a-z]{2}\/)?(?:songs?|album|music-video)\//i.test(new URL(value).pathname);
    } catch { return false; }
};

export const ATMOS_CODECS = ['atmos', 'binaural', 'downmix'];
export const ARTWORK_KINDS = ['song', 'album', 'video'];

const lyrics = { id, unsynced: flag, syllable: flag, variant: v => ['original', 'translation', 'pronunciation'].includes(v) };
const aac = { trackId: id, title: text, artist: text, link };

function fields(data, schema) {
    return Object.entries(data).every(([name, value]) => Object.hasOwn(schema, name) && schema[name](value));
}

function record(raw, schema, required) {
    try {
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
        return required.every(k => Object.hasOwn(data, k)) && fields(data, schema);
    } catch { return false; }
}

const routes = {
    '/api/metadata/song': { id, storefront: region },
    '/api/metadata/album': { id, storefront: region },
    '/api/metadata/video': { id, storefront: region },
    '/api/metadata/track': { id, albumId: id },
    '/api/artwork': { id, kind: v => ARTWORK_KINDS.includes(v) },
    '/api/lyrics': lyrics,
    '/api/media': { target: v => text(v) && v.length > 0 },
    '/api/prepare/aac': {},
    '/api/prepare/mv': { q: raw => record(raw, { url: link, quality: v => ['4k', '1080p'].includes(v), tag: bool }, ['url']) },
    '/api/prepare/atmos': { q: raw => record(raw, {
        id, codec: v => ATMOS_CODECS.includes(v), album_id: id, song_name: text, artist_name: text
    }, ['id', 'codec']) }
};

export function validQuery(path, params) {
    const schema = routes[path];
    if (!schema) return false;
    const input = Object.fromEntries(params);
    if (Object.keys(input).length !== [...params].length) return false;
    const required = ['id', 'target', 'q'].find(key => Object.hasOwn(schema, key));
    return (!required || Object.hasOwn(input, required)) && fields(input, schema);
}

export function validBody(raw) {
    return record(raw, aac, ['trackId']);
}
