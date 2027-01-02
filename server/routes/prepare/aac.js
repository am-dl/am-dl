import { getFreshDeveloperToken } from '../../lib/token.js';
import { isAacBusy, acquireAudioKey } from '../../lib/audio-key.js';
import { fixtureMode, fixtureAac } from '../../fixture.js';
import { SERVER_BUSY_ERROR, SERVER_BUSY_CODE } from '../../../src/errors/server-busy.js';
import { preparationResponse } from '../../lib/json.js';
import { resolveAacPlayback } from '../../lib/track-helpers.js';
import { buildTrackMetadataPayload } from '../../lib/track.js';

export default async function onRequest(context) {
    if (fixtureMode(context.env)) return fixtureAac(context);
  const { AAC_API } = context.env;
  if (!AAC_API) {
    return Response.json({ error: "Server misconfigured: Missing secrets." }, { status: 500 });
  }

  try {
    const { trackId, title, artist, link } = await context.request.json();

    const { signal } = context.request;
    const freshBearerToken = await getFreshDeveloperToken(context.env, signal);

    const playbackResult = await resolveAacPlayback(trackId, freshBearerToken, context.env, { throwTimeouts: true, signal });

    const [resolved, details] = await Promise.all([
      acquireAudioKey({
        env: context.env, trackId, playback: playbackResult, trackMeta: { title, artist, link }, signal,
      }),
      buildTrackMetadataPayload({ trackId }, context.env, {
        developerToken: freshBearerToken, playback: playbackResult, signal
      }).catch(() => null)
    ]);

    return preparationResponse({ ...details, hlsPlaylistUrl: resolved.url, key: resolved.key });

  } catch (e) {
    const busy = isAacBusy(e) && !context.request.signal.aborted;
    const status = busy ? 503 : Number(e?.status || 500);
    const publicMessage = busy ? SERVER_BUSY_ERROR : e?.publicMessage || 'Failed to process request';
    console.error('[prepare aac] Internal error');
    return Response.json({ error: publicMessage, ...(busy ? { code: SERVER_BUSY_CODE } : {}) }, { status });
  }
}
