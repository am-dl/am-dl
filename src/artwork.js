const abortError = () => new DOMException('Artwork cancelled', 'AbortError');
const checkAbort = signal => { if (signal?.aborted) throw abortError(); };
const backgroundImages = new WeakMap();

function normalizeArtworkUrl(raw) {
    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
        if (/^a[15]\.mzstatic\.com$/.test(url.hostname)) {
            // these hosts serve the original upload. it's 403 since Oct 2026.
            // same path under /image/thumb/ still works
            const asset = /^\/(?:us\/r1000\/0|r40)\/(.+)$/.exec(url.pathname);
            if (!asset) return '';
            url.pathname = '/image/thumb/' + asset[1];
            if (!/\/\d{2,5}x\d{2,5}[^/]*$/.test(url.pathname)) url.pathname += '/1200x1200bb.jpg';
        } else if (!/^is\d+(?:-ssl)?\.mzstatic\.com$/.test(url.hostname)) return '';
        url.hostname = 'is1-ssl.mzstatic.com';
        return url.href;
    } catch { return ''; }
}

export function createArtworkLoader({ fetch, proxyUrl, maxBytes = 16 * 1024 ** 2, maxEntries = 8,
    ttlMs = 5 * 60 * 1000, directIdleMs = 15000, now = Date.now }) {
    const cache = new Map(), pending = new Map();
    let cachedBytes = 0;
    const remove = key => {
        const entry = cache.get(key);
        if (entry) { cachedBytes -= entry.blob.size; cache.delete(key); }
    };
    const remember = (key, blob) => {
        if (blob.size > maxBytes) return;
        for (const [key, entry] of cache) if (entry.expires <= now()) remove(key);
        while (cache.size && (cache.size >= maxEntries || cachedBytes + blob.size > maxBytes)) remove(cache.keys().next().value);
        cache.set(key, { blob, expires: now() + ttlMs }); cachedBytes += blob.size;
    };
    const attempt = async (url, signal, direct) => {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
        let timer, reader;
        const arm = () => {
            clearTimeout(timer);
            if (direct) timer = setTimeout(cancel, directIdleMs);
        };
        try {
            arm();
            const response = await fetch(url, direct ? { signal: controller.signal, mode: 'cors', credentials: 'omit',
                redirect: 'error', referrerPolicy: 'no-referrer' } : { signal: controller.signal });
            if (!response.ok) { await response.body?.cancel().catch(() => {}); return null; }
            const type = response.headers.get('content-type') || '';
            if (type && !/^image\//i.test(type) && !/^application\/octet-stream(?:;|$)/i.test(type)) {
                await response.body?.cancel().catch(() => {}); return null;
            }
            let blob;
            if (response.body) {
                reader = response.body.getReader();
                const chunks = [];
                while (true) {
                    arm();
                    const { done, value } = await reader.read();
                    checkAbort(controller.signal);
                    if (done) break;
                    chunks.push(value);
                }
                blob = new Blob(chunks, { type });
            } else blob = await response.blob();
            checkAbort(controller.signal);
            return blob.size ? blob : null;
        } catch {
            checkAbort(signal);
            return null;
        } finally {
            clearTimeout(timer); signal.removeEventListener('abort', cancel);
            if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        }
    };
    const load = async (raw, signal) => {
        let blob = await attempt(raw, signal, true);
        checkAbort(signal);
        if (!blob) blob = await attempt(proxyUrl(raw), signal, false);
        checkAbort(signal);
        if (!blob) throw new Error('Artwork unavailable');
        return blob;
    };
    const subscribe = (entry, signal) => new Promise((resolve, reject) => {
        const user = {};
        entry.users.add(user);
        const cleanup = () => { signal?.removeEventListener('abort', cancel); entry.users.delete(user); };
        const cancel = () => {
            cleanup(); reject(abortError());
            if (!entry.users.size) {
                if (pending.get(entry.key) === entry) pending.delete(entry.key);
                entry.controller.abort();
            }
        };
        signal?.addEventListener('abort', cancel, { once: true });
        entry.promise.then(blob => { cleanup(); resolve(blob); }, error => { cleanup(); reject(error); });
        if (signal?.aborted) cancel();
    });
    const blob = (value, signal) => {
        checkAbort(signal);
        const raw = typeof value === 'string' ? normalizeArtworkUrl(value.trim()) : '';
        if (!raw) return Promise.reject(new Error('Artwork unavailable'));
        const hit = cache.get(raw);
        if (hit?.expires > now()) {
            cache.delete(raw); cache.set(raw, hit);
            return Promise.resolve(hit.blob);
        }
        remove(raw);
        let entry = pending.get(raw);
        if (!entry) {
            entry = { key: raw, controller: new AbortController(), users: new Set() };
            pending.set(raw, entry);
            entry.promise = load(raw, entry.controller.signal).then(blob => {
                checkAbort(entry.controller.signal);
                if (pending.get(raw) === entry) remember(raw, blob);
                return blob;
            }).finally(() => { if (pending.get(raw) === entry) pending.delete(raw); });
        }
        return subscribe(entry, signal);
    };
    return {
        blob,
        async buffer(value, signal) {
            const image = await blob(value, signal); checkAbort(signal);
            const bytes = await image.arrayBuffer(); checkAbort(signal); return bytes;
        },
        clear() {
            for (const entry of pending.values()) entry.controller.abort();
            pending.clear(); cache.clear(); cachedBytes = 0;
        }
    };
}

// blob URLs because of COEP require-corp in public/_headers.
// a plain cross-origin CSS background gets blocked
export function createArtworkBackground(loader, apply, urls = URL) {
    let controller, background, currentUrl = '/icon.png', generation = 0, source = '';
    const release = () => {
        if (background && --background.users === 0) { urls.revokeObjectURL(background.url); backgroundImages.get(background.blob)?.delete(urls); }
        background = null;
    };
    const clear = () => {
        generation++; controller?.abort(); controller = null; source = '';
        currentUrl = '/icon.png'; apply(currentUrl); release();
    };
    return {
        clear,
        get currentUrl() { return currentUrl; },
        async set(value) {
            const raw = typeof value === 'string' ? value.trim() : '';
            if (raw && raw === source) return;
            clear(); source = raw;
            if (!raw || raw === '/icon.png' || raw === 'icon.png') return;
            if (/^(?:blob:|data:image\/)/i.test(raw)) { currentUrl = raw; apply(raw); return; }
            const version = generation, active = new AbortController(); controller = active;
            try {
                const image = await loader.blob(raw, active.signal);
                if (generation !== version || active.signal.aborted) return;
                let resources = backgroundImages.get(image);
                if (!resources) { resources = new Map(); backgroundImages.set(image, resources); }
                let resource = resources.get(urls);
                if (!resource) { resource = { blob: image, url: urls.createObjectURL(image), users: 0 }; resources.set(urls, resource); }
                resource.users++; background = resource; currentUrl = resource.url; apply(currentUrl);
            } catch { if (generation === version) source = ''; }
            finally { if (controller === active) controller = null; }
        }
    };
}
