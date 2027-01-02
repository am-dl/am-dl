# Backend adapters

The backend is one portable function in [`../server/app.js`](../server/app.js):

```js
app(request, env, ctx) -> Promise<Response>
```

- `request` / the returned `Response` are the standard Fetch API types.
- `env` is a plain object of configuration (`MEDIA_USER_TOKEN`,
  `AAC_API`, `ATMOS_API`, `ATMOS_TOKEN`, `MV_API`, `MV_TOKEN`,
  `ALLOWED_ORIGINS`, ...). Each adapter supplies it from its own source.
- `ctx` is optional and may carry `waitUntil(promise)`. The current routes do
  not use it. Pass `{}` where a platform has no equivalent.

Routing, CORS and every handler live in `server/`, so the same code runs on any
runtime that speaks Fetch. An adapter only has to turn an incoming request into
a `Request`, provide `env`, and send the `Response` back.

## Included adapters

| Platform | Entry | Run / deploy | Status |
| --- | --- | --- | --- |
| **Cloudflare Pages** (default) | [`../functions/api/[[path]].js`](../functions/api/%5B%5Bpath%5D%5D.js) | `npm run deploy` | serves `dist/` automatically |
| **Cloudflare Workers** | [`worker.js`](worker.js) + [`../wrangler.worker.toml`](../wrangler.worker.toml) | `npm run deploy:worker` | `[assets]` serves `dist/` + SPA fallback |
| **Node** (18.17+) | [`node.js`](node.js) | `npm run start:node` | API only. Put a static server in front |
| **Deno** | [`deno.js`](deno.js) | `npm run start:deno` | API only |
| **Bun** | [`bun.js`](bun.js) | `npm run start:bun` | API only |

On Pages, static `dist/` is served automatically and the catch-all forwards
`/api/*` to the app. On Workers the `[assets]` binding serves `dist/` and
`worker.js` forwards `/api/*` and the SPA fallback. The Node/Deno/Bun entries
serve the **API** on `PORT` (default 8788). Serve the built `dist/` with any
static file server, or put a reverse proxy (nginx, Caddy) in front that routes
`/api/*` to the backend and everything else to `dist/`.

> Deno 2.9 and Bun 1.5 were checked by hand with fixture data (routing, preflight,
> 404/405/413, slow replies). Vercel and Netlify were checked with a real deploy,
> but without downloading a song.
>
> Behind an HTTPS proxy, set `ALLOWED_ORIGINS` to the site's origin (for example
> `https://music.example`). Without it the browser's POST requests get a 403.

## Vercel and Netlify

`npm run deploy` is only for Cloudflare. For these two, follow steps 1 to 3 of
[Setting up](../README.md#setting-up), add the files below and deploy with their own
tools. The settings in `.dev.vars` aren't uploaded, so enter them on their website, or
import the file on Netlify.

### Vercel

`api/index.js`

```js
import '../adapters/transport.js';
import { app } from '../server/app.js';

export default {
    fetch: request => app(request, process.env, { waitUntil() {} }),
};
```

`vercel.json`. The headers are the same as in `public/_headers`. AAC fails without the
two Cross-Origin ones.

```json
{
    "rewrites": [{ "source": "/api/(.*)", "destination": "/api" }],
    "headers": [
        {
            "source": "/(.*)",
            "headers": [
                { "key": "Cross-Origin-Opener-Policy", "value": "same-origin" },
                { "key": "Cross-Origin-Embedder-Policy", "value": "require-corp" },
                { "key": "Referrer-Policy", "value": "no-referrer" },
                { "key": "X-Content-Type-Options", "value": "nosniff" },
                { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob: https://itunes.apple.com https://*.itunes.apple.com https://*.mzstatic.com https://*.cdn-apple.com https://cdn.jsdelivr.net/npm/@ffmpeg/; media-src blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" }
            ]
        }
    ]
}
```

```sh
npx vercel link
```

Add your settings in the project's **Settings > Environment Variables**, then deploy:

```sh
npx vercel deploy --prod
```

### Netlify

`netlify/edge-functions/api.js`

```js
import { app } from '../../server/app.js';
export const config = { path: '/api/*' };
export default (request, context) =>
  app(request, Netlify.env.toObject(), { waitUntil: context.waitUntil });
```

`netlify.toml`

```toml
[build]
  command = "npm run build"
  publish = "dist"
```

```sh
npx netlify-cli login
npx netlify-cli sites:create
npx netlify-cli env:import .dev.vars
npx netlify-cli deploy --prod
```

If visitors see a Netlify login page, make the project public in its Netlify settings.

## Writing a new adapter

1. Build a Fetch `Request` from the platform's incoming request (URL, method,
   headers, body).
2. Gather configuration into a plain `env` object.
3. `const response = await app(request, env, ctx);`
4. Send `response` back in the platform's own terms.

If `app` needs a value the platform exposes differently (an async secret
store, say), read it before the call and put it on `env`.

## Public sites

am-dl has no sign-in and no rate limits. Anyone who can open the site can use your
Apple Music account and media services, as often as they want. If that isn't what
you want, put something in front of it:

- **Sign-in**: Cloudflare Access, or a login on your reverse proxy.
- **Rate limits**: a limit on `/api/*` per user or IP. An album sends several
  requests per song, so don't set it too low.

Rules on your own domain don't cover the `*.pages.dev` address. Protect it with
Cloudflare Access or redirect it to your domain.

## Behind a proxy

Set `ALLOWED_ORIGINS` to the exact address of your site if HTTPS ends at the proxy.
Requests started by another website get a 403 unless that site is in
`ALLOWED_ORIGINS`. For this to work, the proxy must pass `Origin` and
`Sec-Fetch-Site` through, and should check `Host`.

Node, Bun and Deno only accept connections from the same computer unless `BIND_HOST`
is set. On hosts other than Cloudflare, send the same headers as `public/_headers`.
AAC fails without the two Cross-Origin headers.

## Outbound access

A hostname can point to a private address such as `127.0.0.1` or `192.168.1.1`.
What to do about it depends on where the backend runs:

- **Node, Bun, Deno, Vercel**: nothing. [`transport.js`](transport.js) checks every
  address while connecting. It ignores `HTTP_PROXY` and `HTTPS_PROXY`.
- **Netlify and other adapters**: not checked. If the platform runs
  `undici`, import `transport.js` in your adapter. Otherwise block private and
  cloud metadata addresses (`169.254.169.254`) in the firewall.
- **Cloudflare**: nothing by default. A Worker can't reach your network. If you
  connect one to it (Cloudflare Tunnel, a VPC binding), limit it to the services
  it needs, because the app doesn't check addresses there.

Use HTTPS provider URLs on port 443.
The media proxy accepts Apple media and artwork hosts. Add any additional
trusted media hosts individually in PROXY_ALLOWED_HOSTS. Migrate any entries
from PROXY_ALLOWED_HOST_SUFFIXES to exact names before upgrading. Keep provider
hosts separate from media hosts. Signed CDN query strings pass through intact.
