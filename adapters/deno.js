// only serves /api/*, not the site's files. put a static server or
// reverse proxy in front for `dist/`
import { app } from '../server/app.js';
import './transport.js';

const port = Number(Deno.env.get('PORT')) || 8788;

Deno.serve({ port, hostname: Deno.env.get('BIND_HOST') || '127.0.0.1' }, (request) => app(request, Deno.env.toObject(), { waitUntil() {} }));
