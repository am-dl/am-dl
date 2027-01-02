import { secureFetch, finalUrl } from './secure-fetch.js';
const ORIGIN = 'https://music.apple.com';
const TOKEN = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const TOKEN_SCAN = /(?:^|[^A-Za-z0-9_-])(eyJ[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{1,6144}\.[A-Za-z0-9_-]{1,1024})(?=$|[^A-Za-z0-9_-])/g;
const ASSET_SCAN = /(?:src|href|data-src)=["']([^"'<>\s]{1,2048}\.js(?:\?[^"'<>\s]{0,2048})?)["']/g;
const MAX_CARRY = 16384;
const CHUNK_BYTES = 64 * 1024;
const MAX_CANDIDATES = 12;
const EXPIRY_MARGIN = 60 * 1000;
let cachedToken;

function expiry(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    if (!Object.hasOwn(claims, 'exp')) return null;
    const expires = claims.exp * 1000;
    return Number.isFinite(claims.exp) && Number.isFinite(expires) ? expires : 0;
  } catch {
    return null;
  }
}

function findToken(text, final) {
  TOKEN_SCAN.lastIndex = 0;
  let match;
  while ((match = TOKEN_SCAN.exec(text))) {
    // signature may continue in the next chunk
    if (!final && match.index + match[0].length === text.length) continue;
    if (expiry(match[1]) > Date.now() + EXPIRY_MARGIN) return match[1];
  }
  return null;
}

function assetUrl(source, base) {
  try {
    const url = new URL(source, base);
    if (url.origin === ORIGIN && !url.username && !url.password &&
        url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js')) return url.href;
  } catch {}
  return null;
}

// just the order to try scripts in. index-legacy is optional. Apple's page didn't
// always have a usable one and then every album failed
function priority(url) {
  const path = new URL(url).pathname.toLowerCase();
  if (path.includes('index-legacy')) return 0;
  if (path.includes('index')) return 1;
  if (/\/(app|main|bootstrap)[~-]/.test(path)) return 2;
  return 3;
}

function collectAsset(sources, url) {
  if (!url || sources.has(url)) return;
  const rank = priority(url);
  if (sources.size < MAX_CANDIDATES) {
    sources.set(url, rank);
    return;
  }
  let worstUrl, worstRank = -1;
  for (const [candidate, score] of sources) {
    if (score >= worstRank) { worstUrl = candidate; worstRank = score; }
  }
  if (rank < worstRank) {
    sources.delete(worstUrl);
    sources.set(url, rank);
  }
}

async function readChunk(reader, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      reader.cancel().catch(() => {});
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, {once: true});
    reader.read().then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function scan(response, limit, signal, sources, base, budget) {
  const reader = response.body?.getReader();
  if (!reader) throw Error('Authorization unavailable');
  const decoder = new TextDecoder();
  let carry = '', bytes = 0, complete = false;
  try {
    while (true) {
      const {done, value} = await readChunk(reader, signal);
      if (done) {
        complete = true;
        return findToken(carry + decoder.decode(), true);
      }
      for (let offset = 0; offset < value.byteLength; offset += CHUNK_BYTES) {
        const chunk = value.subarray(offset, offset + CHUNK_BYTES);
        bytes += chunk.byteLength;
        budget.remaining -= chunk.byteLength;
        if (bytes > limit || budget.remaining < 0) throw Error('Authorization unavailable');
        const text = carry + decoder.decode(chunk, {stream: true});
        const token = findToken(text, false);
        if (token) return token;
        if (sources) {
          ASSET_SCAN.lastIndex = 0;
          let match;
          while ((match = ASSET_SCAN.exec(text))) {
            const url = assetUrl(match[1], base);
            collectAsset(sources, url);
          }
        }
        carry = text.slice(-MAX_CARRY);
      }
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function read(url, limit, signal, sources, budget) {
  const response = await secureFetch('discovery', url, { signal, headers: {
    'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en-US,en;q=0.9'
  }});
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('Authorization unavailable');
  }
  return scan(response, limit, signal, sources, finalUrl(response), budget);
}

export async function getFreshDeveloperToken(env = {}, signal) {
  signal?.throwIfAborted();
  const configured = env.APPLE_DEV_TOKEN;
  if (typeof configured === 'string' && TOKEN.test(configured)) {
    const expires = expiry(configured);
    if (expires === null || expires > Date.now() + EXPIRY_MARGIN) return configured;
  }
  if (cachedToken && cachedToken.expires > Date.now()) return cachedToken.token;

  // Workers can't share a fetch between requests, so only the finished token is kept
  const deadline = AbortSignal.timeout(15000);
  const discoverySignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const sources = new Map();
  const budget = {remaining: 24 * 1024 * 1024};
  let token;
  for (const url of [`${ORIGIN}/us/browse`, `${ORIGIN}/ca/home`]) {
    try {
      token = await read(url, 4 * 1024 * 1024, discoverySignal, sources, budget);
      if (token || sources.size) break;
    } catch {
      if (discoverySignal.aborted || budget.remaining < 0) break;
    }
  }
  if (!token && !discoverySignal.aborted) {
    const candidates = [...sources].sort((a, b) => a[1] - b[1]).map(([url]) => url);
    for (const url of candidates) {
      try {
        token = await read(url, 8 * 1024 * 1024, discoverySignal, null, budget);
        if (token) break;
      } catch {
        if (discoverySignal.aborted || budget.remaining < 0) break;
      }
    }
  }
  signal?.throwIfAborted();
  if (!token) throw Error('Unable to load metadata. Please try again.');
  cachedToken = {token, expires: Math.min(Date.now() + 3600000, expiry(token) - EXPIRY_MARGIN)};
  return token;
}
