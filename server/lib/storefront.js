// don't download from another storefront. tags could come back in the wrong language
import { STOREFRONT_IDS } from './ids.js';

export function normalizeStorefrontCode(storefront, fallback = '') {
  const normalized = String(storefront || '').trim().toLowerCase();
  return /^[a-z]{2}$/.test(normalized) ? normalized : fallback;
}

export function configuredStorefront(env) {
  return normalizeStorefrontCode(env?.STOREFRONT, 'us');
}

export function foreignStorefront(env, linkStorefront) {
  const from = normalizeStorefrontCode(linkStorefront);
  return STOREFRONT_IDS[from] && from !== configuredStorefront(env) ? from : null;
}

export function appleStorefrontHeader(storefront) {
  const id = STOREFRONT_IDS[normalizeStorefrontCode(storefront)];
  return id ? `${id},29` : null;
}

export function readStorefrontConfig(env) {
  const storefront = configuredStorefront(env);
  const mediaUserToken = String(env?.MEDIA_USER_TOKEN || '').trim();
  if (!mediaUserToken) throw new Error('Configuration Missing.');
  return { storefront, region: storefront, appleStorefrontHeader: appleStorefrontHeader(storefront), mediaUserToken };
}

export function withMediaUserToken(headers, mediaUserToken) {
  return mediaUserToken ? { ...headers, 'media-user-token': mediaUserToken } : { ...headers };
}
