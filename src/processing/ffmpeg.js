export const FFMPEG_VERSION = '0.8.5';
export const FFMPEG_CORE = {
    'ffmpeg-core.js': 'c3ced425be69690855a325019378e8d64c6af64a8d6b178a4a0439f983060c5d',
    'ffmpeg-core.wasm': '6e3bb1e569fe4ab7d2dff65bcbb4cc3200b09a6b0b16dbe07a424b39dacd7faf',
    'ffmpeg-core.worker.js': 'dce31a8de632d0b8aa9928dbcf5f6a108bef6312c52d19d66515ebb9167f7c4a',
};
// browsers keep this folder for a year (public/_headers), so a new version needs a new name
export const FFMPEG_FOLDER = `/vendor/ffmpeg/core-${FFMPEG_VERSION}/`;
export const FFMPEG_ERROR = 'Could not load FFmpeg. Please try again.';

// Cloudflare once took half an hour to send the wasm, and AAC was stuck the whole time.
// jsDelivr has the same files
const SOURCES = [FFMPEG_FOLDER, `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_VERSION}/dist/`];
const MAX_SILENCE = 10000;

async function download(url) {
    const stop = new AbortController();
    let timer;
    const restartTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => stop.abort(), MAX_SILENCE);
    };
    restartTimer();
    try {
        const response = await fetch(url, { signal: stop.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const reader = response.body.getReader();
        const parts = [];
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parts.push(value);
            restartTimer();
        }
        return await new Blob(parts).arrayBuffer();
    } finally {
        clearTimeout(timer);
    }
}

async function sha256(data) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function getFile(name) {
    for (const source of SOURCES) {
        try {
            const data = await download(source + name);
            // a missing file comes back as index.html with a 200
            if (await sha256(data) === FFMPEG_CORE[name]) return data;
        } catch { }
    }
    throw new Error(FFMPEG_ERROR);
}

// load() fetches the files itself and never times out. so it gets ours when it
// asks for them
async function loadCore(ffmpeg) {
    const names = Object.keys(FFMPEG_CORE);
    const data = await Promise.all(names.map(getFile));
    const files = new Map(names.map((name, i) => [new URL(FFMPEG_FOLDER + name, location.href).href, data[i]]));
    const realFetch = window.fetch;
    window.fetch = (url, options) => files.has(url)
        ? Promise.resolve(new Response(files.get(url)))
        : realFetch.call(window, url, options);
    try {
        await ffmpeg.load();
    } finally {
        window.fetch = realFetch;
    }
}

let loading = null;

// Cancel only stops the waiting. the files keep loading for the next song
export async function loadFfmpeg(ffmpeg, signal) {
    signal?.throwIfAborted();
    if (ffmpeg.isLoaded()) return;
    loading ||= loadCore(ffmpeg).finally(() => { loading = null; });
    let cancel;
    try {
        await Promise.race([loading, new Promise((_, reject) => {
            cancel = () => reject(signal.reason);
            signal?.addEventListener('abort', cancel, { once: true });
        })]);
    } finally {
        signal?.removeEventListener('abort', cancel);
    }
}
