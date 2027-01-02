const mediaCdn = /^(?:aod|audio|video|hls)(?:[0-9-][a-z0-9-]*)?\.itunes\.apple\.com$/;
const mediaDomains = ['mzstatic.com', 'aaplimg.com', 'cdn-apple.com'];
const exactItunesHosts = new Set(['mvod.itunes.apple.com', 'play.itunes.apple.com', 'init.itunes.apple.com']);

function isMediaHost(host) {
    return mediaCdn.test(host) || mediaDomains.some(domain => host.endsWith('.' + domain));
}

function parseCsvEnv(value) {
    return String(value || '')
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
}

// only for AAC_API, ATMOS_API and MV_API. those can run on the owner's own network
export function isLocalHost(host) {
    return /^(?:localhost|(?:127|10)(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2})$/.test(host);
}

function isAllowedHostname(hostname, env) {
    const host = String(hostname || '').toLowerCase();
    if (isMediaHost(host) || exactItunesHosts.has(host)) return true;
    // visitors can fetch anything from these hosts (see .env.example)
    return parseCsvEnv(env?.PROXY_ALLOWED_HOSTS).includes(host);
}

export function validateTargetUrl(rawUrl, env) {
    if (typeof rawUrl !== 'string') {
        return { ok: false, error: 'Target URL is required.' };
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return { ok: false, error: 'Invalid target URL.' };
    }

    if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only HTTPS targets are allowed.' };
    }

    if (parsed.username || parsed.password) {
        return { ok: false, error: 'Credentials in target URL are not allowed.' };
    }

    if (parsed.port && parsed.port !== '443') {
        return { ok: false, error: 'Custom target ports are not allowed.' };
    }

    if (!isAllowedHostname(parsed.hostname, env)) {
        return { ok: false, error: 'Target host is not allowed.' };
    }

    return { ok: true, url: parsed };
}

const MiB = 1024 * 1024;
const music = 'music.apple.com';
const catalog = 'amp-api.music.apple.com';
const playback = 'play.itunes.apple.com';
const policies = {
    media: { redirects: 3, bytes: 512 * MiB, ms: 120000 },
    playlist: { bytes: 4 * MiB },
    discovery: { host: music, redirects: 3, bytes: 8 * MiB },
    publicVideo: { host: music, bytes: 2 * MiB },
    catalog: { host: catalog, auth: ['authorization', 'media-user-token'] },
    playback: { host: playback, path: '/WebObjects/MZPlay.woa/wa/webPlayback', method: 'POST',
        auth: ['authorization', 'media-user-token'] },
    acquire: { base: 'AAC_API', path: '/api/get-key', method: 'POST', ms: 110000 },
    atmos: { base: 'ATMOS_API', path: '/api/atmos/keys', ms: 120000 },
    mv: { base: 'MV_API', path: '/api/mv/prepare', method: 'POST', ms: 235000, bytes: 128 * 1024 }
};

function deny() {
    throw new Error('Outbound request blocked');
}

function checkedUrl(raw, keyService = false) {
    let url;
    try { url = new URL(raw); } catch { deny(); }
    if (url.username || url.password || url.href.length > 16384) deny();
    const allowed = keyService && isLocalHost(url.hostname)
        ? ['http:', 'https:'].includes(url.protocol)
        : url.protocol === 'https:' && !url.port;
    if (!allowed) deny();
    return url;
}

function destination(service, policy, raw, env) {
    const url = checkedUrl(raw, Boolean(policy.base));
    if (policy.base) {
        if (typeof env?.[policy.base] !== 'string') deny();
        const base = checkedUrl(env?.[policy.base], true);
        const params = [...url.searchParams.keys()];
        if (service === 'atmos' ? params.length !== 1 || params[0] !== 'q' : params.length !== 0) deny();
        if (url.origin !== base.origin ||
            url.pathname !== base.pathname.replace(/\/+$/, '') + policy.path) deny();
    } else if (policy.host) {
        if (url.hostname !== policy.host || (policy.path && (url.pathname !== policy.path || url.search))) deny();
    } else if (service === 'playlist') {
        if (!validateTargetUrl(raw, {}).ok) deny();
    } else if (service !== 'media' || !validateTargetUrl(raw, env).ok) deny();
    return url;
}

