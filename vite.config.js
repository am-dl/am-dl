import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { COUNTRY } from './country.js';
import { STOREFRONT_IDS } from './server/lib/ids.js';
import { FFMPEG_CORE, FFMPEG_FOLDER } from './src/processing/ffmpeg.js';

if (!STOREFRONT_IDS[COUNTRY.trim().toLowerCase()]) {
    throw new Error(`"${COUNTRY}" in country.js is not an Apple Music country. Use two letters, like us`);
}

// _headers blocks unpkg, so FFmpeg comes from our own site
// it isn't in the repo because this build uses --enable-nonfree
function readFfmpegCore(name) {
    const data = readFileSync(new URL(`./node_modules/@ffmpeg/core/dist/${name}`, import.meta.url));
    if (createHash('sha256').update(data).digest('hex') !== FFMPEG_CORE[name]) {
        throw new Error(`${name} is not the FFmpeg file we expect, check @ffmpeg/core`);
    }
    return data;
}

const MP4DECRYPT = {
    'mp4decrypt.js': '527365683368a9bedc444153afa4a95f6d2ce9c12dd4955a1ea86ea999c6ae82',
    'mp4decrypt.wasm': 'b006d182d3cb3d2be37ff0aa6efe9da22fd08dca8b410a852967c1c8721d78ec',
};

function readMp4decrypt(name) {
    const data = readFileSync(new URL(`./node_modules/mp4decrypt-wasm/${name}`, import.meta.url));
    if (createHash('sha256').update(data).digest('hex') !== MP4DECRYPT[name]) {
        throw new Error(`${name} is not the mp4decrypt file we expect, check mp4decrypt-wasm`);
    }
    return data;
}

const ffmpegCore = {
    name: 'ffmpeg-core',
    configureServer(server) {
        server.middlewares.use(FFMPEG_FOLDER, (req, res, next) => {
            const name = req.url.slice(1).split('?')[0];
            if (!Object.hasOwn(FFMPEG_CORE, name)) return next();
            res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
            res.end(readFfmpegCore(name));
        });
    },
    generateBundle() {
        for (const name of Object.keys(FFMPEG_CORE)) {
            this.emitFile({ type: 'asset', fileName: `${FFMPEG_FOLDER.slice(1)}${name}`, source: readFfmpegCore(name) });
        }
    },
};

const mp4decrypt = {
    name: 'mp4decrypt',
    configureServer(server) {
        server.middlewares.use('/helper/', (req, res, next) => {
            const name = req.url.slice(1).split('?')[0];
            if (!Object.hasOwn(MP4DECRYPT, name)) return next();
            res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
            res.end(readMp4decrypt(name));
        });
    },
    generateBundle() {
        for (const name of Object.keys(MP4DECRYPT)) {
            this.emitFile({ type: 'asset', fileName: `helper/${name}`, source: readMp4decrypt(name) });
        }
        // the GPL asks for its text to go with the files
        this.emitFile({ type: 'asset', fileName: 'helper/LICENSE.txt',
            source: readFileSync(new URL('./node_modules/mp4decrypt-wasm/LICENSE', import.meta.url)) });
    },
};

export default defineConfig({
    plugins: [ffmpegCore, mp4decrypt],
    // FFmpeg needs these for SharedArrayBuffer. public/_headers has the same two
    server: {
        headers: {
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
        },
        // Vite hides .env by itself but not .dev.vars, and the tokens are in there
        fs: { deny: ['.env', '.env.*', '.dev.vars', '.dev.vars.*', '*.{crt,pem}', '**/.git/**'] },
    },
    worker: {
        format: 'es',
    },
    build: {
        outDir: 'dist',
        rollupOptions: {
            input: {
                main: 'index.html',
            },
        },
    },
});
