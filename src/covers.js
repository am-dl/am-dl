import { updateProgress } from './ui-helpers.js';
import { createArtworkLoader } from './artwork.js';
import { API_ROUTES } from './api.js';
import { megabytes, readBody } from './transfer.js';

export const artworkLoader = createArtworkLoader({ fetch, proxyUrl: url => `${API_ROUTES.media}?target=${encodeURIComponent(url)}` });

// not the original upload: a1.mzstatic.com/r40/... is 403 since Oct 2026 (also through the proxy)
const COVER_SIZE_CANDIDATES = [6000, 5000, 4000, 3000, 2500, 2000, 1500, 1200];
const COVER_SIZE_PATTERN = /(?:\{w\}|\d{2,5})x(?:\{h\}|\d{2,5})bb\.jpg/i;

export function buildCoverCandidates(url) {
    const variants = [];
    const seen = new Set();
    const add = (value) => {
        if (!value || seen.has(value)) return;
        seen.add(value);
        variants.push(value);
    };
    if (!url) return variants;

    if (COVER_SIZE_PATTERN.test(url)) {
        for (const size of COVER_SIZE_CANDIDATES) {
            add(url.replace(COVER_SIZE_PATTERN, `${size}x${size}bb.jpg`));
        }
        return variants;
    }

    if (!/\.jpe?g(\?|$)/i.test(url)) {
        const base = url.endsWith('/') ? url.slice(0, -1) : url;
        for (const size of COVER_SIZE_CANDIDATES) {
            add(`${base}/${size}x${size}bb.jpg`);
        }
    }

    add(url);
    return variants;
}

export function forceCoverSize(url, size) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (COVER_SIZE_PATTERN.test(raw)) {
        return raw.replace(COVER_SIZE_PATTERN, `${size}x${size}bb.jpg`);
    }
    if (!/\.jpe?g(\?|$)/i.test(raw)) {
        const base = url.endsWith('/') ? url.slice(0, -1) : url;
        return `${base}/${size}x${size}bb.jpg`;
    }
    return raw;
}

export function getCoverUrl(trackData) {
    return String(trackData?.albumCoverUrl || trackData?.coverUrl || '').trim();
}

export async function fetchCoverBufferDirect(url, signal, cache = null) {
    const raw = String(url || '').trim();
    if (!raw) return null;
    if (cache && cache.has(raw)) return cache.get(raw);
    let buffer;
    try { buffer = await artworkLoader.buffer(raw, signal); }
    catch { signal?.throwIfAborted(); return null; }
    if (cache) cache.set(raw, buffer);
    return buffer;
}

export async function fetchCover(candidates, signal, cache = null) {
    for (const candidate of candidates) {
        if (!candidate) continue;
        if (cache && cache.has(candidate)) return cache.get(candidate);
        let buffer;
        try { buffer = await artworkLoader.buffer(candidate, signal); }
        catch { signal?.throwIfAborted(); continue; }
        if (buffer && buffer.byteLength > 0) {
            if (cache) cache.set(candidate, buffer);
            return buffer;
        }
    }
    throw new Error('Cover fetch failed');
}

function parseM3U8Variants(m3u8Text, baseUrl) {
    const variants = [];
    const lines = m3u8Text.split('\n');

    for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
            const info = lines[i];
            const url = lines[i + 1]?.trim();

            const resMatch = info.match(/RESOLUTION=(\d+)x(\d+)/);
            const bandwidthMatch = info.match(/BANDWIDTH=\d+/);

            if (resMatch && bandwidthMatch && url && !url.startsWith('#')) {
                const fullUrl = new URL(url, baseUrl);
                variants.push({
                    width: parseInt(resMatch[1]),
                    height: parseInt(resMatch[2]),
                    url: fullUrl
                });
            }
        }
    }

    return variants;
}

function playlistMp4Url(playlist, playlistUrl) {
    for (const rawLine of playlist.split('\n')) {
        const line = rawLine.trim();
        if (line.endsWith('.mp4') && !line.startsWith('#')) return new URL(line, playlistUrl).href;
        const map = line.startsWith('#EXT-X-MAP:') && line.match(/URI="([^"]+)"/);
        if (map) return new URL(map[1], playlistUrl).href;
    }
    return null;
}

async function findAnimatedMp4(m3u8Url, signal) {
    const response = await fetch(API_ROUTES.media + '?target=' + encodeURIComponent(m3u8Url), { signal });
    if (!response.ok) throw new Error(`Failed to fetch m3u8: ${response.status}`);
    const playlist = await response.text();

    if (playlist.includes('#EXT-X-BYTERANGE') || playlist.includes('#EXTINF')) {
        const mp4Url = playlistMp4Url(playlist, m3u8Url);
        if (!mp4Url) throw new Error('Could not find MP4 file URL in m3u8');
        return mp4Url;
    }
    const [largest] = parseM3U8Variants(playlist, m3u8Url).sort((a, b) => b.height - a.height);
    if (!largest) throw new Error('No variants found in master playlist');
    return findAnimatedMp4(largest.url.href, signal);
}

export async function getAnimatedArtworkMp4Url(m3u8Url) {
    try {
        return await findAnimatedMp4(m3u8Url);
    } catch {
        console.error('Failed to get animated artwork MP4 URL:');
        return null;
    }
}

export async function downloadAnimatedArtwork(m3u8Url, artworkType, signal, onProgress = updateProgress) {
    try {
        onProgress(0, `Fetching ${artworkType} animated artwork...`);
        const mp4Url = await findAnimatedMp4(m3u8Url, signal);

        onProgress(20, `Archiving ${artworkType}...`);
        const response = await fetch(mp4Url, { signal });
        if (!response.ok) throw new Error(`Failed to archive MP4: ${response.status}`);

        const totalBytes = parseInt(response.headers.get('Content-Length'), 10);
        const bytes = await readBody(response, totalBytes ? received => onProgress(20 + (received / totalBytes) * 70,
            `Archiving ${artworkType}: ${megabytes(received)}/${megabytes(totalBytes)} MB`) : null);

        onProgress(100, `${artworkType} ready (${megabytes(bytes.byteLength)} MB)`);
        return new Blob([bytes], { type: 'video/mp4' });
    } catch (error) {
        console.error(`${artworkType} animated artwork failed:`);
        throw error;
    }
}
