import { Toaster } from './toast.js';
import { escapeHtml, plainNotes, extractTagValue, getTrackNumber, getDiscNumber, copyToClipboard } from './utils.js';
import { logStatus, logFailure, updateProgress } from './ui-helpers.js';
import { applyGenrePreference, currentSettings, fixReleaseDateTag } from './settings.js';
import { formatFileName, getFinalTrackFileName, formatAlbumZipName, safeFolderName, atmosFileName } from './naming.js';
import { createAlbumProgress } from './album-progress.js';
import { bindErrorReportButton, reportErrorMessage } from './errors/download-report.js';
import { MP4 } from 'mp4processor';
import { readSourceAudioFacts } from './processing/source-facts.js';
import { decryptAtmos } from './processing/atmos/prepare.js';
import { SERVER_BUSY_ERROR, SERVER_BUSY_CODE } from './errors/server-busy.js';
import { AtmosDownloadError, summarizeAtmosAlbum } from './errors/atmos.js';
import { RegionUnavailableError, normalizeRegionFailure, regionAlbumSummary } from './errors/region.js';
import { stripLrcTimestamps, tagAudio as writeAudioTags } from './processing/tag.js';
import { state } from './state.js';
import { readApiJson, encodeQueryPayload, API_ROUTES } from './api.js';
import { buildLink, readLink } from './links.js';
import { megabytes } from './transfer.js';
import { getSelectedBackendMode } from './url-mode.js';
import { forceCoverSize, buildCoverCandidates, getCoverUrl, fetchCoverBufferDirect, fetchCover, downloadAnimatedArtwork } from './covers.js';
import { audioProcessor, decryptAudio, remuxAudio, fetchEncryptedDataFromHLS, readyFfmpeg, remuxAtmosFile, patchDuration, downloadHls, parseAudioHlsForUrl, fetchBufferWithProgress, downloadBuffer } from './audio.js';
import { selectedAlbumTrackIndexes, isVideoTrack, getSelectedTracks, isSelectedTracksModalOpen, confirmSelectedTracksDownload, loadTrackLyrics } from './album.js';
import { scheduleProgressHide, showProgress, setBusy, reportMissingSyncedLyrics, renderStatusLines } from './progress.js';
import { SINGLE_TRACK_COOLDOWN_SEC, ALBUM_COOLDOWN_SEC, waitForActiveDownloadCooldown, runPostDownloadCooldown } from './cooldown.js';
import { processMusicVideo } from './video.js';

const cancelButton = document.getElementById('cancel-button');
const parallelDownloadsStatus = document.getElementById('parallel-downloads-status');

export const downloadMetadataReports = new WeakMap();

export const beginErrorReport = bindErrorReportButton(document.getElementById('copy-error-report'), {
    copy: copyToClipboard, toast: Toaster,
    build: document.getElementById('website-build')?.textContent.match(/Open Build:\s*([\d.]+)/)?.[1] || 'Unknown'
});

let failedTracks = [];

function lyricsFile(trackData) {
    const type = currentSettings.saveLrcType;
    const { lrcContent, syllableLrcContent, syncedTtmlContent, syllableTtmlContent } = trackData;
    let ttml = null;
    if (type === 'TTML_Syllable') ttml = syllableTtmlContent || syncedTtmlContent;
    if (type === 'TTML_Synced') ttml = syncedTtmlContent;
    if (ttml) return { content: ttml, ext: 'ttml' };

    let content = lrcContent;
    if (type === 'Syllable') content = syllableLrcContent || lrcContent;
    if (type === 'Unsynced') content = stripLrcTimestamps(lrcContent);
    return content ? { content, ext: 'lrc' } : null;
}

function trackStorefront(trackData) {
    return trackData.storefront || readLink(trackData.link || state.currentAlbumUrl)?.storefront;
}

function trackMetaParams(trackData) {
    const title = String(extractTagValue(trackData?.tags?.['\xa9nam']) || '').trim();
    const artist = String(extractTagValue(trackData?.tags?.['\xa9ART']) || '').trim();

    const payload = {};
    if (title) payload.title = title;
    if (artist) payload.artist = artist;
    payload.link = trackData.link || state.currentAlbumUrl || trackLink(trackData);
    return payload;
}

function addTrackDetails(trackData, details) {
    if (!details || typeof details !== 'object') return;
    if (details.tags && Object.keys(details.tags).length > 0) {
        // only the server has the right totals for trkn/disk
        const catalogTrkn = details.tags.trkn;
        const catalogDisk = details.tags.disk;
        trackData.tags = { ...details.tags, ...trackData.tags };
        if (catalogTrkn) trackData.tags.trkn = catalogTrkn;
        if (catalogDisk) trackData.tags.disk = catalogDisk;
    }
    if (typeof details.fileName === 'string' && details.fileName.trim()) {
        trackData.fileName = details.fileName.trim();
    }
    if (Object.prototype.hasOwnProperty.call(details, 'editorialNotes')) {
        trackData.editorialNotes = details.editorialNotes;
    }
}

