// needs Node 18.17 or newer, because of undici
// only serves /api/*, not the site's files. put a static server or
// reverse proxy in front for `dist/`
import { createServer } from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { app } from '../server/app.js';
export { dispatcher, nodeTransport } from './transport.js';

const port = process.env.PORT === '0' ? 0 : Number(process.env.PORT) || 8788;

export const server = createServer(async (req, res) => {
    try {
        // if sent twice, a proxy might trust one and the app the other
        if (['host', 'authorization', 'origin', 'content-type'].some(name => req.headersDistinct[name]?.length > 1)) {
            res.writeHead(400).end();
            return;
        }
        const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
        // the app can stop reading a too large upload. going through a PassThrough keeps
        // req alive, and the rest is thrown away. destroying req resets the connection
        // and the client may never see the 413
        const upload = hasBody ? req.pipe(new PassThrough()) : null;
        upload?.on('close', () => req.resume());

        const gone = new AbortController();
        res.on('close', () => {
            if (res.writableFinished) return;
            gone.abort();
            upload?.destroy();
        });

        let request;
        try {
            request = new Request(`http://${req.headers.host || `localhost:${port}`}${req.url}`, {
                method: req.method,
                headers: req.headers,
                body: upload ? Readable.toWeb(upload) : undefined,
                duplex: 'half',
                signal: gone.signal,
            });
        } catch {
            // bad Host header, or a method like TRACE
            res.writeHead(400).end();
            return;
        }
        const response = await app(request, process.env, { waitUntil() {} });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body) await pipeline(Readable.fromWeb(response.body), res);
        else res.end();
    } catch {
        if (res.destroyed) return;
        console.error('[node adapter] request failed');
        if (res.headersSent) {
            res.destroy();
            return;
        }
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal error' }));
    }
}).listen(port, process.env.BIND_HOST || '127.0.0.1', () => console.log(`am-dl backend on http://localhost:${server.address().port}`));
