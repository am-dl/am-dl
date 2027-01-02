import { secureFetch, validateTargetUrl } from './secure-fetch.js';
import { SERVER_BUSY_ERROR, SERVER_BUSY_CODE } from '../../src/errors/server-busy.js';
import { publicError } from './apple.js';

export function aacPreparationError(message = 'Unable to prepare this track. Please try again.', status = 503, code = 'PREPARATION_FAILED') {
  return Object.assign(publicError(message, status), { code });
}

export function isAacTimeout(error) {
  return error?.name === 'TimeoutError' || error?.name === 'AbortError';
}

export function aacBusyError() {
  return aacPreparationError(SERVER_BUSY_ERROR, 503, SERVER_BUSY_CODE);
}

export function isAacBusy(error) {
  return isAacTimeout(error) || error?.code === SERVER_BUSY_CODE;
}

const BUSY_STATUSES = new Set([429, 503, 504]);

function keyHeaders(env) {
  const headers = { 'Content-Type': 'application/json' };
  if (env.AAC_TOKEN) headers.Authorization = `Bearer ${env.AAC_TOKEN}`;
  return headers;
}

function validUrl(value) {
  return validateTargetUrl(value, {}).ok;
}

async function playlistKeyUri(url, signal, depth = 0) {
  if (!validUrl(url) || depth > 2) throw aacPreparationError();
  const response = await secureFetch('playlist', url, { signal });
  if (!response.ok) throw aacPreparationError();
  const text = await response.text();
  if (!text.trimStart().startsWith('#EXTM3U')) throw aacPreparationError();
  const keys = [...text.matchAll(/^#EXT-X-KEY:(.+)$/gm)].map(match => {
    const uri = match[1].match(/(?:^|,)URI="([^"]+)"/)?.[1];
    const method = match[1].match(/(?:^|,)METHOD=([^,\r\n]+)/)?.[1];
    const format = match[1].match(/(?:^|,)KEYFORMAT="([^"]+)"/)?.[1] || '';
    if (!uri || !method || method === 'NONE') throw aacPreparationError();
    return { uri, identity: JSON.stringify([method, format, uri]) };
  });
  if (keys.length) {
    if (new Set(keys.map(key => key.identity)).size !== 1) throw aacPreparationError();
    return keys[0].uri;
  }
  if (/^#EXT-X-STREAM-INF:/m.test(text)) {
    const next = text.split(/\r?\n/).map(line => line.trim()).find(line => line && !line.startsWith('#'));
    if (next) return playlistKeyUri(new URL(next, url).href, signal, depth + 1);
  }
  throw aacPreparationError();
}

export async function acquireAudioKey({ env, trackId, playback, trackMeta = {}, signal }) {
  signal?.throwIfAborted();
  const { hlsPlaylistUrl, storefront, region } = playback;
  const pssh = await playlistKeyUri(hlsPlaylistUrl, signal);
  const payload = { trackId: String(trackId), pssh, storefront, region, aac_url: hlsPlaylistUrl };
  for (const field of ['title', 'artist', 'link']) {
    if (typeof trackMeta[field] === 'string' && trackMeta[field].trim()) payload[field] = trackMeta[field].trim();
  }
  const response = await secureFetch('acquire', `${env.AAC_API.replace(/\/+$/, '')}/api/get-key`, {
    method: 'POST', headers: keyHeaders(env), body: JSON.stringify(payload), signal,
  }, env);
  if (!response.ok) {
    if (BUSY_STATUSES.has(response.status)) throw aacBusyError();
    throw aacPreparationError(undefined, 502, 'PREPARATION_FAILED');
  }
  const result = await response.json();
  if (!/^[a-fA-F0-9]{32}$/.test(result?.key || '') || !validUrl(result?.aac_url)) throw aacPreparationError();
  return { key: result.key, url: result.aac_url };
}
