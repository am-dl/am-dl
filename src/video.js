import { MusicVideoProcessor } from './processing/mv/client.js';
import { musicVideoProgressLabel } from './processing/mv/progress.js';
import { buildMvMetadataTags } from './processing/mv/mvmetadata.js';
import { fetchMvLookup, withMvLookupTags } from './processing/mv/lookup.js';
import { MV_NOT_STREAMABLE_CODE, MV_NOT_STREAMABLE_ERROR } from './errors/mv-streamable.js';
import { SERVER_BUSY_ERROR } from './errors/server-busy.js';
import { reportErrorMessage } from './errors/download-report.js';
import { logStatus, updateProgress } from './ui-helpers.js';
import { applyGenrePreference, currentSettings } from './settings.js';
import { parseJson, encodeQueryPayload, API_ROUTES } from './api.js';
import { fetchCoverBufferDirect, forceCoverSize } from './covers.js';
import { showProgress } from './progress.js';

const cancelButton = document.getElementById('cancel-button');

const musicVideoProcessor = new MusicVideoProcessor((...args) => fetch(...args));

export async function processMusicVideo(url, signal, report) {
    try {
        cancelButton.classList.remove('hidden');

        showProgress({
            coverUrl: '',
            fileName: `Requesting Music Video...`,
            tags: { '\xa9nam': [`Music Video`], '\xa9ART': ['Processing...'] }
        }, false);

        logStatus('Preparing...');
        const pPayload = {
            url: url,
            quality: currentSettings.mvQuality,
            tag: !currentSettings.doNotTagAudios
        };
        const res = await report.fetch('Preparation', fetch)(`${API_ROUTES.prepareMv}?q=${encodeQueryPayload(pPayload)}`, {
            signal
        });

        if (!res.ok) {
            if (res.status === 404) {
                const failure = await res.json().catch(error => { if (error.name === 'AbortError') throw error; return null; });
                if (failure?.code === MV_NOT_STREAMABLE_CODE) throw new Error(MV_NOT_STREAMABLE_ERROR);
            }
            throw new Error(res.status === 404 ? 'Video unavailable in this region.' : res.status === 429 ? SERVER_BUSY_ERROR : 'Unable to prepare this video. Please try again.');
        }

        const rawText = await res.text();
        const data = parseJson(rawText);
        if (data?.kind !== 'mv-browser' || data.version !== 1) throw new Error('Unable to prepare this video. Please try again.');
        const metadata = data.metadata || {};
        const title = `${metadata.artist || 'Unknown'} - ${metadata.title || 'Music Video'}`;
        showProgress({ fileName: title, coverUrl: metadata.artworkUrl || '',
            tags: { '\xa9nam': [metadata.title || 'Music Video'], '\xa9ART': [metadata.artist || 'Unknown'] } }, false);
        const coverUrl = metadata.artworkUrl ? forceCoverSize(metadata.artworkUrl, 1200) : '';
        // never throws. has to run here, not on the server (see mv/lookup.js)
        const lookup = currentSettings.doNotTagAudios ? null : fetchMvLookup(data.mvId, data.storefront, signal);
        let cover = null;
        if (!currentSettings.doNotTagAudios && coverUrl) {
            try { cover = await fetchCoverBufferDirect(coverUrl, signal); }
            catch (error) { if (error.name === 'AbortError') throw error; }
        }
        const fileTags = withMvLookupTags(data.tags, await lookup, data.mvId);
        signal?.throwIfAborted();
        const result = await musicVideoProcessor.run({ preparation: data,
            embedSubtitles: currentSettings.embedMvSubtitles !== false,
            sidecarSubtitles: currentSettings.saveMvSubtitleFile === true,
            tag: !currentSettings.doNotTagAudios, tags: applyGenrePreference(buildMvMetadataTags(metadata, { tags: fileTags })),
            cover: cover ? new Uint8Array(cover) : null
        }, { signal, onRequestStatus: (label, status) => report.record(label, status), onProgress: progress => {
            updateProgress(Math.max(0, Math.min(100, progress.percent)), musicVideoProgressLabel(progress));
        } });
        const safeTitle = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
        const name = `${safeTitle}${result.width && result.height ? ` [${result.width}x${result.height}]` : ''}${metadata.year ? ` (${metadata.year})` : ''}${result.captionCount ? ' [CC]' : ''}`;
        const download = (blob, filename) => {
            const url = URL.createObjectURL(blob), anchor = document.createElement('a');
            anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        };
        download(result.file, name + '.mp4');
        report.saved();
        if (result.srt) download(new Blob([result.srt], { type: 'application/x-subrip' }), name + '.srt');
        if (result.captionsFailed) window.toast?.error('Captions could not be extracted. The video was saved.');
        if (data.metadataIncomplete && !currentSettings.doNotTagAudios) window.toast?.error('Some additional metadata was unavailable. The video was saved.');
        logStatus('Complete');

    } catch (e) {
        if (e.name !== 'AbortError') {
            console.warn('Video processing failed');
            const message = reportErrorMessage(e.message, 'Unable to process this video. Please try again.');
            report.fail(message);
            logStatus(message, true);
            throw new Error(message);
        } else {
            logStatus('MV Fetch cancelled.');
            throw e;
        }
    }
}
