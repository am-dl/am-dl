// with the [assets] binding in wrangler.worker.toml, Cloudflare serves matching
// static files before this runs. only /api/* and unknown paths get here, and
// unknown paths go back to the asset server
import { app } from '../server/app.js';

export default {
    fetch(request, env, ctx) {
        const { pathname } = new URL(request.url);
        if (pathname === '/api' || pathname.startsWith('/api/')) {
            return app(request, env, ctx);
        }
        if (env.ASSETS) return env.ASSETS.fetch(request);
        return new Response('Not found', { status: 404 });
    }
};
