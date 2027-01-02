import { getFreshDeveloperToken } from './token.js';
import {
  buildMp4TagsFromAsset, fetchAlbumDetails, fetchAlbumDetailsFromSongId, fetchCatalogContentRating,
  isAlbumDataSparse, mergeAlbumData, resolveAacPlayback, trackFileName
} from './track-helpers.js';
import { publicError } from './apple.js';

// one song per call. each song can need several Apple requests
// and hosts can limit those. simulated a 31 track album in one call: extra tags
// were missing after track 21
export async function buildTrackMetadataPayload(trackInfo, env, options = {}) {
  const trackId = String(trackInfo?.trackId || '').trim();
  if (!trackId) {
    throw publicError(undefined, 400);
  }

  const { signal } = options;
  const musicToken = options.developerToken || await getFreshDeveloperToken(env, signal);
  const { asset, storefront } = options.playback || await resolveAacPlayback(trackId, musicToken, env, { signal });
  const tagsRaw = asset.metadata || {};

  let catalogContentRating = tagsRaw.contentRating || null;
  if (!catalogContentRating) {
    catalogContentRating = await fetchCatalogContentRating(storefront, trackId, musicToken, env, signal);
  }

  const preferredAlbumId = tagsRaw.playlistId || trackInfo?.albumId || null;
  let albumData = preferredAlbumId
    ? await fetchAlbumDetails(storefront, preferredAlbumId, musicToken, env, signal)
    : null;

  if (isAlbumDataSparse(albumData)) {
    const fallback = await fetchAlbumDetailsFromSongId(storefront, trackId, musicToken, env, signal);
    if (fallback) albumData = mergeAlbumData(albumData, fallback);
  }

  const tags = buildMp4TagsFromAsset(tagsRaw, albumData || {}, catalogContentRating);

  return {
    tags,
    fileName: trackFileName(tagsRaw, tags),
    editorialNotes: albumData?.editorialNotes || null
  };
}