async function loadTrackDetails(trackData, signal, report = null) {
    if (trackData.detailsLoaded) return;
    const requestFetch = report?.fetch('Metadata', fetch) || fetch;
    const query = new URLSearchParams({ id: String(trackData.trackId) });
    if (/^\d{1,20}$/.test(String(trackData.albumId || ''))) query.set('albumId', String(trackData.albumId));
    try {
        const response = await requestFetch(`${API_ROUTES.metadata}/track?${query}`, { signal });
        if (!response.ok) return;
        addTrackDetails(trackData, await readApiJson(response));
        trackData.detailsLoaded = true;
    } catch (error) {
        if (error.name === 'AbortError') throw error;
    }
}

async function prepareAacTrack(trackId, signal, optionalMeta = null, report = null) {
    const requestFetch = report?.fetch('Preparation', fetch) || fetch;
    const payload = {
        trackId,
        ...(optionalMeta && typeof optionalMeta === 'object' ? optionalMeta : {})
    };
    const response = await requestFetch(API_ROUTES.prepareAac, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal
    });

    if (!response.ok) {
        const failure = await readApiJson(response).catch(error => { if (error.name === 'AbortError') throw error; return null; });
        if (normalizeRegionFailure(failure)) throw new RegionUnavailableError(failure);
        if (failure?.code === SERVER_BUSY_CODE) throw serverBusyError();
        throw new Error('Track Unavailable');
    }
    return await readApiJson(response);
}

const serverBusyError = () => Object.assign(new Error(SERVER_BUSY_ERROR), { busy: true });

function tagsForDownload(trackData, isAlbumDownload) {
    const tags = { ...(trackData?.tags || {}) };

    const shouldOverrideDate = (isAlbumDownload && currentSettings.useAlbumReleaseDateForTracks) ||
        (!isAlbumDownload && currentSettings.useAlbumReleaseDateForSingle);

    if (shouldOverrideDate) {
        const albumReleaseDate = String(trackData?.albumReleaseDate || '').trim();
        if (albumReleaseDate) {
            const originalDateValue = extractTagValue(tags['\xa9day']);
            const originalDateText = String(originalDateValue || '').trim();
            if (originalDateText) {
                const freeformName = fixReleaseDateTag(
                    currentSettings.originalReleaseDateTagName
                );
                tags[`----:com.apple.iTunes:${freeformName}`] = [originalDateText];
            }
            tags['\xa9day'] = [albumReleaseDate];
        }
    }

    applyGenrePreference(tags);

    if (currentSettings.releaseDateTagStyle === 'year') {
        const currentDayValue = extractTagValue(tags['\xa9day']);
        const currentDayText = String(currentDayValue || '').trim();
        if (currentDayText) {
            const yearOnly = currentDayText.split('-')[0];
            if (yearOnly) {
                tags['\xa9day'] = [yearOnly];
            }
        }
    }

    return tags;
}

async function tagAudioFile(cleanBuffer, trackData, signal, isAlbumDownload, cachedCoverArt = null, codec = null) {
    const useWorker = codec === 'atmos';
    try {
        if (currentSettings.doNotTagAudios) {
            return new Blob([cleanBuffer], { type: 'audio/mp4' });
        }
        const audio = useWorker ? null : new MP4(cleanBuffer);

        let coverArray;
        if (cachedCoverArt) {
            coverArray = new Uint8Array(cachedCoverArt);
        } else {
            const cover = await fetchCoverBufferDirect(forceCoverSize(getCoverUrl(trackData), 1200), signal);
            if (cover) coverArray = new Uint8Array(cover);
        }

        const baseTags = tagsForDownload(trackData, isAlbumDownload);
        const tagOptions = {
            baseTags,
            trackData: { lrcContent: trackData.lrcContent, syllableLrcContent: trackData.syllableLrcContent },
            settings: {
                doNotTagAudios: currentSettings.doNotTagAudios,
                embedLyricsAlbum: currentSettings.embedLyricsAlbum,
                embedLyricsSingle: currentSettings.embedLyricsSingle,
                embedLyricsType: currentSettings.embedLyricsType,
                originalReleaseDateTag: `----:com.apple.iTunes:${fixReleaseDateTag(currentSettings.originalReleaseDateTagName)}`
            },
            isAlbumDownload, coverArray
        };
        const result = useWorker
            ? await audioProcessor.run('tag', { buffer: cleanBuffer, ...tagOptions }, { transfer: [cleanBuffer], signal })
            : writeAudioTags(cleanBuffer, tagOptions, audio);
        if (result.taggingFailed) {
            window.toast?.error('Tagging failed. File will be archived without metadata.');
            logStatus('⚠️ Warning: Tagging failed');
        }
        return result.blob;
    } catch (error) {
        // cancelled, or the worker has the buffer: saving now gives an empty file
        if (error.name === 'AbortError' || (useWorker && cleanBuffer.byteLength === 0)) throw error;
        console.error('Audio tagging failed');
        window.toast?.error('Tagging failed. File will be archived without metadata.');
        logStatus('⚠️ Warning: Tagging failed');
        return new Blob([cleanBuffer], { type: 'audio/mp4' });
    }
}

function _extractAlbumIdFromUrl(url) {
    if (!url) return null;
    const match = String(url).match(/\/album\/(?:[^/]+\/)?(\d+)/);
    return match ? match[1] : null;
}

function _resolveWidevineAlbumId(trackData, fallbackUrl = '') {
    const fromUrl = _extractAlbumIdFromUrl(trackData?.link || fallbackUrl || state.currentAlbumUrl);
    if (fromUrl) return String(fromUrl);

    const tagAlbumId = extractTagValue(trackData?.tags?.plID);
    if (tagAlbumId != null && String(tagAlbumId).trim()) {
        return String(tagAlbumId).trim();
    }

    return null;
}

