import { logStatus, updateProgress } from './ui-helpers.js';
import { patchEsdsDecoderConfig, restoreAudioBoxes } from 'mp4processor';
import { readSourceAudioFacts } from './processing/source-facts.js';
import { hlsSplitMetadata } from './processing/atmos/hls-split.js';
import { AudioProcessor } from './processing/client.js';
import { FFMPEG_ERROR, FFMPEG_FOLDER, loadFfmpeg } from './processing/ffmpeg.js';
import { state } from './state.js';
import { canTryDirect, markDirectResult, API_ROUTES, fetchWithRetry } from './api.js';
import { joinBytes, megabytes, readBody } from './transfer.js';

const enhancedProgressBar = document.getElementById('enhanced-progress-bar');

const { createFFmpeg } = FFmpeg;
export const ffmpeg = createFFmpeg({ log: false, corePath: `${FFMPEG_FOLDER}ffmpeg-core.js` });
export const audioProcessor = new AudioProcessor(fetch);

async function fetchPlaylistTextWithFallback(playlistUrl, signal, report = null) {
    const requestFetch = report?.fetch('Audio transfer', fetch) || fetch;
    if (canTryDirect(playlistUrl)) {
        try {
            const directResp = await requestFetch(playlistUrl, { signal });
            if (directResp.ok) {
                markDirectResult(playlistUrl, true);
                return await directResp.text();
            }
            markDirectResult(playlistUrl, false);
        } catch (e) {
            markDirectResult(playlistUrl, false);
        }
    }

    const proxiedUrl = `${API_ROUTES.media}?target=${encodeURIComponent(playlistUrl)}`;
    const playlistResponse = await fetchWithRetry(proxiedUrl, { signal }, 2, 500, requestFetch);
    return playlistResponse.text();
}

export async function decryptAudio(encryptedBuffer, key) {
    // caller still reads this buffer, so send a copy
    const result = await audioProcessor.run('decrypt', { buffer: encryptedBuffer, key }, { signal: state.downloadAbortController.signal });
    return result.buffer;
}

