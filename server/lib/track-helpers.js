import { secureFetch } from './secure-fetch.js';
import { readStorefrontConfig } from './storefront.js';
import { isAacTimeout } from './audio-key.js';
import { appleHeaders, CATALOG_URL, publicError, TRACK_UNAVAILABLE_MESSAGE } from './apple.js';
import { albumDetails, numberPair, ratingTag, releaseDay, toNumber, withoutEmptyTags } from './tags.js';

const WEBPLAYBACK_API_URL = 'https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/webPlayback';

export function mergeAlbumData(primary, fallback) {
  const result = { ...(fallback || {}) };
  for (const [key, value] of Object.entries(primary || {})) {
    if (value !== null && value !== undefined && String(value).trim() !== '') {
      result[key] = value;
    } else if (!(key in result)) {
      result[key] = value;
    }
  }
  return result;
}

export function isAlbumDataSparse(albumData) {
  if (!albumData) return true;
  const hasLabel = !!(albumData.recordLabel && String(albumData.recordLabel).trim());
  const hasCopyright = !!(albumData.copyright && String(albumData.copyright).trim());
  return !hasLabel && !hasCopyright;
}

async function fetchCatalog(path, musicToken, env, signal) {
  try {
    const response = await secureFetch('catalog', `${CATALOG_URL}/${path}`, {
      signal, headers: appleHeaders(env, musicToken)
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.data?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchCatalogContentRating(storefront, songId, musicToken, env, signal) {
  const song = await fetchCatalog(`${storefront}/songs/${songId}`, musicToken, env, signal);
  return song?.attributes?.contentRating || null;
}

export async function fetchAlbumDetails(storefront, albumId, musicToken, env, signal) {
  const album = await fetchCatalog(`${storefront}/albums/${albumId}`, musicToken, env, signal);
  return album?.attributes ? albumDetails(album.attributes) : null;
}

export async function fetchAlbumDetailsFromSongId(storefront, songId, musicToken, env, signal) {
  const song = await fetchCatalog(`${storefront}/songs/${songId}?include=albums`, musicToken, env, signal);
  const albumId = song?.relationships?.albums?.data?.[0]?.id;
  return albumId ? fetchAlbumDetails(storefront, albumId, musicToken, env, signal) : null;
}

export async function resolveAacPlayback(trackId, musicToken, env, { throwTimeouts = false, signal } = {}) {
  let config;
  try {
    config = readStorefrontConfig(env);
  } catch {
    console.error('[webplayback] MEDIA_USER_TOKEN is missing');
    throw publicError(TRACK_UNAVAILABLE_MESSAGE, 500);
  }

  try {
    const response = await secureFetch('playback', WEBPLAYBACK_API_URL, {
      method: 'POST',
      signal,
      headers: { ...appleHeaders(env, musicToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({ salableAdamId: trackId })
    });
    if (!response.ok) throw publicError(TRACK_UNAVAILABLE_MESSAGE, response.status);

    const songItem = (await response.json()).songList?.[0];
    const asset = songItem?.assets.find((candidate) => candidate.flavor === '28:ctrp256');
    if (!asset) throw publicError(TRACK_UNAVAILABLE_MESSAGE, 403);
    return { ...config, asset, hlsPlaylistUrl: asset.URL };
  } catch (error) {
    if (throwTimeouts && isAacTimeout(error)) throw error;
    console.error(`[webplayback] lookup failed for ${trackId} in ${config.storefront}`);
    throw error?.publicMessage ? error : publicError(TRACK_UNAVAILABLE_MESSAGE, error?.status || 500);
  }
}

export function buildMp4TagsFromAsset(meta, albumData, catalogContentRating) {
  let isrcCode = null;
  if (meta.xid) {
    const parts = meta.xid.split('isrc:');
    isrcCode = parts.length > 1 ? parts[1] : meta.xid;
  }

  const albumArtist = meta.playlistArtistName || meta.albumArtistName || null;

  // WebPlayback often says trackCount 1 for album tracks, so check the catalog first
  const finalTrackTotal = toNumber(albumData.trackCount) ?? toNumber(meta.trackCount);
  const finalDiscTotal = toNumber(albumData.discCount) ?? toNumber(meta.discCount);

  const tags = {
    '\u00a9nam': meta.itemName ? [meta.itemName] : null,
    '\u00a9ART': meta.artistName ? [meta.artistName] : null,
    aART: albumArtist ? [albumArtist] : null,
    '\u00a9alb': meta.playlistName ? [meta.playlistName] : null,
    '\u00a9wrt': meta.composerName ? [meta.composerName] : null,
    '\u00a9gen': meta.genre ? [meta.genre] : null,
    '\u00a9day': [releaseDay(meta.releaseDate)],
    '\u00a9lyr': meta.lyrics ? [meta.lyrics] : null,
    copyright: meta.copyright ? [meta.copyright] : (albumData.copyright ? [albumData.copyright] : null),
    label: meta.recordLabel ? [meta.recordLabel] : (albumData.recordLabel ? [albumData.recordLabel] : null),
    soal: meta['sort-album'] ? [meta['sort-album']] : null,
    soar: meta['sort-artist'] ? [meta['sort-artist']] : null,
    sonm: meta['sort-name'] ? [meta['sort-name']] : null,
    plID: meta.playlistId ? [toNumber(meta.playlistId)] : null,
    cnID: meta.itemId != null ? [toNumber(meta.itemId)] : null,
    cmID: meta.composerId != null ? [toNumber(meta.composerId)] : null,
    geID: meta.genreId != null ? [toNumber(meta.genreId)] : null,
    stik: [1],
    trkn: numberPair(meta.trackNumber, finalTrackTotal),
    disk: numberPair(meta.discNumber, finalDiscTotal),
    cpil: [albumData.isCompilation ? 1 : 0],
    rtng: ratingTag(catalogContentRating || meta.contentRating),
    '----:com.apple.iTunes:ISRC': isrcCode ? [isrcCode] : null,
    '----:com.apple.iTunes:UPC': albumData.upc ? [String(albumData.upc)] : null
  };

  return withoutEmptyTags(tags);
}

export function trackFileName(metadata, tags) {
  const explicit = tags.rtng?.[0] === 1 ? ' [E]' : '';
  return `${metadata.artistName || 'Unknown Artist'} - ${metadata.itemName || 'Unknown Track'}${explicit}`
    .replace(/[?:*"<>|]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
