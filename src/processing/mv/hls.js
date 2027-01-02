const APPLE_SUFFIXES = ['itunes.apple.com', 'mzstatic.com'];
export function mediaUrl(raw, base) {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') ||
        !APPLE_SUFFIXES.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) throw new Error('Invalid media URL');
    return url.href;
}
function attributes(line) {
    const result = {};
    const regex = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))(?:,|$)/g;
    let match, end = 0;
    while ((match = regex.exec(line))) {
        if (match.index !== end) throw new Error('Invalid playlist attributes');
        result[match[1]] = match[2] ?? match[3]; end = regex.lastIndex;
    }
    if (end !== line.length) throw new Error('Invalid playlist attributes');
    return result;
}
function range(raw, next) {
    if (!raw) return null;
    const match = /^(\d+)(?:@(\d+))?$/.exec(raw);
    if (!match) throw new Error('Invalid media range');
    const length = Number(match[1]), at = match[2] === undefined ? next : Number(match[2]);
    if (!Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(at + length)) throw new Error('Invalid media range');
    return { at, length };
}
export function parsePlaylist(content, base) {
    if (content.length > 2 * 1024 * 1024 || !content.trimStart().startsWith('#EXTM3U')) throw new Error('Invalid media playlist');
    const parts = [];
    let pending, previous, init, ended = false;
    for (const source of content.split(/\r?\n/)) {
        const line = source.trim();
        if (line.startsWith('#EXT-X-STREAM-INF:')) throw new Error('Expected selected media playlist');
        if (line.startsWith('#EXT-X-MAP:')) {
            const attr = attributes(line.slice(11)), url = mediaUrl(attr.URI, base);
            const bytes = range(attr.BYTERANGE, 0);
            if (init && (init.url !== url || JSON.stringify(init.range) !== JSON.stringify(bytes))) throw new Error('Changing media initialization');
            if (!init) { init = { url, range: bytes }; parts.push(init); }
        } else if (line.startsWith('#EXT-X-BYTERANGE:')) pending = line.slice(17);
        else if (line.startsWith('#EXT-X-KEY:')) {
            const attr = attributes(line.slice(11));
            if (!['NONE', 'SAMPLE-AES', 'SAMPLE-AES-CTR'].includes(attr.METHOD)) throw new Error('Unsupported media encryption');
        } else if (line === '#EXT-X-ENDLIST') ended = true;
        else if (line && !line.startsWith('#')) {
            const url = mediaUrl(line, base);
            const implicit = pending && !pending.includes('@');
            if (implicit && (!previous?.range || previous.url !== url)) throw new Error('Missing media range offset');
            const bytes = range(pending, previous?.range ? previous.range.at + previous.range.length : undefined);
            const part = { url, range: bytes };
            parts.push(part); previous = part; pending = null;
            if (parts.length > 6001) throw new Error('Too many media segments');
        }
    }
    if (!init || parts.length < 2 || !ended || pending) throw new Error('Incomplete media playlist');
    if (parts.every(p => p.url === parts[0].url && p.range) && parts[0].range.at === 0 &&
        parts.every((p, i) => !i || p.range.at === parts[i - 1].range.at + parts[i - 1].range.length)) {
        return [{ url: parts[0].url, range: { at: 0, length: parts.reduce((n, p) => n + p.range.length, 0) } }];
    }
    return parts;
}
async function networkLease(fetchMedia, url, options, idleTimeoutMs) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    let timer;
    const touch = () => { clearTimeout(timer); timer = setTimeout(abort, idleTimeoutMs); };
    const close = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    touch();
    try {
        const response = await fetchMedia(url, { ...options, signal: controller.signal });
        return { response, touch, close };
    } catch (error) { close(); throw error; }
}
async function boundedText(response, touch) {
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('Unable to load media playlist'); }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let text = '', size = 0;
    try {
        for (;;) {
            touch(); const { value, done } = await reader.read(); if (done) break;
            size += value.length;
            if (size > 2 * 1024 * 1024) throw new Error('Media playlist too large');
            text += decoder.decode(value, { stream: true });
        }
        return text + decoder.decode();
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export async function downloadPlaylist(url, output, { signal, fetchMedia = fetch, onProgress = () => {}, idleTimeoutMs = 90000 }) {
    url = mediaUrl(url);
    const playlist = await networkLease(fetchMedia, url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' }, idleTimeoutMs);
    let parts;
    try { parts = parsePlaylist(await boundedText(playlist.response, playlist.touch), playlist.response.url || url); }
    finally { playlist.close(); }
    let knownBytes = parts.reduce((n, p) => n + (p.range?.length || 0), 0);
    let unknownParts = parts.filter(p => !p.range).length, reported = 0;
    const report = (fraction, complete = false) => {
        reported = Math.max(reported, Math.min(1, fraction));
        onProgress(reported, { downloadedBytes: output.size,
            totalBytes: complete ? output.size : !unknownParts && knownBytes >= output.size ? knownBytes : null,
            complete });
    };
    report(0);
    for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        const headers = part.range ? { Range: `bytes=${part.range.at}-${part.range.at + part.range.length - 1}` } : {};
        // only time out when no data arrives, so slow connections can still finish
        const lease = await networkLease(fetchMedia, part.url, { headers, signal, credentials: 'omit', referrerPolicy: 'no-referrer' }, idleTimeoutMs);
        const result = lease.response;
        if (!result.ok || !result.body) { lease.close(); await result.body?.cancel(); throw new Error('Unable to download media'); }
        const reader = result.body.getReader();
        let seen = 0, saved = 0, skip = 0, declared = 0;
        try {
            if (part.range) {
                if (result.status === 206) {
                    const match = /^bytes (\d+)-(\d+)\/(?:\d+|\*)$/.exec(result.headers.get('Content-Range') || '');
                    if (!match || Number(match[1]) !== part.range.at || Number(match[2]) !== part.range.at + part.range.length - 1) throw new Error('Incorrect media range');
                } else if (result.status === 200) skip = part.range.at;
                else throw new Error('Invalid media range response');
            }
            if (!part.range && result.status === 200) {
                const raw = result.headers.get('Content-Length'), encoding = result.headers.get('Content-Encoding');
                const length = raw && /^\d+$/.test(raw) ? Number(raw) : 0;
                // Content-Length is the compressed size. fetch gives us decoded bytes
                if ((!encoding || encoding === 'identity') && Number.isSafeInteger(length) && length > 0) {
                    declared = length; knownBytes += length; unknownParts--;
                    report(reported);
                }
            }
            for (;;) {
                lease.touch(); const { value, done } = await reader.read(); if (done) break;
                const from = Math.min(value.length, Math.max(0, skip - seen));
                seen += value.length;
                const length = part.range ? Math.min(value.length - from, part.range.length - saved) : value.length - from;
                if (length > 0) {
                    await output.write(value.subarray(from, from + length)); saved += length;
                    const total = !unknownParts && knownBytes >= output.size ? knownBytes : 0;
                    report(total ? output.size / total : (index + (declared ? Math.min(1, saved / declared) : 0.5)) / parts.length);
                }
                if (part.range && saved === part.range.length) break;
            }
            if (!saved || (part.range && saved !== part.range.length)) throw new Error('Incomplete media segment');
            if (!part.range) {
                knownBytes += saved - declared;
                if (!declared) unknownParts--;
            }
            report(!unknownParts && knownBytes >= output.size ? output.size / knownBytes : (index + 1) / parts.length);
        } finally { lease.close(); await reader.cancel().catch(() => {}); reader.releaseLock(); }
    }
    report(1, true);
    return output.size;
}
