const directFetchCache = new Map();

export function canTryDirect(urlStr) {
    try {
        const origin = new URL(urlStr).origin;
        return directFetchCache.get(origin) !== false;
    } catch {
        return true;
    }
}

export function markDirectResult(urlStr, ok) {
    try {
        const origin = new URL(urlStr).origin;
        directFetchCache.set(origin, ok);
    } catch { }
}

export function parseJson(raw) {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export async function readApiJson(response) {
    return parseJson(await response.text());
}

export function encodeQueryPayload(payload) {
    return encodeURIComponent(JSON.stringify(payload));
}

export const API_ROUTES = {
    metadata: '/api/metadata',
    lyrics: '/api/lyrics',
    artwork: '/api/artwork',
    prepareAac: '/api/prepare/aac',
    prepareAtmos: '/api/prepare/atmos',
    media: '/api/media',
    prepareMv: '/api/prepare/mv',
};

export async function fetchWithRetry(url, options, retries = 2, delay = 500, requestFetch = fetch) {
    for (let i = 0; i <= retries; i++) {
        try {
            const response = await requestFetch(url, options);
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            return response;
        } catch (error) {
            if (i === retries) throw error;
            await new Promise(res => setTimeout(res, delay * (i + 1)));
        }
    }
}

export async function readApiError(response, fallback) {
    const failure = await response.json().catch(error => { if (error.name === 'AbortError') throw error; return null; });
    return new Error(typeof failure?.error === 'string' && failure.error ? failure.error : fallback);
}