function _buildAtmosKeyTrackPayload(trackData, codec) {
    const payload = {
        id: String(trackData.trackId || ''),
        codec: codec
    };
    const albumId = _resolveWidevineAlbumId(trackData, state.currentAlbumUrl);
    const songName = extractTagValue(trackData.tags?.['\xa9nam']);
    const artistName = extractTagValue(trackData.tags?.['\xa9ART']);

    if (albumId) payload.album_id = albumId;
    if (songName) payload.song_name = songName;
    if (artistName) payload.artist_name = artistName;
    return payload;
}

async function fetchAtmosKeys(trackData, codec, signal, report = null) {
    const requestFetch = report?.fetch('Preparation', fetch) || fetch;
    const payload = _buildAtmosKeyTrackPayload(trackData, codec);
    const response = await requestFetch(`${API_ROUTES.prepareAtmos}?q=${encodeQueryPayload(payload)}`, { signal });
    let data;
    try { data = await readApiJson(response); } catch (error) {
        if (error.name === 'AbortError') throw error;
        throw new AtmosDownloadError(null, response.status);
    }
    if (!response.ok) throw new AtmosDownloadError(data, response.status);
    if (!data?.stream_url || !data?.key1) throw new AtmosDownloadError(null);
    return data;
}

async function processWidevineTrack(trackData, codec, baseProgress = 0, progressShare = 100, signal, isAlbumDownload = false, cachedCoverArt = null, report = null) {
    try {
        updateProgress(baseProgress, `Preparing ${trackData.fileName}...`);
        const [widevineDetails] = await Promise.all([
            fetchAtmosKeys(trackData, codec, signal, report),
            loadTrackDetails(trackData, signal, report)
        ]);
        const { stream_url, key1, key0 } = widevineDetails;

        let encryptedBuffer;
        const onDownloadProgress = (progress, details) => {
            const progressPoint = baseProgress + (progressShare * 0.45 * (progress / 100));
            updateProgress(progressPoint, `Archiving ${trackData.fileName}: ${details.downloaded} MB / ${details.total} MB`);
        };

        const hlsMetadata = {};
        if (stream_url.includes('.m3u8')) {
            encryptedBuffer = await downloadHls(stream_url, onDownloadProgress, signal, hlsMetadata, report);
        } else {
            encryptedBuffer = await downloadBuffer(stream_url, signal, baseProgress, progressShare * 0.45, report);
        }

        const progressPoint1 = baseProgress + (progressShare * 0.45);
        updateProgress(progressPoint1, `Processing ${trackData.fileName}...`);

        let cleanBuffer;
        if (codec === 'atmos') {
            const result = await audioProcessor.run('atmos', {
                buffer: encryptedBuffer, hlsMetadata, key0, key1
            }, {
                transfer: [encryptedBuffer], signal,
                onProgress: () => {
                    updateProgress(baseProgress + progressShare * 0.58, `Remuxing ${trackData.fileName}...`);
                }
            });
            encryptedBuffer = null;
            cleanBuffer = result.buffer;
            if (result.remuxFailed) {
                try {
                    cleanBuffer = await remuxAtmosFile(cleanBuffer, result.atmosPreservation);
                } catch (error) {
                    if (error.name === 'AbortError') throw error;
                    patchDuration(cleanBuffer, trackData.durationInMillis);
                }
            }
        } else {
            // posting a view copies the whole file behind it, so cut the part out first
            const decryptPart = (part, key) => decryptAudio(ArrayBuffer.isView(part) ? part.slice().buffer : part, key);
            let decryptedBuffer = await decryptAtmos(encryptedBuffer, hlsMetadata, key0, key1, decryptPart);
            // remuxAudio() loses Apple's esds fields and private boxes, so read them first
            const sourceFacts = readSourceAudioFacts(encryptedBuffer, decryptedBuffer);
            encryptedBuffer = null;

            const progressPoint2 = baseProgress + (progressShare * 0.55);
            updateProgress(progressPoint2, `Saving ${trackData.fileName}...`);

            cleanBuffer = await remuxAudio(decryptedBuffer, sourceFacts);
            decryptedBuffer = null;
        }

        const progressPoint3 = baseProgress + (progressShare * 0.70);
        updateProgress(progressPoint3, `Tagging ${trackData.fileName}...`);
        const taggedBlob = await tagAudioFile(cleanBuffer, trackData, signal, isAlbumDownload, cachedCoverArt, codec);
        signal?.throwIfAborted();

        const progressPoint4 = baseProgress + progressShare;
        updateProgress(progressPoint4, `Completed ${trackData.fileName}`);
        return taggedBlob;
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        if (e instanceof AtmosDownloadError) throw e;
        console.error('Preparing error:');
        throw new AtmosDownloadError(null);
    }
}

