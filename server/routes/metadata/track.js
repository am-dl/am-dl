import { buildTrackMetadataPayload } from '../../lib/track.js';
import { fixtureMode, fixtureTrackMetadata } from '../../fixture.js';

const NO_STORE = { 'Cache-Control': 'no-store' };

export default async function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureTrackMetadata(context);
    const params = new URL(context.request.url).searchParams;
    try {
        const payload = await buildTrackMetadataPayload({ trackId: params.get('id'), albumId: params.get('albumId') }, context.env,
            { signal: context.request.signal });
        return Response.json(payload, { headers: NO_STORE });
    } catch (error) {
        if (context.request.signal.aborted) throw error;
        const status = Number(error?.status) || 500;
        if (!error?.publicMessage) console.error('[metadata track] request failed');
        return Response.json({ error: error?.publicMessage || 'Unable to load metadata. Please try again.' }, { status, headers: NO_STORE });
    }
}
