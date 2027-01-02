import { preparationResponse, readQueryPayload } from '../../lib/json.js';
import { fixtureMode, fixtureAtmos } from '../../fixture.js';
import { readStorefrontConfig } from '../../lib/storefront.js';
import {
    normalizeAtmosFailure,
    atmosUpstreamFailure,
    buildAtmosAuthHeaders,
    getAtmosApiUrl,
    readUpstreamBody,
} from '../../lib/atmos.js';
import { validateTargetUrl } from '../../lib/secure-fetch.js';
import { fetchUpstream } from '../../lib/upstream.js';

export default async function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureAtmos(context);
    const { request, env } = context;
    const atmosApi = getAtmosApiUrl(env);

    if (!atmosApi) {
        console.error('[prepare atmos] missing ATMOS_API configuration');
        return atmosUpstreamFailure(500);
    }

    const incomingUrl = new URL(request.url);
    const clientPayload = readQueryPayload(incomingUrl.searchParams.get('q'));

    const { id, codec } = clientPayload;

    let storefront;
    try {
        storefront = readStorefrontConfig(env).storefront;
    } catch {
        console.error('[prepare atmos] storefront configuration missing');
        return atmosUpstreamFailure(500);
    }
    const payload = { id: String(id), codec, storefront, region: storefront,
        url: 'https://music.apple.com/' + storefront + '/song/' + id };
    for (const field of ['song_name', 'artist_name']) {
        const value = clientPayload[field];
        if (typeof value === 'string' && value.length <= 1024) payload[field] = value;
    }
    if (/^\d{1,20}$/.test(String(clientPayload.album_id || ''))) payload.album_id = String(clientPayload.album_id);
    const upstreamQuery = '?q=' + encodeURIComponent(JSON.stringify(payload));

    let upstreamResponse;
    try {
        upstreamResponse = await fetchUpstream(`${atmosApi}/api/atmos/keys${upstreamQuery}`, {
            method: 'GET',
            headers: buildAtmosAuthHeaders(env),
            signal: request.signal
        }, { service: 'atmos', env, label: 'atmos-keys' });
    } catch (error) {
        console.error('[prepare atmos] upstream request failed:');
        return atmosUpstreamFailure(500);
    }

    const bodyText = await readUpstreamBody(upstreamResponse);

    if (!upstreamResponse.ok) {
        let payload;
        try { payload = JSON.parse(bodyText); } catch {}
        return Response.json(normalizeAtmosFailure(payload, upstreamResponse.status, env), { status: upstreamResponse.status });
    }

    const contentType = upstreamResponse.headers.get('Content-Type') || '';
    if (contentType.includes('application/json')) {
        try {
            const upstream = JSON.parse(bodyText);
            if (!validateTargetUrl(upstream?.stream_url, env).ok || !upstream.key1) return atmosUpstreamFailure(502);
            const payload = { stream_url: upstream.stream_url };
            for (const field of ['key0', 'key1']) {
                if (typeof upstream[field] === 'string') payload[field] = upstream[field];
            }
            if (!payload.key1) return atmosUpstreamFailure(502);
            return preparationResponse(payload, upstreamResponse.status);
        } catch {
            return atmosUpstreamFailure(500);
        }
    }

    return atmosUpstreamFailure(502);
}
