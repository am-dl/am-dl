// sample data for running the site without any keys (PROVIDER=fixture)
// the keys and URLs are fake, so pages load but downloads fail
import { catalogTags } from './lib/catalog.js';
import { preparationResponse } from './lib/json.js';
import { configuredStorefront } from './lib/storefront.js';

const NO_STORE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

const PLACEHOLDER_KEY = '00112233445566778899aabbccddeeff';
const PLACEHOLDER_HLS = 'https://aod.itunes.apple.com/fixture/playlist.m3u8';
const PLACEHOLDER_COVER = 'https://is1-ssl.mzstatic.com/image/thumb/fixture/source/1200x1200.jpg';

export function fixtureMode(env) {
    return String(env?.PROVIDER || '').trim().toLowerCase() === 'fixture';
}

function json(data, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: NO_STORE });
}

function songAttributes() {
    return {
        name: 'Fixture Song',
        artistName: 'Fixture Artist',
        albumName: 'Fixture Album',
        composerName: 'Fixture Composer',
        genreNames: ['Alternative'],
        releaseDate: '2024-01-15',
        trackNumber: 1,
        discNumber: 1,
        trackCount: 10,
        discCount: 1,
        durationInMillis: 210000,
        isrc: 'USFIX2400001',
        contentRating: null,
        hasLyrics: true,
        hasTimeSyncedLyrics: true,
        playParams: { id: '1000000001', kind: 'song' },
        artwork: { url: PLACEHOLDER_COVER, width: 1200, height: 1200 },
    };
}

function albumData() {
    return {
        name: 'Fixture Album',
        artistName: 'Fixture Artist',
        copyright: '℗ 2024 Fixture Records',
        recordLabel: 'Fixture Records',
        releaseDate: '2024-01-15',
        upc: '0000000000001',
        editorialNotes: null,
        trackCount: 10,
        discCount: 1,
    };
}

function fixtureTrack(env, { trackId = '1000000001', isVideo = false } = {}) {
    const attributes = songAttributes();
    const storefront = configuredStorefront(env);
    const album = albumData();
    const tags = catalogTags(attributes, trackId, album, album.trackCount, album.discCount);
    return {
        fileName: `${attributes.artistName} - ${attributes.name}`,
        trackId: String(trackId),
        ...(isVideo ? { isVideo: true } : {}),
        durationInMillis: attributes.durationInMillis,
        albumReleaseDate: album.releaseDate,
        albumCopyright: album.copyright,
        albumRecordLabel: album.recordLabel,
        tags,
        storefront,
        albumId: '1500000001',
        contentRating: attributes.contentRating,
        discNumber: 1,
        editorialNotes: null,
        hasLyrics: attributes.hasLyrics,
        isAvailable: true,
    };
}

function fixtureLyricsResult() {
    return {
        lrcContent: '[00:00.00]Fixture lyrics line one\n[00:05.00]Fixture lyrics line two',
        syllableLrcContent: null,
        syncedTtmlContent: null,
        syllableTtmlContent: null,
        syncedLyricsMissing: false,
        usedUnsyncedLyricsFallback: false,
        syllableLyricsMissing: false,
    };
}

export function fixtureSongMetadata(context) {
    return json({ ...fixtureTrack(context.env), lyricsPending: true });
}

function trackDetails(context) {
    const { tags, fileName } = fixtureTrack(context.env);
    return { tags, fileName, editorialNotes: null };
}

export function fixtureTrackMetadata(context) {
    return json(trackDetails(context));
}

export function fixtureArtwork(context) {
    const cover = { coverUrl: PLACEHOLDER_COVER };
    const album = { albumCoverUrl: PLACEHOLDER_COVER, editorialVideo: null };
    const kind = new URL(context.request.url).searchParams.get('kind');
    return json(kind === 'album' ? { ...album, tracks: { '1000000001': cover } } : { ...cover, ...album });
}

export function fixtureAlbumMetadata(context) {
    const track = fixtureTrack(context.env);
    return json({
        album: { id: '1500000001', name: 'Fixture Album', artistName: 'Fixture Artist' },
        tracks: [{ ...track, lyricsPending: true }],
    });
}

export function fixtureVideoMetadata(context) {
    return json(fixtureTrack(context.env, { trackId: '1800000001', isVideo: true }));
}

export function fixtureLyrics() {
    return json(fixtureLyricsResult());
}

export function fixtureAac(context) {
    return preparationResponse({ ...trackDetails(context), hlsPlaylistUrl: PLACEHOLDER_HLS, key: PLACEHOLDER_KEY });
}

export function fixtureAtmos() {
    return preparationResponse({ stream_url: PLACEHOLDER_HLS, key1: PLACEHOLDER_KEY });
}

export function fixtureMv(context) {
    const storefront = configuredStorefront(context.env);
    return preparationResponse({
        version: 1,
        kind: 'mv-browser',
        mvId: '1800000001',
        quality: '1080p',
        storefront,
        metadata: { title: 'Fixture Video', artist: 'Fixture Artist', album: 'Fixture Album' },
        video: { url: PLACEHOLDER_HLS, key: PLACEHOLDER_KEY },
        audio: { url: PLACEHOLDER_HLS, key: PLACEHOLDER_KEY },
        tags: {},
    });
}
