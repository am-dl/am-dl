import { secureFetch } from './secure-fetch.js';
const RETRY_STATUSES = new Set([429, 502, 503]);

export function isRetryableStatus(response) {
    return RETRY_STATUSES.has(response.status);
}

function wait(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
        function abort() { clearTimeout(timer); reject(signal.reason); }
        signal?.addEventListener('abort', abort, { once: true });
    });
}

// FIXME: gives up after 7 s without Retry-After. a media service that is still
// starting can take longer, so the first download can fail
export const upstreamRetry = {
    delaysMs: [1000, 2000, 4000],
    maxRetryAfterMs: 10000,
    wait
};

function retryDelay(response, attempt) {
    const seconds = Number(response.headers.get('retry-after'));
    return Number.isFinite(seconds) && seconds > 0
        ? Math.min(seconds * 1000, upstreamRetry.maxRetryAfterMs)
        : upstreamRetry.delaysMs[attempt];
}

// a retry sends `init.body` again, so a stream wouldn't work here
export async function fetchUpstream(url, init = {}, { service, env, label = service } = {}) {
    // the provider may pause the account after a 429. asking again sooner only adds load
    const paused = response => ['atmos', 'mv'].includes(service) && response.status === 429 && !response.headers.get('retry-after');
    for (let attempt = 0; ; attempt++) {
        const response = await secureFetch(service, url, init, env);
        if (!isRetryableStatus(response) || paused(response) || attempt >= upstreamRetry.delaysMs.length) {
            if (attempt > 0) console.warn(JSON.stringify({ event: 'upstream_retry', label, attempts: attempt + 1, status: response.status }));
            return response;
        }
        await response.body?.cancel().catch(() => {});
        await upstreamRetry.wait(retryDelay(response, attempt), init.signal);
    }
}
