const PATHS = { song: 'song', album: 'album', video: 'music-video' };
const KINDS = { song: 'song', songs: 'song', album: 'album', 'music-video': 'video' };

export function isMusicHost(hostname) {
    return /^(?:classical\.|beta\.)?music\.apple\.com$/i.test(hostname);
}

export function readLink(value) {
    try {
        const url = new URL(value);
        if (!isMusicHost(url.hostname)) return null;
        const parts = url.pathname.split('/').filter(Boolean);
        const storefront = /^[a-z]{2}$/i.test(parts[0] || '') ? parts.shift().toLowerCase() : '';
        let kind = KINDS[parts[0]], id = String(parts.at(-1)).replace(/^id/, '');
        // a song copied from its album page is an album link with the song's ID in ?i=
        if (kind === 'album' && url.searchParams.has('i')) {
            kind = 'song';
            id = url.searchParams.get('i');
        }
        return kind && /^\d{1,20}$/.test(id) ? { kind, id, storefront } : null;
    } catch {
        return null;
    }
}

export function buildLink(kind, id, storefront) {
    return `https://music.apple.com/${storefront || 'us'}/${PATHS[kind]}/${id}`;
}
