import { buildMvMetadataTags } from './mvmetadata.js';

// runs in the browser. tried it on the server twice, but Apple 403s some Cloudflare locations
// (Hong Kong and Tokyo in Nov 2026, but Singapore was fine).
// returns null on any failure and then the server tags stay
const LOOKUP_LIMIT = 512 * 1024;
const LOOKUP_TIMEOUT = 8000;
const RATINGS = { explicit: 1, cleaned: 2, notExplicit: 0 };

export function mvLookupUrl(id, storefront) {
    id = String(id ?? '');
    if (!/^\d{1,20}$/.test(id) || typeof storefront !== 'string' || !/^[a-z]{2}$/.test(storefront)) return null;
    return `https://itunes.apple.com/lookup?id=${id}&country=${storefront}`;
}

async function boundedJson(response) {
    const reader = response.body.getReader(), parts = [];
    let size = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read(); if (done) break;
            size += value.length;
            if (size > LOOKUP_LIMIT) return null;
            parts.push(value);
        }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const bytes = new Uint8Array(size); let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.length; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export async function fetchMvLookup(id, storefront, signal, fetchImpl = globalThis.fetch) {
    const url = mvLookupUrl(id, storefront);
    if (!url || signal?.aborted || typeof fetchImpl !== 'function') return null;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, LOOKUP_TIMEOUT);
    signal?.addEventListener('abort', abort, { once: true });
    try {
        const response = await fetchImpl(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); return null; }
        const json = await boundedJson(response);
        return json && typeof json === 'object' && !Array.isArray(json) ? json : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
    }
}

export function withMvLookupTags(tags, lookup, id) {
    const current = tags && typeof tags === 'object' ? tags : {};
    const rows = Array.isArray(lookup?.results) ? lookup.results : [];
    const track = rows.find(row => String(row?.trackId) === String(id) && (!row.kind || row.kind === 'music-video'));
    if (!track) return current;
    const rating = Object.hasOwn(RATINGS, track.trackExplicitness) ? RATINGS[track.trackExplicitness] : undefined;
    return buildMvMetadataTags({
        mvId: id, title: track.trackName, artist: track.artistName,
        genreNames: track.primaryGenreName ? [track.primaryGenreName] : undefined,
        releaseDate: track.releaseDate, rating
    }, { tags: current });
}
