import { getFreshDeveloperToken } from './token.js';
import { configuredStorefront, foreignStorefront } from './storefront.js';
import { findMatch } from './match.js';
import { fetchUpstream } from './upstream.js';
import { appleHeaders, CATALOG_URL, publicError } from './apple.js';
import { albumDetails, numberPair, pickText, ratingTag, releaseDay, toNumber, withoutEmptyTags } from './tags.js';

export function readCatalogId(value) {
  const id = String(value || '').trim();
  if (!/^\d{1,20}$/.test(id)) throw publicError('A valid catalog ID is required.', 400);
  return id;
}

export async function catalogContext(env, signal) {
  const token = await getFreshDeveloperToken(env, signal);
  return { storefront: configuredStorefront(env), headers: appleHeaders(env, token), signal };
}

async function catalogJson(context, path, optional = false) {
  const response = await fetchUpstream(`${CATALOG_URL}/${context.storefront}/${path}`, {
    headers: context.headers, signal: context.signal
  }, { service: 'catalog' });
  if (response.status === 404 || (optional && !response.ok)) {
    await response.body?.cancel().catch(() => {});
    if (optional) return null;
    throw publicError();
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw publicError('Unable to load metadata. Please try again.', response.status === 429 ? 429 : 502);
  }
  return response.json();
}

export async function catalogGet(context, path, { optional = false } = {}) {
  const json = await catalogJson(context, path, optional);
  const item = json?.data?.[0];
  if (!item) {
    if (optional) return null;
    throw publicError();
  }
  return item;
}

export function matchInStorefront(context, type, id, from) {
  // without the media token Apple answered 429 when the site ran on Cloudflare
  return findMatch((storefront, path, params) =>
    catalogJson({ ...context, storefront }, `${path}?${new URLSearchParams(params)}`), type, id, from, context.storefront);
}

// a link from another country can have a different ID here
export async function videoIdFor(env, id, linkStorefront, signal) {
  const from = foreignStorefront(env, linkStorefront);
  if (!from) return id;
  try {
    const context = await catalogContext(env, signal);
    if (await catalogGet(context, `music-videos/${id}`, { optional: true })) return id;
    return await matchInStorefront(context, 'music-videos', id, from) || id;
  } catch {
    signal?.throwIfAborted();
    return id;
  }
}

function catalogGenres(attributes) {
  const genres = [...new Set((Array.isArray(attributes?.genreNames) ? attributes.genreNames : [])
    .filter(value => typeof value === 'string' && value.trim()))];
  return genres.length ? genres : null;
}

function coverLink(artwork) {
  return String(artwork?.url || '').trim().replace('{w}x{h}bb.jpg', '1200x1200bb.jpg') || null;
}

function motionArtwork(attributes) {
  return {
    squareUrl: attributes?.editorialVideo?.motionDetailSquare?.video || null,
    tallUrl: attributes?.editorialVideo?.motionDetailTall?.video || null
  };
}

