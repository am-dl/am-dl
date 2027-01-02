import { escapeHtml } from './utils.js';
import { STOREFRONT } from './storefront.js';
import { buildLink } from './links.js';

const urlInput = document.getElementById('urlInput');
const mainContainer = document.getElementById('mainContainer');
export const searchDropdown = document.getElementById('search-dropdown');

const FROST_HTML = `<div class="search-dropdown-frost"><div class="frost-layer"></div><div class="frost-layer"></div><div class="frost-layer"></div></div>`;
const SEARCH_CATALOG_LIMIT = 50;
const SEARCH_COVER_PX = 60;
const SEARCH_COVER_MAX_BYTES = 96 * 1024;
const SEARCH_COVER_TIMEOUT_MS = 1400;
const SEARCH_KIND_LABEL = Object.freeze({
    track: 'Song',
    album: 'Album',
    video: 'Music Video'
});

let searchCoverObjectUrls = [];
let searchDebounceTimer = null;
let searchAbortController = null;
let activeSearchIndex = -1;
let currentSearchResults = [];

export function isSearchOpen() {
    return searchDropdown.classList.contains('open');
}

export function closeSearchDropdown() {
    searchDropdown.classList.remove('open');
    mainContainer.classList.remove('search-open');
    activeSearchIndex = -1;
    clearSearchCovers();
}

function openSearchDropdown() {
    if (searchDropdown.innerHTML.trim() !== '') {
        searchDropdown.classList.add('open');
        mainContainer.classList.add('search-open');
    }
}

function selectSearchResult(item) {
    if (!item || !item.link) return;
    urlInput.value = item.link;
    closeSearchDropdown();
    urlInput.focus();
}

function parseSearchQuery(query) {
    const categories = new Map([
        ['album', 'album'], ['albums', 'album'],
        ['song', 'track'], ['songs', 'track'],
        ['music video', 'video'], ['music videos', 'video'], ['mv', 'video']
    ]);
    let kind = null;
    const term = String(query || '').replace(/"\s*(albums?|songs?|music\s+videos?|mv)\s*"(?=\s|$)|“\s*(albums?|songs?|music\s+videos?|mv)\s*”(?=\s|$)/giu, (quoted, straight, curly) => {
        const category = categories.get((straight ?? curly).trim().toLowerCase().replace(/\s+/gu, ' '));
        if (!category) return quoted;
        kind = category;
        return ' ';
    });
    return { term: (kind ? term.replace(/\s+/gu, ' ') : term).trim(), kind };
}

function clearSearchCovers() {
    for (const url of searchCoverObjectUrls) {
        try { URL.revokeObjectURL(url); } catch {}
    }
    searchCoverObjectUrls = [];
}

function expandCoverThumb(url, size = SEARCH_COVER_PX) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    return raw.replace(/\d+x\d+bb/i, `${size}x${size}bb`);
}

function toCatalogHit(raw, country) {
    if (!raw || typeof raw !== 'object') return null;

    const isAlbum = (raw.wrapperType === 'collection' || raw.collectionType === 'Album') && !raw.kind;
    const kind = isAlbum ? 'album' : raw.kind === 'song' ? 'track' : raw.kind === 'music-video' ? 'video' : null;
    const id = isAlbum ? raw.collectionId : raw.trackId;
    if (!kind || !id) return null;

    const link = kind === 'track' && raw.collectionId
        ? `${buildLink('album', raw.collectionId, country)}?i=${id}`
        : buildLink(kind === 'track' ? 'song' : kind, id, country);
    return {
        kind,
        id: String(id),
        title: String((isAlbum ? raw.collectionName : raw.trackName) || '').trim() || 'Unknown',
        artist: String(raw.artistName || '').trim() || 'Unknown',
        link,
        coverKey: expandCoverThumb(raw.artworkUrl100 || raw.artworkUrl60),
        coverSrc: ''
    };
}

