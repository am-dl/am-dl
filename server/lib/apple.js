import { withMediaUserToken } from './storefront.js';

export const CATALOG_URL = 'https://amp-api.music.apple.com/v1/catalog';
export const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36';
export const TRACK_UNAVAILABLE_MESSAGE = 'Track Unavailable';

export function appleHeaders(env, developerToken) {
  return withMediaUserToken({
    'User-Agent': USER_AGENT,
    Authorization: `Bearer ${developerToken}`,
    Origin: 'https://music.apple.com',
    Referer: 'https://music.apple.com/'
  }, String(env?.MEDIA_USER_TOKEN || '').trim());
}

export function publicError(message = TRACK_UNAVAILABLE_MESSAGE, status = 404) {
  return Object.assign(new Error(message), { status, publicMessage: message });
}
