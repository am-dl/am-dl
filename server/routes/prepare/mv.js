import { SERVER_BUSY_ERROR } from '../../../src/errors/server-busy.js';
import { fixtureMode, fixtureMv } from '../../fixture.js';
import { preparationResponse, readQueryPayload } from '../../lib/json.js';
import { validateTargetUrl } from '../../lib/secure-fetch.js';
import { musicVideoTags, musicVideoStreamable } from '../../lib/video.js';
import { MV_NOT_STREAMABLE_CODE, MV_NOT_STREAMABLE_ERROR } from '../../../src/errors/mv-streamable.js';
import { buildMvMetadataTags } from '../../../src/processing/mv/mvmetadata.js';
import { fetchUpstream } from '../../lib/upstream.js';
import { configuredStorefront } from '../../lib/storefront.js';
import { videoIdFor } from '../../lib/catalog.js';

function appleMediaUrl(raw) {
    const checked = validateTargetUrl(raw, {});
    return checked.ok && ['itunes.apple.com', 'mzstatic.com'].some(host =>
        checked.url.hostname === host || checked.url.hostname.endsWith('.' + host));
}

export default async function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureMv(context);
    const { request, env } = context;
    const { MV_API, MV_TOKEN } = env;

    try {
        const urlParams = new URL(request.url).searchParams;
        const qParam = urlParams.get('q');
        const { url, quality = '4k', tag = true } = readQueryPayload(qParam);

        if (typeof url !== 'string' || !/^https:\/\/(?:beta\.|classical\.)?music\.apple\.com\/[a-z]{2}\/music-video\/(?:[^/?#]+\/)?(?:id)?\d{1,20}\/?(?:[?#].*)?$/i.test(url) || !['4k', '1080p'].includes(quality)) {
            return Response.json({ error: 'Use a valid Apple Music video link and quality.' }, { status: 400 });
        }

        const [, linkStorefront, linkId] = /^\/([a-z]{2})\/.*\/(?:id)?(\d{1,20})\/?$/i.exec(new URL(url).pathname);
        if (!MV_API) {
            return Response.json({ error: 'Video service is unavailable. Please try again.' }, { status: 500 });
        }

        const headers = { 'Content-Type': 'application/json' };
        if (MV_TOKEN) {
            headers.Authorization = `Bearer ${MV_TOKEN}`;
        }

        const mvId = await videoIdFor(env, linkId, linkStorefront, request.signal);
        // the site's storefront, not the link's. a storefront mismatch can make it fail
        const preparationUrl = `https://music.apple.com/${configuredStorefront(env)}/music-video/${mvId}`;

        const response = await fetchUpstream(`${String(MV_API).replace(/\/$/, '')}/api/mv/prepare`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ url: preparationUrl, quality }),
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(235000)])
        }, { service: 'mv', env, label: 'mv-prepare' });

        if (!response.ok) {
            await response.body?.cancel();
            console.warn(`[MV preparation] upstream HTTP ${response.status}`);
            // sold but not streamed? those used to just say "try again", which never helped
            if ([404, 502].includes(response.status) &&
                await musicVideoStreamable(mvId, configuredStorefront(env), request.signal, env) === false) {
                console.warn(`[MV preparation] not streamable id=${mvId}`);
                return Response.json({ code: MV_NOT_STREAMABLE_CODE, error: MV_NOT_STREAMABLE_ERROR }, { status: 404 });
            }
            const statusCode = [404, 429, 504].includes(response.status) ? response.status : 502;
            const errorMsg = response.status === 429 ? SERVER_BUSY_ERROR : response.status === 404 ? 'Video unavailable in this region.' : 'Unable to prepare this video. Please try again.';
            return Response.json({ error: errorMsg }, { status: statusCode });
        }

        const upstream = await response.json();
        const data = { version: upstream.version, kind: upstream.kind, mvId: upstream.mvId,
            quality: upstream.quality, storefront: upstream.storefront,
            metadata: Object.fromEntries(Object.entries(upstream.metadata || {}).filter(([key, value]) =>
                (['title','artist','albumArtist','genre','year','releaseDate','artworkUrl','isrc','rating','contentRating','sortTitle','sortArtist','genreId'].includes(key) && ['string','number'].includes(typeof value)) ||
                (key === 'genreNames' && Array.isArray(value) && value.length <= 64 && value.every(v => typeof v === 'string')))),
            video: { url: upstream.video?.url, key: upstream.video?.key }, audio: { url: upstream.audio?.url, key: upstream.audio?.key } };
        if (data?.version !== 1 || data.kind !== 'mv-browser' || !/^\d{1,20}$/.test(data.mvId) || !/^[a-z]{2}$/.test(data.storefront) ||
            !data.metadata || !['video', 'audio'].every(kind => /^[a-f0-9]{32}$/i.test(data[kind]?.key) && appleMediaUrl(data[kind]?.url))) {
            throw new Error('Invalid preparation');
        }
        if (tag !== false) {
            data.tags = buildMvMetadataTags({ ...data.metadata, mvId: data.mvId });
            try {
                const extra = await musicVideoTags(data.mvId, data.storefront, request.signal, env);
                Object.assign(data.tags, extra.tags);
                if (extra.incomplete) data.metadataIncomplete = true;
            }
            catch { data.metadataIncomplete = true; console.warn('[MV metadata] catalog lookup failed'); }
        }

        return preparationResponse(data);

    } catch (e) {
        console.warn('[MV preparation] request failed');
        return Response.json({ error: 'Unable to prepare this video. Please try again.' }, { status: 503 });
    }
}