function buildCatalogHits(rows, country, kind = null) {
    const buckets = { track: [], album: [], video: [] };
    const seen = new Set();

    for (const row of rows) {
        const hit = toCatalogHit(row, country);
        if (!hit) continue;
        if (kind && hit.kind !== kind) continue;
        const dedupeKey = `${hit.kind}:${hit.id}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        if (buckets[hit.kind].length >= SEARCH_CATALOG_LIMIT) continue;
        buckets[hit.kind].push(hit);
    }

    // keep Apple's order. our own title sorting made results worse
    if (kind) return buckets[kind];

    const ordered = [];
    const pushFirst = (kind) => {
        if (buckets[kind].length) ordered.push(buckets[kind].shift());
    };
    pushFirst('track');
    pushFirst('album');
    pushFirst('video');
    while (buckets.track.length || buckets.album.length || buckets.video.length) {
        pushFirst('track');
        pushFirst('track');
        pushFirst('track');
        pushFirst('album');
        pushFirst('album');
        pushFirst('album');
        pushFirst('video');
    }
    return ordered.slice(0, SEARCH_CATALOG_LIMIT);
}

async function fetchCatalogSearch(term, country, signal, kind = null) {
    const shared = {
        term,
        country,
        media: 'music',
        limit: String(SEARCH_CATALOG_LIMIT),
        lang: 'en_us',
        version: '2'
    };

    const buildUrl = (entity) => {
        const params = new URLSearchParams({ ...shared, entity });
        return `https://itunes.apple.com/search?${params.toString()}`;
    };

    const entity = { track: 'song', album: 'album', video: 'musicVideo' }[kind];
    if (entity) {
        const response = await fetch(buildUrl(entity), { signal });
        if (!response.ok) throw new Error(`catalog search failed (${response.status})`);
        const data = await response.json();
        return Array.isArray(data?.results) ? data.results : [];
    }

    // Apple drops musicVideo results when they are requested with song and album
    const [mixedRes, videoRes] = await Promise.all([
        fetch(buildUrl('song,album'), { signal }),
        fetch(buildUrl('musicVideo'), { signal })
    ]);

    if (!mixedRes.ok) throw new Error(`catalog search failed (${mixedRes.status})`);
    if (!videoRes.ok) throw new Error(`catalog search failed (${videoRes.status})`);

    const [mixedJson, videoJson] = await Promise.all([mixedRes.json(), videoRes.json()]);
    const mixedRows = Array.isArray(mixedJson?.results) ? mixedJson.results : [];
    const videoRows = Array.isArray(videoJson?.results) ? videoJson.results : [];
    return [...mixedRows, ...videoRows];
}

async function fetchCoverObjectUrl(coverKey, signal) {
    if (!coverKey) return '';

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) return '';
        signal.addEventListener('abort', onAbort, { once: true });
    }
    const timeoutId = setTimeout(() => controller.abort(), SEARCH_COVER_TIMEOUT_MS);

    try {
        const response = await fetch(coverKey, {
            signal: controller.signal,
            mode: 'cors',
            credentials: 'omit',
            referrerPolicy: 'no-referrer'
        });
        if (!response.ok) return '';

        const contentLength = Number(response.headers.get('content-length') || 0);
        if (contentLength > SEARCH_COVER_MAX_BYTES) return '';

        const blob = await response.blob();
        if (!blob.size || blob.size > SEARCH_COVER_MAX_BYTES) return '';
        if (blob.type && !/^image\//i.test(blob.type)) return '';

        const objectUrl = URL.createObjectURL(blob);
        searchCoverObjectUrls.push(objectUrl);
        return objectUrl;
    } catch {
        return '';
    } finally {
        clearTimeout(timeoutId);
        if (signal) signal.removeEventListener('abort', onAbort);
    }
}

async function loadSearchCovers(hits, signal) {
    const cache = new Map();
    await Promise.all(hits.map(async (hit, index) => {
        const coverKey = String(hit?.coverKey || '').trim();
        if (!coverKey) return;

        if (!cache.has(coverKey)) {
            cache.set(coverKey, fetchCoverObjectUrl(coverKey, signal));
        }
        const coverSrc = await cache.get(coverKey);
        if (!coverSrc || signal?.aborted) return;

        hit.coverSrc = coverSrc;
        const artNode = searchDropdown.querySelector(`[data-search-art="${index}"]`);
        if (!artNode) return;

        const isVideo = hit.kind === 'video';
        const img = document.createElement('img');
        img.src = coverSrc;
        img.className = isVideo ? 'search-result-art video' : 'search-result-art';
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        artNode.replaceWith(img);
    }));
}

