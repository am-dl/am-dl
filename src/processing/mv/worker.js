import { createDecryptor } from '../decrypt.js';
import { openFolder, openFile, Movie, STORAGE_FULL } from './store.js';
import { PieceDecryptor } from './pieces.js';
import { downloadPlaylist, mediaUrl } from './hls.js';
import { inspectFile, planMux, writeMux, verifyMux } from 'mp4processor';
import { extractMp4Captions } from 'subtitlejs';
import { subtitleTrack } from 'mp4processor';
import { tagMovieHeader } from './tags.js';
import { withMvVideoDefinition } from './mvmetadata.js';
import { u16 } from './boxes.js';

let busy = false;
self.onmessage = async ({ data }) => {
    if (busy) return;
    busy = true;
    const { id, payload } = data;
    const open = [];
    let directory, complete = false;
    let lastProgress = 0;
    const mediaFetch = label => {
        const reported = new Set();
        const record = status => {
            if (reported.has(status)) return;
            reported.add(status);
            self.postMessage({ id, type: 'request-status', label, status });
        };
        return async (...args) => {
            try {
                const response = await fetch(...args);
                record(response.status);
                return response;
            } catch (error) { record('No response'); throw error; }
        };
    };
    const progress = (stage, percent, force = false, download) => {
        if (!force && performance.now() - lastProgress < 250) return;
        lastProgress = performance.now(); self.postMessage({ id, type: 'progress', stage, percent,
            ...(download ? { downloadedBytes: download.downloadedBytes, totalBytes: download.totalBytes } : {}) });
    };
    try {
        if (!navigator.storage?.getDirectory) throw new Error('Disk storage unavailable');
        directory = await openFolder(payload.directory);
        const source = payload.moduleText.replace(/import\.meta\.url/g, JSON.stringify(payload.moduleUrl));
        const moduleBlob = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
        let factory;
        try { factory = (await import(/* @vite-ignore */ moduleBlob)).default; }
        finally { URL.revokeObjectURL(moduleBlob); }
        const decrypt = await createDecryptor(() => factory({ wasmBinary: payload.wasmBinary, print() {}, printErr() {} }));
        const download = async (stage, label, start, share) => {
            const { url, key } = payload.preparation[stage], file = await openFile(directory, stage);
            if (file.handle) open.push(file.handle);
            const pieces = new PieceDecryptor(input => decrypt(input, key, true), file);
            progress(stage, start, true);
            await downloadPlaylist(mediaUrl(url), pieces, {
                fetchMedia: mediaFetch(label),
                onProgress: (n, bytes) => progress(stage, start + n * share, n === 0 || bytes.complete, bytes)
            });
            await pieces.finish();
            return file;
        };
        const video = await download('video', 'Video transfer', 5, 65);
        const audio = await download('audio', 'Audio transfer', 70, 10);
        const videoInfo = inspectFile(video), audioInfo = inspectFile(audio);
        const videoTrack = videoInfo.tracks.find(track => track.handler === 'vide');
        const audioTrack = audioInfo.tracks.find(track => track.handler === 'soun');
        if (!videoTrack || !audioTrack) throw new Error('Missing media tracks');
        let captions = { cues: [], srt: '' }, captionsFailed = false;
        if (payload.embedSubtitles || payload.sidecarSubtitles) {
            progress('captions', 80, true);
            try {
                captions = extractMp4Captions(videoTrack, videoInfo.tracks,
                    n => progress('captions', 80 + n * 15), Math.min(videoTrack.startDts / videoTrack.timescale, audioTrack.startDts / audioTrack.timescale));
                captionsFailed = captions.unsupported;
            } catch { captionsFailed = true; }
        }
        // subtitleTrack() needs the audio track to pick a free alternate group.
        // with group 0 everywhere iTunes showed no captions on Auto. not confirmed
        // that this alone fixes it
        const extra = payload.embedSubtitles && captions.cues.length ? [subtitleTrack(captions.cues, videoInfo.timescale, videoTrack, audioTrack)] : [];
        // FIXME (in mp4processor): edits with duration 0 are copied as is.
        // fragmented = "to the end", here = "nothing". not seen in a music video yet
        const plan = planMux(videoTrack, audioTrack, extra);
        const movie = new Movie();
        progress('mux', 95, true);
        await video.close(); await audio.close();
        const fileTags = withMvVideoDefinition(payload.tags, u16(videoTrack.entries[0].bytes, 32), u16(videoTrack.entries[0].bytes, 34));
        const decorate = payload.tag ? moov => tagMovieHeader(moov, fileTags, payload.cover) : moov => moov;
        writeMux(plan, movie, decorate, n => progress('mux', 95 + n * 4));
        const file = movie.finish();
        verifyMux(movie, [videoTrack, audioTrack, ...extra]);
        complete = true;
        progress('complete', 100, true);
        self.postMessage({ id, type: 'result', file, srt: payload.sidecarSubtitles ? captions.srt : '',
            captionsFailed, captionCount: captions.cues.length,
            width: u16(videoTrack.entries[0].bytes, 32), height: u16(videoTrack.entries[0].bytes, 34) });
    } catch (error) {
        self.postMessage({ id, type: 'error', message: error?.message === STORAGE_FULL ? STORAGE_FULL
            : 'Unable to process this video. Check available storage and try again.' });
    } finally {
        for (const handle of open) { try { handle.close(); } catch {} }
        if (!complete && directory) {
            try { const root = await navigator.storage.getDirectory(); await root.removeEntry(payload.directory, { recursive: true }); } catch {}
        }
        busy = false;
    }
};