async function processTrack(trackData, { buffer: encryptedBuffer, key } = {}, baseProgress = 0, progressShare = 100, signal, isAlbumDownload = false, cachedCoverArt = null, onProgress = updateProgress, report = null) {
    if (!encryptedBuffer) {
        onProgress(baseProgress, `Preparing ${trackData.fileName}...`);
        const prepared = await prepareAacTrack(trackData.trackId, signal, trackMetaParams(trackData), report);
        key = prepared.key;
        addTrackDetails(trackData, prepared);
        const onDownloadProgress = (percent, sizeInfo) => {
            const overallPercent = baseProgress + (percent * (progressShare * 0.40 / 100));
            let message = `Archiving ${trackData.fileName}...`;
            if (sizeInfo && sizeInfo.downloaded && sizeInfo.total) {
                message += ` (${sizeInfo.downloaded}/${sizeInfo.total} MB)`;
            }
            onProgress(overallPercent, message);
        };
        encryptedBuffer = await fetchEncryptedDataFromHLS(prepared.hlsPlaylistUrl, onDownloadProgress, signal, report);
    }

    const progressPoint1 = baseProgress + (progressShare * 0.45);
    onProgress(progressPoint1, `Processing ${trackData.fileName}...`);
    const decryptedBuffer = await decryptAudio(encryptedBuffer, key);
    // remuxAudio() loses these, so read them first
    const sourceFacts = readSourceAudioFacts(encryptedBuffer, decryptedBuffer);
    const progressPoint2 = baseProgress + (progressShare * 0.55);
    onProgress(progressPoint2, `Saving ${trackData.fileName}...`);
    const cleanBuffer = await remuxAudio(decryptedBuffer, sourceFacts);
    const progressPoint3 = baseProgress + (progressShare * 0.70);
    onProgress(progressPoint3, `Tagging ${trackData.fileName}...`);
    const taggedBlob = await tagAudioFile(cleanBuffer, trackData, signal, isAlbumDownload, cachedCoverArt);
    const progressPoint4 = baseProgress + progressShare;
    onProgress(progressPoint4, `Completed ${trackData.fileName}`);
    return taggedBlob;
}

async function prepareAlbum(tracks, signal, onProgress = updateProgress, reports = null) {
    const available = [];
    const failed = [];
    let totalSize = 0;
    const mode = getSelectedBackendMode();
    const isWidevineMode = mode === 'atmos' || mode === 'binaural' || mode === 'downmix';

    onProgress(0, `Preparing ${tracks.length} tracks for archiving...`);

    for (let index = 0; index < tracks.length; index++) {
        signal.throwIfAborted();
        const trackData = tracks[index];
        const trackName = extractTagValue(trackData.tags['\xa9nam']) || 'Unknown Track';
        onProgress((index / tracks.length) * 100, `Preparing (${index + 1}/${tracks.length}): ${trackName}`);
        await loadTrackLyrics(trackData, signal, reports?.get(trackData));

        if (isWidevineMode) {
            available.push({ trackData, key: null, downloadUrl: null, estimatedSize: 0 });
            continue;
        }

        try {
            const prepared = await prepareAacTrack(trackData.trackId, signal,
                trackMetaParams(trackData), reports?.get(trackData));
            addTrackDetails(trackData, prepared);
            const { downloadUrl, estimatedSizeBytes } = await parseAudioHlsForUrl(prepared.hlsPlaylistUrl, signal, reports?.get(trackData));
            if (!downloadUrl || !prepared.key) throw new Error('Missing key or download URL.');
            available.push({ trackData, key: prepared.key, downloadUrl, estimatedSize: estimatedSizeBytes });
            totalSize += estimatedSizeBytes;
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            const message = error.message || String(error);
            const reason = error instanceof RegionUnavailableError ? message
                : message === SERVER_BUSY_ERROR ? SERVER_BUSY_ERROR
                : message.includes('unavailable') || message.includes('restricted') ? 'Song Not Available/Restricted' : 'Preparation Failed';
            const failure = { track: trackData, reason, ...(error instanceof RegionUnavailableError ? { code: error.code } : {}) };
            failed.push(failure);
            reports?.get(trackData)?.fail(reason);
            logFailure(`Skipped '${trackName}': ${reason}`, { toast: failure.code !== 'REGION_UNAVAILABLE' });
        }
    }

    const totalSizeMB = megabytes(totalSize);
    const readyText = isWidevineMode ? `Ready to archive. ${available.length} tracks.` : `Ready to archive. Album size: ~${totalSizeMB} MB`;
    logStatus(readyText);
    onProgress(100, readyText);

    return { available, failed, totalSize };
}

function trackLink(track) {
    return buildLink(isVideoTrack(track) ? 'video' : 'song', track.trackId, trackStorefront(track));
}

export function downloadReportAudioMode(mode) {
    return ['atmos', 'binaural', 'downmix'].includes(mode) ? mode : 'aac';
}

function canStart(signal) {
    return signal === state.downloadAbortController.signal && !signal.aborted && !state.isDownloadActive;
}

async function startDownload() {
    if (state.isDownloadActive) {
        logStatus("An archiving process is already in progress. Please wait or cancel.", true);
        return null;
    }
    state.downloadAbortController = new AbortController();
    const { signal } = state.downloadAbortController;
    await waitForActiveDownloadCooldown();
    return canStart(signal) ? signal : null;
}

