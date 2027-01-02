import { secureFetch } from './secure-fetch.js';
import { STOREFRONT_IDS } from './ids.js';
import { appleHeaders, CATALOG_URL, USER_AGENT } from './apple.js';
import { getFreshDeveloperToken } from './token.js';
import { buildMvMetadataTags } from '../../src/processing/mv/mvmetadata.js';

async function publicJson(service, url, headers, signal) {
    const response = await secureFetch(service, url, { headers, signal });
    if (!response.ok) { await response.body?.cancel(); throw new Error('Catalog lookup failed'); }
    return response.json();
}
// null = Apple didn't tell us. with false the user would be told the video can't be
// streamed when the lookup just failed
export async function musicVideoStreamable(id, storefront, signal, env = {}) {
    if (!/^\d{1,20}$/.test(id) || !/^[a-z]{2}$/.test(storefront)) return null;
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(8000)].filter(Boolean));
    try {
        const token = await getFreshDeveloperToken(env, timeout);
        const catalog = await publicJson('catalog', `${CATALOG_URL}/${storefront}/music-videos/${id}`, appleHeaders(env, token), timeout);
        const video = (Array.isArray(catalog?.data) ? catalog.data : []).find(item => item?.id === id && item.type === 'music-videos');
        const attrs = video?.attributes;
        if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return null;
        return Boolean(attrs.playParams && typeof attrs.playParams === 'object');
    } catch {
        signal?.throwIfAborted();
        return null;
    }
}

export async function musicVideoTags(id, storefront, signal, env = {}) {
    signal?.throwIfAborted();
    if (!/^\d{1,20}$/.test(id) || !/^[a-z]{2}$/.test(storefront)) throw new Error('Invalid catalog identity');
    const sfID = STOREFRONT_IDS[storefront];
    if (!sfID) throw new Error('Unknown storefront');
    const header = `${sfID},32 t:music31`;
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)].filter(Boolean));
    // no iTunes lookup here. Apple 403s some Cloudflare locations.
    // the page does it (see mv/lookup.js)
    const responses = await Promise.allSettled([
        publicJson('publicVideo', `https://music.apple.com/music-video/${id}`, { 'User-Agent': USER_AGENT, 'X-Apple-Store-Front': header }, timeout),
        (async () => {
            const token = await getFreshDeveloperToken(env, timeout);
            const query = new URLSearchParams({ include: 'albums,genres', 'fields[albums]': 'name,artistName' });
            return publicJson('catalog', `${CATALOG_URL}/${storefront}/music-videos/${id}?${query}`, appleHeaders(env, token), timeout);
        })()
    ]);
    signal?.throwIfAborted();
    const [store, catalog] = responses.map(r => r.status === 'fulfilled' && r.value && typeof r.value === 'object' ? r.value : {});
    const pageValue = store.storePlatformData?.['product-dv']?.results?.[id];
    const page = pageValue && typeof pageValue === 'object' && !Array.isArray(pageValue) &&
        (pageValue.id === undefined || String(pageValue.id) === id) ? pageValue : null;
    const video = (Array.isArray(catalog.data) ? catalog.data : []).find(item => item?.id === id && item.type === 'music-videos');
    if (!page && !video) throw new Error('Catalog metadata unavailable');
    const attrs = video?.attributes || {}, relationships = video?.relationships || {};
    const albums = (Array.isArray(relationships.albums?.data) ? relationships.albums.data : []).filter(a => a && a.type === 'albums');
    const album = albums.find(a => attrs.albumName && a.attributes?.name === attrs.albumName) ||
        (!attrs.albumName && albums.length === 1 ? albums[0] : null);
    const metadata = {
        mvId: id,
        title: attrs.name || page?.name,
        artist: attrs.artistName || page?.artistName,
        albumArtist: attrs.albumArtistName || album?.attributes?.artistName,
        sortTitle: page?.nameSortValue || attrs.name,
        sortArtist: page?.artistNameSortValue || attrs.artistName,
        genreNames: attrs.genreNames || page?.genreNames,
        releaseDate: attrs.releaseDate || page?.releaseDate,
        // the catalog omits contentRating for unrated videos. that is iTunes rating 0
        contentRating: video ? attrs.contentRating || 0 : undefined,
        genreId: page?.genres?.[0]?.genreId || relationships.genres?.data?.[0]?.id,
        isrc: attrs.isrc
    };
    return { tags: buildMvMetadataTags(metadata), incomplete: !page || !video };
}
