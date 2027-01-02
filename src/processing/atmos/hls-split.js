// the start of an Atmos file uses Apple's shared prefetch key, the rest the song's
// own key. we always cut after the first segment until Apple made it two (15 s
// each, around Oct 2026). seconds 15-30 were noise then and Apple players stopped
// with "Cannot Decode". so go by the key lines in the playlist
const PREFETCH_KEY = /URI="skd:\/\/itunes\.apple\.com\/P000000000\//;
const APPLE_KEY = /KEYFORMAT="com\.apple\.streamingkeydelivery"/;

const byteRange = value => {
    const match = /^(\d+)(?:@(\d+))?$/.exec(String(value || '').trim());
    return match ? { length: Number(match[1]), offset: match[2] == null ? null : Number(match[2]) } : null;
};

export function hlsSplitMetadata(playlist) {
    let init = null;
    let prefetch = null;
    let pending = null;
    const segments = [];
    for (const raw of String(playlist || '').split('\n')) {
        const line = raw.trim();
        if (line.startsWith('#EXT-X-MAP:')) {
            init = byteRange(/BYTERANGE="([^"]+)"/.exec(line)?.[1]);
        } else if (line.startsWith('#EXT-X-KEY:') && APPLE_KEY.test(line)) {
            prefetch = PREFETCH_KEY.test(line);
        } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
            pending = byteRange(line.slice('#EXT-X-BYTERANGE:'.length));
        } else if (line && !line.startsWith('#')) {
            segments.push({ range: pending, prefetch });
            pending = null;
        }
    }
    if (!init || !segments.length || !segments[0].range) return null;
    let prefetchSize = segments[0].range.length;
    // only works for segments right after the init segment with no gap between them
    if (segments[0].prefetch && init.offset === 0 && segments[0].range.offset === init.length) {
        let end = init.length;
        prefetchSize = 0;
        for (const segment of segments) {
            if (!segment.prefetch || !segment.range || segment.range.offset !== end) break;
            prefetchSize += segment.range.length;
            end += segment.range.length;
        }
    }
    return { initSize: init.length, prefetchSize };
}