export async function handleSingleTrackDownload(trackIndex, iconElement) {
    const signal = await startDownload();
    if (!signal) return;

    const trackData = state.fetchedTracks[trackIndex];
    const isVideo = isVideoTrack(trackData);
    const report = beginErrorReport(trackLink(trackData), downloadMetadataReports.get(trackData), signal,
        isVideo ? 'mv' : downloadReportAudioMode(getSelectedBackendMode()));
    if (!isVideo) {
        try { await loadTrackLyrics(trackData, signal, report); }
        catch { return; }
        if (!canStart(signal)) return;
    }
    reportMissingSyncedLyrics(trackData);

    setBusy(true);
    showProgress(trackData, false);
    const originalIconContent = iconElement.innerHTML;
    iconElement.innerHTML = '...';
    cancelButton.classList.remove('hidden');
    let hideDelay = 3000;
    try {
        if (isVideo) {
            await processMusicVideo(trackLink(trackData), signal, report);
            return;
        }
        const mode = getSelectedBackendMode();
        const isWidevineCodec = mode === 'atmos' || mode === 'binaural' || mode === 'downmix';
        let taggedBlob;

        if (isWidevineCodec) {
            taggedBlob = await processWidevineTrack(trackData, mode, 0, 100, signal, false, null, report);
        } else {
            taggedBlob = await processTrack(trackData, {}, 0, 100, signal, false, null, updateProgress, report);
        }

        let finalFileName = formatFileName(currentSettings.singleTrackNaming, trackData);
        let finalNameWithExt = `${finalFileName}.m4a`;

        if (isWidevineCodec) {
            finalNameWithExt = atmosFileName(finalNameWithExt);
        }

        triggerDownload(taggedBlob, finalNameWithExt);
        report.saved();
        let successMessage = `Successfully archived ${finalNameWithExt}`;
        const lyrics = currentSettings.saveLrcSingle && lyricsFile(trackData);
        if (lyrics) {
            const lyricsFileName = `${finalFileName}.${lyrics.ext}`;
            const lyricsBlob = new Blob([lyrics.content], { type: 'text/plain;charset=utf-8' });
            triggerDownload(lyricsBlob, lyricsFileName);
            successMessage += ` and ${lyricsFileName}`;
        }

        if (currentSettings.saveCoverArtSingle) {
            const coverCandidates = buildCoverCandidates(getCoverUrl(trackData));
            try {
                updateProgress(100, `Archiving cover art for single track...`);
                const coverBuffer = await fetchCover(coverCandidates, signal);
                if (coverBuffer) {
                    triggerDownload(new Blob([coverBuffer]), 'cover.jpg');
                    successMessage += ` and cover.jpg`;
                }
            } catch (e) {
                logStatus(`Warning: Failed to fetch single track cover art`, true);
            }
        }

        if (currentSettings.saveDescriptionSingle) {
            const notes = trackData.editorialNotes?.standard || trackData.editorialNotes?.short || state.currentAlbumEditorialNotes?.standard || state.currentAlbumEditorialNotes?.short;
            if (notes) {
                triggerDownload(new Blob([plainNotes(notes)], { type: 'text/plain;charset=utf-8' }), 'description.txt');
                successMessage += ` and description.txt`;
            }
        }

        if (currentSettings.saveAnimatedArtworkSingle) {
            if (trackData.editorialVideo?.squareUrl) {
                try {
                    updateProgress(100, 'Archiving square animated artwork...');
                    const squareMp4 = await downloadAnimatedArtwork(trackData.editorialVideo.squareUrl, 'square', signal);
                    if (squareMp4) {
                        triggerDownload(new Blob([squareMp4]), 'square_animated_artwork.mp4');
                        successMessage += ` and square_animated_artwork.mp4`;
                    }
                } catch (e) {
                    logStatus(`Warning: Failed to fetch square animated artwork`, true);
                }
            }
            if (trackData.editorialVideo?.tallUrl) {
                try {
                    updateProgress(100, 'Archiving tall animated artwork...');
                    const tallMp4 = await downloadAnimatedArtwork(trackData.editorialVideo.tallUrl, 'tall', signal);
                    if (tallMp4) {
                        triggerDownload(new Blob([tallMp4]), 'tall_animated_artwork.mp4');
                        successMessage += ` and tall_animated_artwork.mp4`;
                    }
                } catch (e) {
                    logStatus(`Warning: Failed to fetch tall animated artwork`, true);
                }
            }
        }

        logStatus(successMessage + '!');
        hideDelay = 0;
        await runPostDownloadCooldown(SINGLE_TRACK_COOLDOWN_SEC, 'single');
    } catch (error) {
        if (isVideo && error.name !== 'AbortError') {
            logStatus(error.message, true);
            window.toast?.error(error.message);
        } else if (error.name !== 'AbortError') {
            console.error('Audio archiving failed');
            const message = reportErrorMessage(error.message, 'Unable to archive this audio. Please try again.');
            report.fail(message);
            logStatus(message, true);
        }
    } finally {
        iconElement.innerHTML = originalIconContent;
        if (signal === state.downloadAbortController.signal) {
            setBusy(false);
            scheduleProgressHide(hideDelay);
        }
    }
}

