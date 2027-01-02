import { escapeHtml, extractTagValue } from './utils.js';
import { logStatus, updateProgress } from './ui-helpers.js';
import { currentSettings } from './settings.js';
import { formatAlbumZipName } from './naming.js';
import { createArtworkBackground } from './artwork.js';
import { artworkLoader, getCoverUrl } from './covers.js';
import { state } from './state.js';
import { setContainerHeight } from './page.js';
import { albumArtwork, setAlbumInteractionsEnabled, clearAlbumTrackSelection, closeSelectedTracksModal } from './album.js';

const fetchButton = document.getElementById('fetch-button');
const statusDiv = document.getElementById('status');
const cancelButton = document.getElementById('cancel-button');
const albumDetailsView = document.getElementById('album-details-view');
const downloadPage = document.getElementById('download-page');
const enhancedProgressContainer = document.getElementById('enhanced-progress-container');
const enhancedProgressArt = document.getElementById('enhanced-progress-art');
const enhancedProgressTitle = document.getElementById('enhanced-progress-title');
const enhancedProgressBar = document.getElementById('enhanced-progress-bar');
const parallelDownloadsStatus = document.getElementById('parallel-downloads-status');

export const progressArtwork = createArtworkBackground(artworkLoader, url => {
    enhancedProgressArt.style.backgroundImage = `url(${url})`;
    enhancedProgressArt.classList.toggle('spinning', url === '/icon.png');
});

let progressHideTimerId = null;
let progressSession = 0;
const missingSyncedLyricsNoticeSet = new Set();
const missingSyllableLyricsNoticeSet = new Set();

export function scheduleProgressHide(delayMs) {
    const mySession = progressSession;
    clearTimeout(progressHideTimerId);
    progressHideTimerId = setTimeout(() => {
        if (mySession === progressSession && !state.isDownloadActive) {
            resetUIState(true);
        }
    }, delayMs);
}

export function showProgress(trackData, isAlbum) {
    progressSession += 1;
    clearTimeout(progressHideTimerId);
    progressHideTimerId = null;
    progressArtwork.set(getCoverUrl(trackData));

    let displayTitle = 'Processing...';
    if (isAlbum && currentSettings.albumZipNaming && trackData.tags) {
        displayTitle = formatAlbumZipName(currentSettings.albumZipNaming, trackData);
    } else if (trackData.tags) {
        displayTitle = extractTagValue(trackData.tags['\xa9alb']) || extractTagValue(trackData.tags['\xa9nam']) || 'Processing...';
    } else if (trackData.fileName) {
        displayTitle = trackData.fileName;
    }

    enhancedProgressTitle.textContent = displayTitle;
    enhancedProgressContainer.classList.remove('hidden');
    updateProgress(0);
    setContainerHeight(downloadPage);
}

export function setBusy(busy) {
    state.isDownloadActive = busy;
    fetchButton.disabled = busy;
    setAlbumInteractionsEnabled(!busy);
}

export function reportMissingSyncedLyrics(trackData) {
    const trackKey = String(trackData.trackId || trackData.fileName || '');
    if (!trackKey) return;
    const trackName = extractTagValue(trackData.tags?.['\xa9nam']) || trackData.fileName || 'this track';

    if (trackData.syllableLyricsMissing && !missingSyllableLyricsNoticeSet.has(trackKey)) {
        missingSyllableLyricsNoticeSet.add(trackKey);
        logStatus(`Syllable lyrics for ${trackName} do not exist (Using Synced/Unsynced)`, true);
    }

    if (trackData.syncedLyricsMissing && !missingSyncedLyricsNoticeSet.has(trackKey)) {
        missingSyncedLyricsNoticeSet.add(trackKey);
        const fallbackSuffix = trackData.usedUnsyncedLyricsFallback ? ' (using unsynced fallback)' : '';
        logStatus(`Synced lyrics for ${trackName} do not exist${fallbackSuffix}`, true);
    }
}

export function renderStatusLines(lines) {
    if (!statusDiv || !Array.isArray(lines)) return;
    const safeLines = lines
        .map(line => String(line || '').trim())
        .filter(Boolean)
        .map(line => escapeHtml(line));
    if (safeLines.length === 0) return;
    statusDiv.innerHTML = safeLines.join('<br>');
}

export function resetUIState(keepAlbumUI = false) {
    progressArtwork.clear();
    enhancedProgressContainer.classList.add('hidden');
    enhancedProgressBar.style.width = `0%`;
    enhancedProgressBar.style.backgroundColor = 'var(--accent)';
    logStatus('Ready.');
    fetchButton.disabled = false;
    cancelButton.classList.add('hidden');
    parallelDownloadsStatus.classList.add('hidden');
    parallelDownloadsStatus.innerHTML = '';
    missingSyncedLyricsNoticeSet.clear();
    missingSyllableLyricsNoticeSet.clear();
    if (!keepAlbumUI) {
        albumArtwork.clear();
        closeSelectedTracksModal(false);
        clearAlbumTrackSelection();
        albumDetailsView.classList.remove('visible');
        state.currentAlbumUrl = null;
        state.currentAlbumEditorialNotes = null;
        state.currentCollectionIsAlbum = false;
    }
    setContainerHeight(downloadPage);
}