function renderSearchResults(hits) {
    clearSearchCovers();
    searchDropdown.innerHTML = '';
    currentSearchResults = Array.isArray(hits) ? hits : [];
    activeSearchIndex = -1;

    if (!currentSearchResults.length) {
        searchDropdown.innerHTML = FROST_HTML + `<div class="search-dropdown-scroll"><div style="padding: 12px; color: var(--text-secondary); text-align: center; font-size: 0.85rem;">No results found</div></div>`;
        openSearchDropdown();
        return;
    }

    let html = '';
    currentSearchResults.forEach((hit, index) => {
        const typeLabel = SEARCH_KIND_LABEL[hit.kind] || 'Result';
        const artClass = hit.kind === 'video' ? 'search-result-art video' : 'search-result-art';
        const artHtml = hit.coverSrc
            ? `<img src="${escapeHtml(hit.coverSrc)}" class="${artClass}" alt="" loading="lazy" decoding="async" />`
            : `<div class="${artClass}" data-search-art="${index}"></div>`;

        html += `
            <div class="search-result-item" data-index="${index}" style="--i: ${index};">
                ${artHtml}
                <div class="search-result-text">
                    <div class="search-result-title">${escapeHtml(hit.title)}</div>
                    <div class="search-result-meta">${typeLabel} &bull; ${escapeHtml(hit.artist)}</div>
                </div>
            </div>
        `;
    });

    searchDropdown.innerHTML = FROST_HTML + `<div class="search-dropdown-scroll">${html}</div>`;
    openSearchDropdown();

    searchDropdown.querySelectorAll('.search-result-item').forEach((item) => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const idx = parseInt(item.getAttribute('data-index'), 10);
            selectSearchResult(currentSearchResults[idx]);
        });
        item.addEventListener('mouseenter', () => {
            const active = searchDropdown.querySelector('.search-result-item.active');
            if (active) active.classList.remove('active');
            item.classList.add('active');
            activeSearchIndex = parseInt(item.getAttribute('data-index'), 10);
        });
    });
}

function showSearchLoading() {
    const spinnerHtml = `<div class="search-loading-row"><div class="apple-spinner"><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div><div class="spinner-blade"></div></div></div>`;
    searchDropdown.innerHTML = FROST_HTML + `<div class="search-dropdown-scroll">${spinnerHtml}</div>`;
    openSearchDropdown();
}

async function performSearch(query) {
    const { term, kind } = parseSearchQuery(query);
    if (searchAbortController) {
        searchAbortController.abort();
    }
    if (term.length < 2) {
        closeSearchDropdown();
        return;
    }
    searchAbortController = new AbortController();
    const { signal } = searchAbortController;

    showSearchLoading();

    try {
        const country = STOREFRONT;
        const rows = await fetchCatalogSearch(term, country, signal, kind);
        if (signal.aborted) return;
        const hits = buildCatalogHits(rows, country, kind);

        renderSearchResults(hits);
        await loadSearchCovers(hits, signal);
    } catch (error) {
        if (error.name !== 'AbortError') {
            console.error('[Search] Error:');
            closeSearchDropdown();
        }
    }
}

export function cancelSearch() {
    clearTimeout(searchDebounceTimer);
    closeSearchDropdown();
    if (searchAbortController) {
        searchAbortController.abort();
    }
}

export function queueSearch(query) {
    if (query.length < 2) {
        cancelSearch();
        return;
    }
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        performSearch(query);
    }, 400);
}

export function handleSearchKey(event) {
    if (!isSearchOpen()) return false;
    const items = searchDropdown.querySelectorAll('.search-result-item');

    if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (items.length > 0) {
            const active = searchDropdown.querySelector('.search-result-item.active');
            if (active) active.classList.remove('active');

            activeSearchIndex = (activeSearchIndex + 1) % items.length;
            items[activeSearchIndex].classList.add('active');
            items[activeSearchIndex].scrollIntoView({ block: 'nearest' });
        }
    } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (items.length > 0) {
            const active = searchDropdown.querySelector('.search-result-item.active');
            if (active) active.classList.remove('active');

            activeSearchIndex = (activeSearchIndex - 1 + items.length) % items.length;
            items[activeSearchIndex].classList.add('active');
            items[activeSearchIndex].scrollIntoView({ block: 'nearest' });
        }
    } else if (event.key === 'Enter') {
        if (activeSearchIndex >= 0 && activeSearchIndex < currentSearchResults.length) {
            event.preventDefault();
            selectSearchResult(currentSearchResults[activeSearchIndex]);
            return true;
        } else if (items.length > 0 && urlInput.value.trim().length >= 2 && !urlInput.value.trim().startsWith('http')) {
            event.preventDefault();
            selectSearchResult(currentSearchResults[0]);
            return true;
        }
    }
    return false;
}