function wasmTempName(prefix, ext) {
    const randomToken = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now()}_${randomToken}.${ext}`;
}

export async function readyFfmpeg(signal = state.downloadAbortController.signal) {
    if (!ffmpeg.isLoaded()) logStatus('Loading FFmpeg...');
    await loadFfmpeg(ffmpeg, signal);
}

// run() doesn't throw when FFmpeg fails. it leaves an empty file or none
async function runFfmpeg(...args) {
    await ffmpeg.run(...args);
    if (!ffmpeg.FS('stat', args.at(-1)).size) throw new Error('FFmpeg wrote an empty file');
}

// iTunes only reads tags from a progressive MP4 so AAC gets remuxed.
// Atmos can't go here. FFmpeg's .m4a muxer rejects ec-3 (see remuxAtmosFile)
export async function remuxAudio(decryptedBuffer, sourceFacts = null) {
    try {
        // FFmpeg drops boxes it doesn't know, so save them first (Apple's sample-entry
        // boxes, `ludt` loudness). it also sets esds max bitrate = average, so
        // constrained VBR looks like CBR. see esds.js and boxes.js in mp4processor
        const facts = sourceFacts || readSourceAudioFacts(decryptedBuffer);
        const originalEsds = facts.esds;
        const appleBoxes = facts.appleBoxes;

        await readyFfmpeg();

        ffmpeg.FS('writeFile', 'decrypted.m4a', new Uint8Array(decryptedBuffer));
        try {
            logStatus('Processing...');
            await runFfmpeg(
                '-i', 'decrypted.m4a',
                '-c:a', 'copy',
                '-map_metadata', '0',
                '-movflags', '+faststart',
                'clean.m4a'
            );
        } catch {
            logStatus('Metadata preservation failed, trying fallback...');
            await runFfmpeg('-i', 'decrypted.m4a', '-f', 'ffmetadata', 'meta.txt');
            await runFfmpeg('-i', 'decrypted.m4a', '-c:a', 'copy',
                '-map_metadata', '-1', '-movflags', '+faststart', 'temp.m4a');
            await runFfmpeg('-i', 'temp.m4a', '-i', 'meta.txt', '-map', '0',
                '-map_metadata', '1', '-c:a', 'copy',
                '-movflags', '+faststart', 'clean.m4a');
        }

        let cleanData = ffmpeg.FS('readFile', 'clean.m4a');

        // grows moov, so do it before the esds patch.
        // restoreAudioBoxes() fixes the chunk offsets
        if (appleBoxes) {
            const restored = restoreAudioBoxes(cleanData, appleBoxes);
            if (restored !== cleanData) {
                cleanData = restored;
            }
        }

        if (originalEsds) {
            patchEsdsDecoderConfig(cleanData, originalEsds);
        }

        // cleanData may be a view into a larger buffer
        const cleanBuffer = cleanData.slice().buffer;

        logStatus('Processing complete');
        return cleanBuffer;

    } catch (error) {
        if (error.name === 'AbortError' || error.message === FFMPEG_ERROR) throw error;
        console.error('Audio processing failed');
        logStatus('Unable to process this audio. Please try again.', true);
        throw error;
    } finally {
        // a leftover clean.m4a could end up saved as the next song
        ['decrypted.m4a', 'clean.m4a', 'temp.m4a', 'meta.txt'].forEach(ffmpegSafeUnlink);
    }
}

export async function fetchEncryptedDataFromHLS(playlistUrl, onProgress, signal, report = null) {
    const requestFetch = report?.fetch('Audio transfer', fetch) || fetch;
    const playlistText = await fetchPlaylistTextWithFallback(playlistUrl, signal, report);
    const lines = playlistText.trim().split('\n');
    const audioFileUrl = lines.find(line => line && !line.startsWith('#'));
    if (!audioFileUrl) throw new Error("Could not find media URL in HLS playlist.");
    const absoluteAudioUrl = new URL(audioFileUrl, playlistUrl).href;

    let useProxyForAudio = true;
    if (canTryDirect(absoluteAudioUrl)) {
        try {
            const directHead = await requestFetch(absoluteAudioUrl, { method: 'HEAD', signal });
            if (directHead.ok && directHead.headers.has('Content-Length')) {
                useProxyForAudio = false;
                markDirectResult(absoluteAudioUrl, true);
            } else {
                markDirectResult(absoluteAudioUrl, false);
            }
        } catch (e) {
            markDirectResult(absoluteAudioUrl, false);
        }
    }

    const audioFetchUrl = useProxyForAudio ? `${API_ROUTES.media}?target=${encodeURIComponent(absoluteAudioUrl)}` : absoluteAudioUrl;
    const audioResponse = await fetchWithRetry(audioFetchUrl, { signal }, 2, 500, report?.fetch('Audio transfer', fetch) || fetch);
    const contentLength = +audioResponse.headers.get('Content-Length');
    const hasLength = Number.isFinite(contentLength) && contentLength > 0;
    if (!hasLength) {
        enhancedProgressBar.removeAttribute('data-determinate');
        return audioResponse.arrayBuffer();
    }
    enhancedProgressBar.setAttribute('data-determinate', 'true');
    const total = megabytes(contentLength);
    return readBody(audioResponse, received => onProgress?.((received / contentLength) * 100,
        { downloaded: megabytes(received), total, type: 'song' }));
}

function ffmpegSafeUnlink(fileName) {
    try {
        ffmpeg.FS('unlink', fileName);
    } catch { }
}

// fallback for when the JS rebuild in the worker fails.
// `-f mp4` because the .m4a (ipod) muxer rejects ec-3
export async function remuxAtmosFile(inputBuffer, atmosPreservation = null) {
    await readyFfmpeg();
    const inputName = wasmTempName('atmos_in', 'm4a');
    const outputName = wasmTempName('atmos_out', 'm4a');
    const bytes = inputBuffer instanceof Uint8Array ? inputBuffer : new Uint8Array(inputBuffer);

    ffmpeg.FS('writeFile', inputName, bytes);
    // FFmpeg would apply the edit list and trim samples. restoreAtmosTiming() puts the
    // list back later and rejects a trimmed file
    const timingInput = atmosPreservation?.timing ? ['-ignore_editlist', '1'] : [];
    try {
        try {
            await runFfmpeg(
                ...timingInput,
                '-i', inputName,
                '-map', '0:a:0',
                '-c', 'copy',
                '-movflags', '+faststart',
                '-f', 'mp4',
                outputName
            );
        } catch {
            ffmpegSafeUnlink(outputName);
            await runFfmpeg(
                ...timingInput,
                '-i', inputName,
                '-c', 'copy',
                '-movflags', '+faststart',
                '-f', 'mp4',
                outputName
            );
        }

        const remuxedData = ffmpeg.FS('readFile', outputName);
        const copied = new Uint8Array(remuxedData.length);
        copied.set(remuxedData);
        if (atmosPreservation) {
            const restored = await audioProcessor.run('preserve-atmos', {
                buffer: copied.buffer, preservation: atmosPreservation
            }, { transfer: [copied.buffer], signal: state.downloadAbortController.signal });
            return restored.buffer;
        }
        return copied.buffer;
    } finally {
        ffmpegSafeUnlink(inputName);
        ffmpegSafeUnlink(outputName);
    }
}

// fragmented MP4s have duration 0 in mvhd/mdhd and players show that
export function patchDuration(buffer, durationInMillis) {
    try {
        if (!durationInMillis || durationInMillis <= 0) return buffer;
        const view = new DataView(buffer);
        const bufLen = buffer.byteLength;

        function forEachChild(offset, end, cb) {
            let pos = offset;
            while (pos + 8 <= end) {
                let size = view.getUint32(pos);
                const type = String.fromCharCode(
                    view.getUint8(pos + 4), view.getUint8(pos + 5),
                    view.getUint8(pos + 6), view.getUint8(pos + 7)
                );
                if (size === 0) size = end - pos;
                if (size === 1) {
                    if (pos + 16 > end) break;
                    size = Number(view.getBigUint64(pos + 8));
                }
                if (size < 8 || pos + size > end) break;
                cb(type, pos, size);
                pos += size;
            }
        }

        function patchDurationBox(boxOffset) {
            const hdr = boxOffset + 8;
            if (hdr + 4 > bufLen) return;
            const version = view.getUint8(hdr);
            let timescale, durOffset, durSize;
            if (version === 1) {
                timescale = view.getUint32(hdr + 20);
                durOffset = hdr + 24;
                durSize = 8;
            } else {
                timescale = view.getUint32(hdr + 12);
                durOffset = hdr + 16;
                durSize = 4;
            }
            if (timescale <= 0 || durOffset + durSize > bufLen) return;
            const dur = Math.round(durationInMillis * timescale / 1000);
            if (dur <= 0) return;
            if (durSize === 4) {
                view.setUint32(durOffset, dur);
            } else {
                view.setUint32(durOffset, 0);
                view.setUint32(durOffset + 4, dur);
            }
        }

        forEachChild(0, bufLen, (type, offset, size) => {
            if (type !== 'moov') return;
            forEachChild(offset + 8, offset + size, (t2, o2) => {
                if (t2 === 'mvhd') patchDurationBox(o2);
                if (t2 === 'trak') {
                    forEachChild(o2 + 8, o2 + size, (t3, o3, s3) => {
                        if (t3 !== 'mdia') return;
                        forEachChild(o3 + 8, o3 + s3, (t4, o4) => {
                            if (t4 === 'mdhd') patchDurationBox(o4);
                        });
                    });
                }
            });
        });
        return buffer;
    } catch (e) {
        console.warn('Failed to patch fragmented MP4 duration:');
        return buffer;
    }
}

export async function downloadHls(streamUrl, onProgress, signal, metadataOut = null, report = null) {
    const requestFetch = report?.fetch('Audio transfer', fetch) || fetch;
    const m3u8Resp = await fetchWithRetry(streamUrl, { signal }, 2, 500, report?.fetch('Audio transfer', fetch) || fetch);
    const m3u8Text = await m3u8Resp.text();

    let initUrl = null;
    let initRange = null;
    const segments = [];

    const lines = m3u8Text.split('\n');
    const baseUrl = streamUrl.substring(0, streamUrl.lastIndexOf('/') + 1);

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line.startsWith('#EXT-X-MAP:')) {
            const uriMatch = line.match(/URI="([^"]+)"/);
            const rangeMatch = line.match(/BYTERANGE="([^"]+)"/);
            if (uriMatch) {
                initUrl = uriMatch[1].startsWith('http') ? uriMatch[1] : baseUrl + uriMatch[1];
            }
            if (rangeMatch) {
                initRange = rangeMatch[1];
            }
        } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
            const byteRange = line.split(':')[1].trim();
            for (let j = i + 1; j < lines.length; j++) {
                const nextLine = lines[j].trim();
                if (nextLine && !nextLine.startsWith('#')) {
                    const segUrl = nextLine.startsWith('http') ? nextLine : baseUrl + nextLine;
                    segments.push({ url: segUrl, range: byteRange });
                    break;
                }
            }
        } else if (line && !line.startsWith('#') && !line.startsWith('EXT')) {
            // the BYTERANGE branch above may have added this segment already
            if (segments.length === 0 || segments[segments.length - 1].url !== (line.startsWith('http') ? line : baseUrl + line) || segments[segments.length - 1].range !== null) {
                const prev = lines[i - 1] || '';
                if (!prev.startsWith('#EXT-X-BYTERANGE')) {
                    const segUrl = line.startsWith('http') ? line : baseUrl + line;
                    segments.push({ url: segUrl, range: null });
                }
            }
        }
    }

    if (!initUrl) {
        throw new Error('Failed to find initialization segment in HLS playlist');
    }

    if (metadataOut && initRange && segments.length > 0 && segments[0].range) {
        const split = hlsSplitMetadata(m3u8Text);
        metadataOut.initSize = split?.initSize ?? parseInt(initRange.split('@')[0], 10);
        metadataOut.prefetchSize = split?.prefetchSize ?? parseInt(segments[0].range.split('@')[0], 10);
    }

    // Atmos is byte ranges of one file, so fetch it once (was ~150 requests)
    const isSingleFile = segments.length > 0 && segments.every(s => s.url === initUrl);

    if (isSingleFile) {
        if (onProgress) onProgress(0, { downloaded: 0, total: '??' });

        const fullResp = await fetchWithRetry(initUrl, { signal }, 2, 500, requestFetch);

        const totalSize = parseInt(fullResp.headers.get('content-length'), 10) || 0;
        const total = totalSize ? megabytes(totalSize) : '??';
        return readBody(fullResp, received => onProgress?.(
            totalSize ? Math.round((received / totalSize) * 100) : Math.min(99, Math.round(Math.log10(received + 1) * 15)),
            { downloaded: megabytes(received), total }));
    }

    const initHeaders = initRange ? { 'Range': `bytes=${initRange.split('@')[1]}-${parseInt(initRange.split('@')[1]) + parseInt(initRange.split('@')[0]) - 1}` } : {};
    const initResp = await fetchWithRetry(initUrl, { signal, headers: initHeaders }, 2, 500, requestFetch);
    const initData = new Uint8Array(await initResp.arrayBuffer());

    let downloadedBytes = initData.length;
    const segmentBuffers = new Array(segments.length);
    const PARALLEL_LIMIT = 10;
    const batchSize = PARALLEL_LIMIT;

    const segmentTotalSize = await getTotalSize(segments, signal);
    const totalSize = segmentTotalSize + initData.length;
    const totalSizeMB = megabytes(totalSize);

    for (let i = 0; i < segments.length; i += batchSize) {
        const batch = segments.slice(i, i + batchSize);
        const promises = batch.map((seg, j) => {
            const index = i + j;
            const headers = seg.range ? { 'Range': `bytes=${seg.range.split('@')[1]}-${parseInt(seg.range.split('@')[1]) + parseInt(seg.range.split('@')[0]) - 1}` } : {};

            return fetchWithRetry(seg.url, { signal, headers }, 2, 500, requestFetch).then(async r => {
                const buffer = await r.arrayBuffer();
                segmentBuffers[index] = buffer;
                downloadedBytes += buffer.byteLength;

                if (onProgress) {
                    const percentage = Math.round(((index + 1) / segments.length) * 100);
                    onProgress(percentage, {
                        downloaded: megabytes(downloadedBytes),
                        total: totalSizeMB
                    });
                }
            });
        });
        await Promise.all(promises);
    }

    return joinBytes([initData, ...segmentBuffers.map(buffer => new Uint8Array(buffer))]).buffer;
}

export async function parseAudioHlsForUrl(playlistUrl, signal, report = null) {
    const requestFetch = report?.fetch('Audio transfer', fetch) || fetch;
    const playlistText = await fetchPlaylistTextWithFallback(playlistUrl, signal, report);
    const lines = playlistText.trim().split('\n');
    const m4aRelativeUrl = lines.find(line => line && !line.startsWith('#'));
    if (!m4aRelativeUrl) throw new Error('No M4A URL in HLS playlist');

    const m4aUrl = new URL(m4aRelativeUrl, playlistUrl).href;

    let downloadUrl = `${API_ROUTES.media}?target=${encodeURIComponent(m4aUrl)}`;
    let estimatedSizeBytes = 0;
    let useDirect = false;

    if (canTryDirect(m4aUrl)) {
        try {
            const directHead = await requestFetch(m4aUrl, { method: 'HEAD', signal });
            if (directHead.ok && directHead.headers.has('Content-Length')) {
                estimatedSizeBytes = +directHead.headers.get('Content-Length') || 0;
                if (estimatedSizeBytes > 0) {
                    useDirect = true;
                    downloadUrl = m4aUrl;
                    markDirectResult(m4aUrl, true);
                }
            } else {
                markDirectResult(m4aUrl, false);
            }
        } catch {
            markDirectResult(m4aUrl, false);
        }
    }

    if (!useDirect) {
        try {
            const proxiedHead = await requestFetch(downloadUrl, { method: 'HEAD', signal });
            if (proxiedHead.ok && proxiedHead.headers.has('Content-Length')) {
                estimatedSizeBytes = +proxiedHead.headers.get('Content-Length') || 0;
            }
        } catch {
            estimatedSizeBytes = 0;
        }
    }

    return { downloadUrl, estimatedSizeBytes };
}

export async function fetchBufferWithProgress(url, totalSize, signal, onProgress, report = null) {
    const response = await fetchWithRetry(url, { signal }, 2, 500, report?.fetch('Audio transfer', fetch) || fetch);
    if (!response.body) throw new Error('Unable to download this audio. Please try again.');

    return readBody(response, onProgress && (received =>
        onProgress(received, totalSize, totalSize > 0 ? (received / totalSize) * 100 : 0)));
}

export async function downloadBuffer(streamUrl, signal, startPercent, endPercent, report = null) {
    const requestFetch = report?.fetch('Audio transfer', fetch) || fetch;
    const response = await requestFetch(streamUrl, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const totalBytes = parseInt(response.headers.get('Content-Length') || '0', 10);
    return readBody(response, received => {
        const percent = totalBytes > 0 ? (received / totalBytes) * 100 : Math.min(96, Math.log10(received + 1) * 18);
        const size = totalBytes > 0 ? `${megabytes(received)} / ${megabytes(totalBytes)}` : megabytes(received);
        updateProgress(startPercent + (percent / 100) * (endPercent - startPercent), `Archiving... ${size} MB`);
    });
}

async function getTotalSize(segments, signal) {
    if (!segments || segments.length === 0) return 0;

    if (segments[0].range) {
        let total = 0;
        for (const seg of segments) {
            if (seg.range) {
                total += parseInt(seg.range.split('@')[0], 10);
            }
        }
        return total;
    }

    const midIndex = Math.floor(segments.length / 2);
    const headResp = await fetch(segments[midIndex].url, { method: 'HEAD', signal });
    const size = parseInt(headResp.headers.get('content-length'), 10) || 0;
    return size * segments.length;
}