export function catalogTags(attributes, trackId, albumData = {}, discTrackTotal = null, discCountTotal = null) {
  const releaseDate = releaseDay(attributes?.releaseDate || albumData?.releaseDate);
  const finalTrackTotal = toNumber(discTrackTotal) ?? toNumber(albumData?.trackCount) ?? toNumber(attributes?.trackCount);
  const finalDiscTotal = toNumber(discCountTotal) ?? toNumber(albumData?.discCount) ?? toNumber(attributes?.discCount) ?? 1;
  const trackNum = toNumber(attributes?.trackNumber);
  const discNum = toNumber(attributes?.discNumber) ?? 1;
  const albumArtist = pickText(attributes, ['albumArtistName']) || albumData?.albumArtistName || null;
  const sortAlbum = pickText(attributes, ['sort-album', 'sortAlbum', 'albumNameSort']) || pickText(attributes, ['albumName']);
  const sortArtist = pickText(attributes, ['sort-artist', 'sortArtist', 'artistNameSort']) || pickText(attributes, ['artistName']);
  const sortName = pickText(attributes, ['sort-name', 'sortName', 'nameSort']) || pickText(attributes, ['name']);

  const tags = {
    '\u00a9nam': attributes?.name ? [attributes.name] : null,
    '\u00a9ART': attributes?.artistName ? [attributes.artistName] : null,
    'aART': albumArtist ? [albumArtist] : null,
    '\u00a9alb': attributes?.albumName ? [attributes.albumName] : null,
    '\u00a9wrt': attributes?.composerName ? [attributes.composerName] : null,
    '\u00a9gen': catalogGenres(attributes),
    '\u00a9day': releaseDate ? [releaseDate] : null,
    copyright: albumData?.copyright ? [albumData.copyright] : null,
    label: albumData?.recordLabel ? [albumData.recordLabel] : null,
    'soal': sortAlbum ? [sortAlbum] : null,
    'soar': sortArtist ? [sortArtist] : null,
    'sonm': sortName ? [sortName] : null,
    'cnID': trackId != null ? [toNumber(trackId)] : null,
    'stik': [1],
    'trkn': numberPair(trackNum, finalTrackTotal),
    'disk': numberPair(discNum, finalDiscTotal),
    'cpil': [albumData?.isCompilation ? 1 : 0],
    'rtng': ratingTag(attributes?.contentRating),
    '----:com.apple.iTunes:ISRC': attributes?.isrc ? [String(attributes.isrc)] : null,
    '----:com.apple.iTunes:UPC': albumData?.upc ? [String(albumData.upc)] : null,
  };

  return withoutEmptyTags(tags);
}

