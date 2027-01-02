import { COUNTRY } from '../country.js';
import { validQuery, validBody } from './lib/request-policy.js';
import { fixtureMode } from './fixture.js';
import { createRouter } from './router.js';
import { withCors } from './middleware/cors.js';
import media from './routes/media.js';
import lyrics from './routes/lyrics.js';
import album from './routes/metadata/album.js';
import song from './routes/metadata/song.js';
import video from './routes/metadata/video.js';
import track from './routes/metadata/track.js';
import artwork from './routes/artwork.js';
import aac from './routes/prepare/aac.js';
import atmos from './routes/prepare/atmos.js';
import mv from './routes/prepare/mv.js';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function createApp({ country = COUNTRY } = {}) {
    const router = createRouter();
    router.route(['GET', 'HEAD'], '/api/media', media);
    router.get('/api/lyrics', lyrics);
    router.get('/api/metadata/album', album);
    router.get('/api/metadata/song', song);
    router.get('/api/metadata/video', video);
    router.get('/api/metadata/track', track);
    router.get('/api/artwork', artwork);
    router.post('/api/prepare/aac', aac);
    router.get('/api/prepare/atmos', atmos);
    router.get('/api/prepare/mv', mv);

    async function dispatch(context) {
        const { request, env } = context;
        // a Host like "localhost/api/media?" would change the path the router sees
        if (/[^\w.:[\]-]/.test(request.headers.get('host') || '')) return new Response(null, { status: 400 });
        if (fixtureMode(env) && new URL(request.url).pathname === '/api/media') {
            return new Response(null, { status: 404 });
        }
        if (request.url.length > 8192) return new Response(null, { status: 414 });
        const { pathname, searchParams } = new URL(context.request.url);
        const matched = router.match(context.request.method, pathname);
        if (!matched) {
            return Response.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
        }
        if (matched.status === 405) {
            return Response.json({ error: 'Method not allowed' }, {
                status: 405,
                headers: { ...NO_STORE, Allow: matched.allow }
            });
        }
        if (!validQuery(pathname, searchParams)) return Response.json({ error: 'Invalid parameters' }, { status: 400 });
        if (request.method === 'POST') {
            if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return new Response(null, { status: 415 });
            const reader = request.body?.getReader();
            if (!reader) return new Response(null, { status: 400 });
            const bytes = new Uint8Array(32768);
            let size = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (size + value.length > bytes.length) {
                        await reader.cancel();
                        return new Response(null, { status: 413 });
                    }
                    bytes.set(value, size);
                    size += value.length;
                }
                const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size));
                if (!validBody(body)) return Response.json({ error: 'Invalid request' }, { status: 400 });
                context.request = new Request(request.url, { method: 'POST', headers: request.headers, body, signal: request.signal });
            } catch {
                return new Response(null, { status: 400 });
            }
        }
        return matched.handler(context);
    }

    return function app(request, env, ctx) {
        const context = { request, env: { ...env, STOREFRONT: country }, ctx };
        return withCors(context, () => dispatch(context));
    };
}

export const app = createApp();