const common = ['accept', 'accept-language', 'content-type', 'origin', 'referer', 'user-agent', 'x-apple-store-front'];
function requestHeaders(policy, input) {
    const allowed = policy.base ? ['authorization'] : policy.auth || [];
    const headers = {};
    if (input && Object.getPrototypeOf(input) !== Object.prototype) deny();
    for (const [name, value] of Object.entries(input || {})) {
        const key = name.toLowerCase();
        if (!common.includes(key) && !allowed.includes(key)) deny();
        headers[name] = String(value);
    }
    return headers;
}

export class ResponseTooLarge extends Error {
    constructor() { super('Upstream response too large'); }
}

function failure(signal) {
    if (!signal.aborted) return new Error('Upstream request failed');
    return signal.reason?.name === 'TimeoutError'
        ? new DOMException('Upstream timeout', 'TimeoutError')
        : new DOMException('Request aborted', 'AbortError');
}

async function bounded(response, limit, signal) {
    if (!response.body) return response;
    if (Number(response.headers.get('content-length')) > limit) {
        await response.body.cancel().catch(() => {});
        throw new ResponseTooLarge();
    }
    const reader = response.body.getReader();
    let total = 0;
    const body = new ReadableStream({
        async pull(controller) {
            try {
                const { done, value } = await reader.read();
                if (done) return controller.close();
                total += value.byteLength;
                if (total > limit) {
                    controller.error(new ResponseTooLarge());
                    await reader.cancel().catch(() => {});
                } else controller.enqueue(value);
            } catch {
                controller.error(failure(signal));
            }
        },
        cancel() { return reader.cancel().catch(() => {}); }
    }, { highWaterMark: 0 });
    return new Response(body, { status: response.status, headers: response.headers });
}

let nodeTransport;
export function installNodeTransport(transport) {
    if (nodeTransport || typeof transport !== 'function') deny();
    nodeTransport = transport;
}

const finalUrls = new WeakMap();
export function finalUrl(response) { return finalUrls.get(response); }

export async function secureFetch(service, raw, init = {}, env = {}) {
    if (typeof service !== 'string' || !Object.hasOwn(policies, service)) deny();
    const policy = policies[service];
    const method = init.method || 'GET';
    if (method !== (policy.method || 'GET') && !(service === 'media' && method === 'HEAD')) deny();
    if (init.body != null && (method !== 'POST' || typeof init.body !== 'string')) deny();
    const headers = requestHeaders(policy, init.headers);
    const deadline = AbortSignal.timeout(policy.ms || 15000);
    const signal = init.signal ? AbortSignal.any([deadline, init.signal]) : deadline;
    // 'error' throws on Cloudflare Workers. it broke AAC and MV prepare.
    // redirects are checked below
    const redirect = 'manual';
    for (let hop = 0; ; hop++) {
        const url = destination(service, policy, raw, env);
        if (service === 'media') headers.Origin = url.origin;
        let response;
        try {
            signal.throwIfAborted();
            // nodeTransport refuses localhost
            const local = policy.base && isLocalHost(url.hostname);
            const fetch = local ? globalThis.fetch : nodeTransport ?? globalThis.fetch;
            response = await fetch(url.href, {
                method, headers, body: init.body, signal, redirect
            });
        } catch { throw failure(signal); }
        if (response.status < 300 || response.status >= 400) {
            const result = await bounded(response, policy.bytes || 8 * MiB, signal);
            finalUrls.set(result, url.href);
            return result;
        }
        await response.body?.cancel().catch(() => {});
        const location = response.headers.get('location');
        if (!location || hop >= (policy.redirects || 0)) deny();
        try { raw = new URL(location, url).href; } catch { deny(); }
    }
}