function formatTrackFileName(tags, isAlbum) {
  const template = isAlbum ? '{trackNumber}. {trackName}' : '{artistName} - {trackName}';

  const placeholders = {
    trackName: tags['\u00a9nam']?.[0] || 'Unknown Track',
    artistName: tags['\u00a9ART']?.[0] || 'Unknown Artist',
    trackNumber: String(tags.trkn?.[0]?.[0] || '0').padStart(2, '0'),
  };

  // one pass with a function (see naming.js)
  let fileName = template.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(placeholders, key) ? placeholders[key] : match);

  if (tags.rtng?.[0] === 1) {
    fileName += ' [E]';
  }

  return fileName.replace(/[\/:*?"<>|]/g, '_').replace(/_{2,}/g, '_').trim();
}

function discCounts(tracks) {
  const counts = {};
  for (const track of tracks) {
    const disc = Number(track?.attributes?.discNumber) || 1;
    counts[disc] = (counts[disc] || 0) + 1;
  }
  return counts;
}

function trackFromCatalog(song, context, albumId, albumData, { isAlbum, discTotal, discCount }) {
  const attributes = song.attributes || {};
  const isVideo = song.type === 'music-videos';
  const tags = isVideo
    ? withoutEmptyTags({
      '©nam': attributes.name ? [attributes.name] : null,
      '©ART': attributes.artistName ? [attributes.artistName] : null,
      '©day': attributes.releaseDate ? [attributes.releaseDate] : null,
      '©gen': catalogGenres(attributes) || ['Music Video'],
      stik: [6],
      rtng: ratingTag(attributes.contentRating)
    })
    : catalogTags(attributes, song.id, albumData, discTotal, discCount);
  return {
    fileName: formatTrackFileName(tags, isAlbum),
    trackId: String(song.id),
    ...(isVideo ? { isVideo: true } : {}),
    durationInMillis: attributes.durationInMillis,
    albumReleaseDate: albumData.releaseDate || null,
    albumCopyright: albumData.copyright || null,
    albumRecordLabel: albumData.recordLabel || null,
    tags,
    storefront: context.storefront,
    ...(albumId ? { albumId: String(albumId) } : {}),
    contentRating: attributes.contentRating,
    discNumber: Number(attributes.discNumber) || 1,
    editorialNotes: albumData.editorialNotes || null,
    hasLyrics: !!attributes.hasLyrics,
    isAvailable: !!attributes.playParams
  };
}

export async function songMetadata(context, songId) {
  const song = await catalogGet(context, `songs/${songId}`);
  const albumId = song.relationships?.albums?.data?.[0]?.id;
  const album = albumId ? await catalogGet(context, `albums/${albumId}`, { optional: true }) : null;
  const albumData = album ? albumDetails(album.attributes) : {};
  const attributes = song.attributes || {};
  const track = trackFromCatalog(song, context, albumId, albumData, {
    isAlbum: false,
    discTotal: albumData.trackCount ?? attributes.trackCount,
    discCount: albumData.discCount ?? attributes.discCount ?? 1
  });
  return { ...track, lyricsPending: true };
}

export async function albumMetadata(context, albumId) {
  const album = await catalogGet(context, `albums/${albumId}?include=tracks`);
  const albumData = albumDetails(album.attributes);
  const tracks = album.relationships?.tracks?.data || [];
  const counts = discCounts(tracks);
  const discCount = Math.max(Object.keys(counts).length, 1);
  return {
    album: {
      id: String(album.id),
      name: album.attributes?.name || '',
      artistName: album.attributes?.artistName || '',
      ...albumData
    },
    tracks: tracks.map(track => ({
      ...trackFromCatalog(track, context, album.id, albumData, {
        isAlbum: true,
        discTotal: counts[Number(track.attributes?.discNumber) || 1],
        discCount
      }),
      lyricsPending: track.type !== 'music-videos'
    }))
  };
}

export async function videoMetadata(context, videoId) {
  const video = await catalogGet(context, `music-videos/${videoId}`);
  const attributes = video.attributes || {};
  if (!attributes.previews?.[0]?.hlsUrl) throw publicError();
  const track = trackFromCatalog({ ...video, type: 'music-videos' }, context, null, {}, { isAlbum: false });
  return track;
}

export async function artworkMetadata(context, kind, id) {
  if (kind === 'album') {
    const album = await catalogGet(context, `albums/${id}?include=tracks&extend=editorialVideo`);
    const tracks = {};
    for (const track of album.relationships?.tracks?.data || []) {
      tracks[String(track.id)] = { coverUrl: coverLink(track.attributes?.artwork) };
    }
    return { albumCoverUrl: coverLink(album.attributes?.artwork), editorialVideo: motionArtwork(album.attributes), tracks };
  }
  if (kind === 'video') {
    const video = await catalogGet(context, `music-videos/${id}`);
    const coverUrl = coverLink(video.attributes?.artwork);
    return { coverUrl, albumCoverUrl: coverUrl, editorialVideo: null };
  }
  if (kind !== 'song') throw publicError('A valid artwork kind is required.', 400);
  const song = await catalogGet(context, `songs/${id}`);
  const coverUrl = coverLink(song.attributes?.artwork);
  const albumId = song.relationships?.albums?.data?.[0]?.id;
  const album = albumId ? await catalogGet(context, `albums/${albumId}?extend=editorialVideo`, { optional: true }) : null;
  return {
    coverUrl,
    albumCoverUrl: coverLink(album?.attributes?.artwork) || coverUrl,
    editorialVideo: album ? motionArtwork(album.attributes) : null
  };
}

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function catalogResponse(context, load, type = null) {
  try {
    const params = new URL(context.request.url).searchParams;
    const id = readCatalogId(params.get('id'));
    const catalog = await catalogContext(context.env, context.request.signal);
    const from = type && foreignStorefront(context.env, params.get('storefront'));
    let result;
    try {
      result = await load(catalog, id, params);
    } catch (error) {
      if (!from || error?.status !== 404) throw error;
      const match = await matchInStorefront(catalog, type, id, from);
      if (!match || match === id) throw error;
      result = await load(catalog, match, params);
    }
    return Response.json(result, { headers: NO_STORE });
  } catch (error) {
    if (context.request.signal.aborted) throw error;
    const status = Number(error?.status) || 500;
    const message = error?.publicMessage || 'Unable to load metadata. Please try again.';
    if (!error?.publicMessage) console.error('[catalog] request failed');
    return Response.json({ error: message }, { status, headers: NO_STORE });
  }
}