export async function handleAlbumDownload() {
    const signal = await startDownload();
    if (!signal) return;

    if (isSelectedTracksModalOpen()) {
        return;
    }

    const requestedTracks = getSelectedTracks();
    if (selectedAlbumTrackIndexes.size > 0) {
        const confirmed = await confirmSelectedTracksDownload(requestedTracks);
        if (!confirmed) {
            return;
        }
    }

    if (!canStart(signal)) return;

    setBusy(true);
    failedTracks = [];

    const audioTracks = requestedTracks.filter(t => !isVideoTrack(t));
    if (audioTracks.length === 0) {
        logStatus("No audio tracks in this album to archive.", true);
        setBusy(false);
        return;
    }

    const report = beginErrorReport(state.currentAlbumUrl, null, signal, downloadReportAudioMode(getSelectedBackendMode()));
    const reports = new Map(audioTracks.map(track => [track, report.track(trackLink(track)).inherit(downloadMetadataReports.get(track))]));
    showProgress(audioTracks[0], true);
    cancelButton.classList.remove('hidden');
    const albumWidevineMode = getSelectedBackendMode();
    const isWidevineAlbumDownload = albumWidevineMode === 'atmos' || albumWidevineMode === 'binaural' || albumWidevineMode === 'downmix';
    const albumProgress = isWidevineAlbumDownload ? null : createAlbumProgress(updateProgress,
        () => !signal.aborted && signal === state.downloadAbortController.signal);
    const reportAlbumProgress = albumProgress?.report || updateProgress;
    // JSZip holds the whole album in RAM, bad on phones.
    // tried a disk based zip writer (Oct 2026), had to remove it. zips wouldn't
    // extract on Mac/iPhone, fine on Windows. never found out why
    const zip = new JSZip();
    let hideDelay = 5000;

    try {
        const { available: availablePackages, failed: initiallyFailed, totalSize: totalAlbumSizeBytes } = await prepareAlbum(audioTracks, signal, albumProgress?.range(0, 15), reports);
        if (!state.currentAlbumEditorialNotes) {
            const notes = availablePackages.find(pkg => pkg.trackData.editorialNotes)?.trackData.editorialNotes;
            if (notes) {
                state.currentAlbumEditorialNotes = notes;
            }
        }

        failedTracks = initiallyFailed.map(f => ({
            number: getTrackNumber(f.track.tags) || 'N/A',
            name: extractTagValue(f.track.tags['\xa9nam']) || 'Unknown Track',
            reason: f.reason,
            code: f.code, region: f.region
        }));

        if (availablePackages.length === 0) {
            const regional = failedTracks.some(track => track.code === 'REGION_UNAVAILABLE');
            logStatus(regional ? regionAlbumSummary(0, failedTracks) : 'All tracks were unavailable or failed to prepare. See log for details.', true);
            return;
        }

        let albumZipName = formatAlbumZipName(currentSettings.albumZipNaming, availablePackages[0].trackData);
        let highResCoverArtForZip = null;
        const tagCoverCache = new Map();

        const getTagCoverBuffer = trackData =>
            fetchCoverBufferDirect(forceCoverSize(getCoverUrl(trackData), 1200), signal, tagCoverCache);

        if (currentSettings.saveCoverArt) {
            try {
                reportAlbumProgress(isWidevineAlbumDownload ? 0 : 15, 'Fetching cover art...');
                highResCoverArtForZip = await fetchCover(buildCoverCandidates(getCoverUrl(availablePackages[0].trackData)), signal, tagCoverCache);
                zip.file('cover.jpg', new Blob([highResCoverArtForZip]));
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                logFailure("Warning: Could not fetch album art.");
            }
        }

        let defaultTagCoverArt = null;
        try {
            defaultTagCoverArt = await getTagCoverBuffer(availablePackages[0].trackData);
        } catch { }
        if (!defaultTagCoverArt && highResCoverArtForZip) {
            defaultTagCoverArt = highResCoverArtForZip;
        }

        if (currentSettings.saveDescription && state.currentAlbumEditorialNotes && state.currentAlbumEditorialNotes.standard) {
            const notes = state.currentAlbumEditorialNotes.standard;
            zip.file('description.txt', plainNotes(notes));
        }

        const totalAlbumSizeMB = megabytes(totalAlbumSizeBytes);
        availablePackages.forEach(pkg => {
            pkg.downloadedBytes = 0;
            pkg.progressPercent = 0;
        });

        const updateAlbumDownloadProgress = (baseProgress, progressShare, downloadPercent) => {
            if (signal.aborted || signal !== state.downloadAbortController.signal) return;
            const totalDownloadedBytes = availablePackages.reduce((sum, pkg) => sum + (pkg.downloadedBytes || 0), 0);
            const fraction = Number.isFinite(downloadPercent) ? Math.min(100, Math.max(0, downloadPercent)) / 100 : 0;
            const downloadedMB = megabytes(totalDownloadedBytes);

            const inFlightDownloads = availablePackages
                .filter(p => p.progressPercent > 0 && p.progressPercent < 100)
                .map(p => `&nbsp;&nbsp;• ${escapeHtml(extractTagValue(p.trackData.tags['\xa9nam']))} (${p.progressPercent.toFixed(0)}%)`)
                .join('<br>');

            logStatus(`Archiving... ${downloadedMB}/${totalAlbumSizeMB} MB`);

            if (inFlightDownloads) {
                parallelDownloadsStatus.innerHTML = inFlightDownloads;
                parallelDownloadsStatus.classList.remove('hidden');
            } else {
                parallelDownloadsStatus.classList.add('hidden');
            }
            reportAlbumProgress(baseProgress + progressShare * 0.40 * fraction);
        };

        let downloadResults;

        if (isWidevineAlbumDownload) {
            downloadResults = availablePackages.map(pkg => ({ ...pkg, buffer: null }));
        } else {
            // before the songs, so a failed load doesn't waste the whole album's data
            await readyFfmpeg(signal);
            reportAlbumProgress(15, `Starting parallel archiving of ${availablePackages.length} tracks...`);
            const downloadPromises = availablePackages.map(pkg =>
                fetchBufferWithProgress(pkg.downloadUrl, pkg.estimatedSize, signal, (downloaded, total, percent) => {
                    pkg.downloadedBytes = downloaded;
                    pkg.progressPercent = percent;
                    const downloadedBytes = availablePackages.reduce((sum, item) => sum + (item.downloadedBytes || 0), 0);
                    updateAlbumDownloadProgress(15, 80, totalAlbumSizeBytes > 0 ? downloadedBytes / totalAlbumSizeBytes * 100 : 0);
                }, reports.get(pkg.trackData))
                    .then(buffer => ({ ...pkg, buffer }))
                    .catch(error => ({ ...pkg, error }))
            );
            downloadResults = await Promise.all(downloadPromises);
            parallelDownloadsStatus.classList.add('hidden');
            reportAlbumProgress(47, 'All tracks archived. Processing...');
        }

        let processingFailures = 0;
        const totalTracks = availablePackages.length;
        const syncedMissingAlbumTracks = [];
        const syncedMissingTrackKeys = new Set();
        const availableTrackDataForNaming = availablePackages.map(p => p.trackData);
        const shouldUseAlbumNaming = state.currentCollectionIsAlbum || availableTrackDataForNaming.length > 1;
        const isMultiDiscCollection = new Set(
            availableTrackDataForNaming.map(t => getDiscNumber(t.tags)).filter(Boolean)
        ).size > 1;
        const shouldCreateMultiDiscFolders = isMultiDiscCollection && currentSettings.createMultiDiscFolders !== false;
        const discFolderLabel = safeFolderName(currentSettings.multiDiscFolderLabel || 'Disc', 'Disc');
        const discFolder = trackData => {
            if (!shouldCreateMultiDiscFolders) return '';
            const discNumber = getDiscNumber(trackData.tags) || '1';
            return `${safeFolderName(`${discFolderLabel} ${discNumber}`, `Disc ${discNumber}`)}/`;
        };

        for (let i = 0; i < totalTracks; i++) {
            if (signal.aborted) throw new DOMException('Archiving aborted by user', 'AbortError');

            const result = downloadResults[i];
            const trackData = result.trackData;
            const syncedTrackKey = String(trackData.trackId || trackData.fileName || i);
            if (trackData.syncedLyricsMissing && !syncedMissingTrackKeys.has(syncedTrackKey)) {
                syncedMissingTrackKeys.add(syncedTrackKey);
                syncedMissingAlbumTracks.push(
                    extractTagValue(trackData.tags?.['\xa9nam']) || trackData.fileName || `Track ${i + 1}`
                );
            }
            trackData.fileName = getFinalTrackFileName(trackData, availableTrackDataForNaming, shouldUseAlbumNaming);

            const baseProgress = isWidevineAlbumDownload ? (i / totalTracks) * 95 : 47 + (i / totalTracks) * 48;
            const progressShare = isWidevineAlbumDownload ? 95 / totalTracks : 48 / totalTracks;
            reportAlbumProgress(baseProgress, `Processing track ${i + 1}/${totalTracks}: ${trackData.fileName}`);

            if (result.error) {
                processingFailures++;
                console.error('Audio archiving failed');
                const reason = 'Archiving Failed';
                reports.get(trackData).fail(reason);
                logFailure(`Failed: ${trackData.fileName} - ${reason}`);
                failedTracks.push({
                    number: getTrackNumber(trackData.tags),
                    name: extractTagValue(trackData.tags['\xa9nam']),
                    reason: reason
                });
                continue;
            }

            try {
                const tagCoverBuffer = await getTagCoverBuffer(trackData) || defaultTagCoverArt;
                let taggedBlob;
                let trackFileExt = '.m4a';

                if (isWidevineAlbumDownload) {
                    taggedBlob = await processWidevineTrack(trackData, albumWidevineMode, baseProgress, progressShare, signal, true, tagCoverBuffer, reports.get(trackData));
                    // fileName may be the server's now, which ignores the naming settings
                    trackData.fileName = getFinalTrackFileName(trackData, availableTrackDataForNaming, shouldUseAlbumNaming);
                    const atmosName = atmosFileName(`${trackData.fileName}.m4a`);
                    trackFileExt = atmosName.substring(atmosName.lastIndexOf('.'));
                } else {
                    taggedBlob = await processTrack(trackData, result, baseProgress, progressShare, signal, true, tagCoverBuffer, reportAlbumProgress, reports.get(trackData));
                }

                const filePath = `${discFolder(trackData)}${trackData.fileName}`;
                zip.file(`${filePath}${trackFileExt}`, taggedBlob);
                taggedBlob = null;

                const lyrics = currentSettings.saveLrcAlbum && lyricsFile(trackData);
                if (lyrics) zip.file(`${filePath}.${lyrics.ext}`, lyrics.content);
            } catch (trackError) {
                if (trackError.name === 'AbortError') throw trackError;
                processingFailures++;
                const reason = (trackError instanceof AtmosDownloadError || trackError instanceof RegionUnavailableError)
                    ? reportErrorMessage(trackError.message) : 'Unable to process this audio. Please try again.';
                reports.get(trackData).fail(reason);
                failedTracks.push({
                    number: getTrackNumber(trackData.tags),
                    name: extractTagValue(trackData.tags['\xa9nam']),
                    reason: reason,
                    code: (trackError instanceof AtmosDownloadError || trackError instanceof RegionUnavailableError) ? trackError.code : undefined,
                    region: trackError.region
                });
                logFailure(`Failed: ${trackData.fileName} - ${reason}`, { toast: !isWidevineAlbumDownload && trackError.code !== 'REGION_UNAVAILABLE' });
            } finally {
                if (albumProgress) reportAlbumProgress(baseProgress + progressShare);
            }
        }

        tagCoverCache.clear();

        if (failedTracks && failedTracks.length > 0) {
            let failedContent = 'Failed Songs Report\n';
            failedContent += '===================\n\n';

            failedTracks.forEach(track => {
                failedContent += `Track: ${track.name || 'Unknown'}\n`;
                failedContent += `Number: ${track.number || 'N/A'}\n`;
                failedContent += `Reason: ${track.reason || 'Unknown error'}\n`;
                failedContent += `---\n`;
            });

            const failedBlob = new Blob([failedContent], { type: 'text/plain' });
            zip.file('failed_songs.txt', failedBlob);
        }

        const firstTrack = availablePackages[0]?.trackData;
        if (currentSettings.saveAnimatedArtwork &&
            firstTrack?.editorialVideo?.squareUrl) {

            try {
                reportAlbumProgress(95, 'Archiving square animated artwork...');
                const squareMp4 = await downloadAnimatedArtwork(
                    firstTrack.editorialVideo.squareUrl,
                    'square',
                    signal,
                    albumProgress?.range(95, 96.5)
                );
                zip.file('square_animated_artwork.mp4', squareMp4);

                if (firstTrack.editorialVideo.tallUrl) {
                    reportAlbumProgress(isWidevineAlbumDownload ? 97 : 96.5, 'Archiving tall animated artwork...');
                    const tallMp4 = await downloadAnimatedArtwork(
                        firstTrack.editorialVideo.tallUrl,
                        'tall',
                        signal,
                        albumProgress?.range(96.5, 98)
                    );
                    zip.file('tall_animated_artwork.mp4', tallMp4);
                }

                logStatus('✓ Animated artwork included');
                window.toast?.success('Animated artwork archived!');

            } catch (artworkError) {
                if (artworkError.name === 'AbortError') throw artworkError;
                logFailure('⚠️ Warning: Could not archive animated artwork');
                window.toast?.error('Animated artwork unavailable');
            }
        }

        // first track has album artist, release date etc. now, so redo the zip name
        if (isWidevineAlbumDownload && availablePackages[0]?.trackData) {
            albumZipName = formatAlbumZipName(currentSettings.albumZipNaming, availablePackages[0].trackData);
        }

        const zipBlob = await zip.generateAsync({ type: "blob" }, (metadata) => {
            const zipProgress = 98 + (metadata.percent * 0.02);
            reportAlbumProgress(zipProgress, `Creating .zip file... ${metadata.percent.toFixed(0)}%`);
        });
        triggerDownload(zipBlob, `${albumZipName}.zip`);
        report.saved();
        const unavailableTrackNames = Array.from(new Set(
            failedTracks
                .filter(track => /not available|unavailable|restricted/i.test(String(track.reason || '')))
                .map(track => track.name || 'Unknown Track')
        ));
        const statusLines = [
            `Archiving complete! ${totalTracks - processingFailures} tracks succeeded, ${failedTracks.length} failed.`
        ];
        if (syncedMissingAlbumTracks.length > 0) {
            statusLines.push(`Synced lyrics unavailable (${syncedMissingAlbumTracks.length}): ${syncedMissingAlbumTracks.join(', ')}`);
        }
        if (unavailableTrackNames.length > 0) {
            statusLines.push(`Unavailable tracks (${unavailableTrackNames.length}): ${unavailableTrackNames.join(', ')}`);
        }
        if (isWidevineAlbumDownload && failedTracks.length > 0) {
            const summary = summarizeAtmosAlbum(totalTracks - processingFailures, failedTracks);
            statusLines.push(summary);
            window.toast?.error(summary);
        }
        if (!isWidevineAlbumDownload && failedTracks.some(track => track.code === 'REGION_UNAVAILABLE')) {
            const summary = regionAlbumSummary(totalTracks - processingFailures, failedTracks);
            statusLines.push(summary);
            window.toast?.error(summary);
        }
        renderStatusLines(statusLines);

        hideDelay = 0;
        await runPostDownloadCooldown(ALBUM_COOLDOWN_SEC, 'album');

    } catch (error) {
        if (error.name !== 'AbortError') {
            console.error('Album archiving failed');
            const message = reportErrorMessage(error.message, 'Unable to create this album download. Please try again.');
            report.fail(message);
            logStatus(message, true);
        }
    } finally {
        if (isWidevineAlbumDownload || signal === state.downloadAbortController.signal) {
            setBusy(false);
            scheduleProgressHide(hideDelay);
        }
    }
}

// revoked right after the click. MVs wait 60 s. tried that here too.
// it didn't fix the Mac zip problem
function triggerDownload(blob, fileName) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);
}
