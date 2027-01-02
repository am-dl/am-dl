// only serves /api/*, not the site's files. put a static server or
// reverse proxy in front for `dist/`
import { app } from '../server/app.js';
import './transport.js';

Bun.serve({
    hostname: Bun.env.BIND_HOST || '127.0.0.1',
    port: Number(Bun.env.PORT) || 8788,
    // Bun drops quiet requests after 10 s by default. preparing a video can take 235 s.
    // 255 is the maximum
    idleTimeout: 255,
    fetch: (request) => app(request, Bun.env, { waitUntil() {} }),
});

console.log(`am-dl backend on http://localhost:${Number(Bun.env.PORT) || 8788}`);
