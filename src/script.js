import { Toaster } from './toast.js';
import { copyToClipboard } from './utils.js';
import { isMusicHost, readLink } from './links.js';
import { logStatus } from './ui-helpers.js';
import { currentSettings, updateDiscFolderLabel, loadSettings, saveSettings, resetSettingsToDefaults, createMultiDiscFoldersInput, allPlaceholdersList } from './settings.js';
import { searchDropdown, isSearchOpen, closeSearchDropdown, cancelSearch, queueSearch, handleSearchKey } from './search.js';
import { reportErrorMessage } from './errors/download-report.js';
import { state } from './state.js';
import { setContainerHeight, updateHeight, initPageResizeObserver, toggleSettings, toggleInfo } from './page.js';
import { normalizeBackendMode, isUrlModeMenuOpen, closeUrlModeMenu, openUrlModeMenu, toggleUrlModeMenu, syncUrlModeMenuUI, isUrlModeChipVisible, showUrlModeChip, hideUrlModeChip, clearUrlModeChip, splitModePrefix, moveModeToChip, getSelectedBackendMode, setSelectedBackendMode } from './url-mode.js';
import { artworkLoader } from './covers.js';
import { ffmpeg, audioProcessor } from './audio.js';
import { albumArtwork, isAlbumCollectionUrl, allowUnsyncedLyrics, shouldFetchSyllableLyrics, toggleAlbumTrackSelection, isSelectedTracksModalOpen, closeSelectedTracksModal, fetchCatalogMetadata, renderAlbumDetails } from './album.js';
import { progressArtwork, scheduleProgressHide, showProgress, resetUIState } from './progress.js';
import { cooldownLeftMs, enforceDownloadCooldown } from './cooldown.js';
import { processMusicVideo } from './video.js';
import { downloadMetadataReports, beginErrorReport, downloadReportAudioMode, handleSingleTrackDownload, handleAlbumDownload } from './download.js';

const urlInput = document.getElementById('urlInput');
const urlModeChip = document.getElementById('urlModeChip');
const urlModeTrigger = document.getElementById('urlModeTrigger');
const urlModeMenu = document.getElementById('urlModeMenu');
const urlModeOptions = Array.from(document.querySelectorAll('.url-mode-option'));
const urlModeClear = document.getElementById('urlModeClear');
const pasteUrlButton = document.getElementById('paste-url-button');
const fetchButton = document.getElementById('fetch-button');
const failureLog = document.getElementById('failure-log');
const mainContainer = document.getElementById('mainContainer');
const cancelButton = document.getElementById('cancel-button');
const albumHeaderDownload = document.getElementById('album-header-download');
const albumTrackList = document.getElementById('album-track-list');
const selectedTracksModal = document.getElementById('selectedTracksModal');
const selectedTracksContinueButton = document.getElementById('selectedTracksContinueButton');
const selectedTracksBackButton = document.getElementById('selectedTracksBackButton');
const settingsToggle = document.getElementById('settings-toggle');
const backButton = document.getElementById('back-button');
const infoToggle = document.getElementById('info-toggle');
const infoBackButton = document.getElementById('info-back-button');
const saveSettingsButton = document.getElementById('save-settings-button');
const resetSettingsButton = document.getElementById('reset-settings-button');
const downloadPage = document.getElementById('download-page');
const settingsPage = document.getElementById('settings-page');
const enhancedProgressContainer = document.getElementById('enhanced-progress-container');
const enhancedProgressTitle = document.getElementById('enhanced-progress-title');
const enhancedProgressBar = document.getElementById('enhanced-progress-bar');
const firstVisitNotice = document.getElementById('first-visit-notice');

window.toast = Toaster;

window.addEventListener('pagehide', event => {
    if (!event.persisted) { progressArtwork.clear(); albumArtwork.clear(); artworkLoader.clear(); }
});

const loadedTracks = new Map();
let isEngineReady = false;
let shouldPlayStartupLogoAnimation = false;
let hasPlayedStartupLogoAnimation = false;

function markEngineReady() {
    isEngineReady = true;
    if (shouldPlayStartupLogoAnimation && !hasPlayedStartupLogoAnimation) {
        hasPlayedStartupLogoAnimation = true;
        setTimeout(playLogoAnimation, 150);
    }
}

async function pasteUrlFromClipboard() {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        throw new Error('Clipboard API unavailable');
    }

    const clipboardText = await navigator.clipboard.readText();
    const nextValue = String(clipboardText || '').trim();
    if (!nextValue) {
        throw new Error('Clipboard is empty');
    }

    urlInput.value = nextValue;
    moveModeToChip();
    const currentValue = urlInput.value;
    urlInput.focus();
    urlInput.setSelectionRange(currentValue.length, currentValue.length);
}

async function initializeApp() {
    logStatus('Loading Processing Module...');
    try {
        await audioProcessor.ready();

        logStatus('Initializing Tagging Engine...');
        markEngineReady();
        logStatus('Ready.');
        fetchButton.textContent = 'Archive';
        state.downloadAbortController = new AbortController();
        if (cooldownLeftMs() > 0) {
            await enforceDownloadCooldown();
        }
        fetchButton.disabled = false;
    } catch {
        logStatus('Error during initialization. Please try again.', true);
        window.toast?.error('Startup failed. Try again in a moment.');
    }
}

function parseGoogleRedirectUrl(urlStr) {
    try {
        const u = new URL(urlStr);
        if (u.hostname === 'www.google.com' || u.hostname === 'google.com') {
            if (u.pathname === '/url') {
                const targetUrl = u.searchParams.get('url');
                if (targetUrl && isMusicHost(new URL(targetUrl).hostname)) {
                    return targetUrl;
                }
            }
        }
        return urlStr;
    } catch (e) {
        return urlStr;
    }
}

async function openLink() {
    const rawInput = String(urlInput.value || '').trim();
    if (!rawInput) return;

    const parsedPrefix = splitModePrefix(rawInput);
    let url = parsedPrefix.hasModePrefix
        ? String(parsedPrefix.urlText || '').trim()
        : rawInput;
    if (!url) {
        logStatus('Enter a valid Apple Music URL.', true);
        window.toast?.error('Enter a valid URL');
        return;
    }

    const typedMode = parsedPrefix.hasModePrefix ? normalizeBackendMode(parsedPrefix.mode) : 'off';
    const chipMode = isUrlModeChipVisible() ? getSelectedBackendMode() : 'off';
    const selectedMode = typedMode !== 'off' ? typedMode : chipMode;

    let checkUrl = url;

    checkUrl = parseGoogleRedirectUrl(checkUrl);

    const link = readLink(checkUrl);
    if (!link) {
        logStatus("Invalid Apple Music link.", true);
        window.toast?.error("Invalid Apple Music Link");
        return;
    }

    if (selectedMode !== 'off') {
        showUrlModeChip();
        setSelectedBackendMode(selectedMode);
        urlInput.value = url;
    }

    url = parseGoogleRedirectUrl(url);

    if (!isEngineReady) return;
    if (url === state.currentAlbumUrl) return;
    resetUIState(false);
    fetchButton.disabled = true;
    logStatus('Fetching details...');
    failureLog.innerHTML = '';
    failureLog.classList.add('hidden');
    state.downloadAbortController = new AbortController();
    const signal = state.downloadAbortController.signal;

    if (link.kind === 'video') {
        state.isDownloadActive = true;
        cancelButton.classList.remove('hidden');
        showProgress({ coverUrl: 'icon.png', tags: { '\xa9nam': ['Music Video'] } }, false);
        enhancedProgressTitle.textContent = `Fetching: ${url.split('/').pop()}`;
        try {
            await processMusicVideo(url, signal, beginErrorReport(url, null, signal, 'mv'));
        } catch (error) {
            if (error.name !== 'AbortError') {
                console.warn('Video processing failed');
                logStatus(error.message, true);
                window.toast?.error(error.message);
            } else {
                logStatus('Fetch cancelled.');
            }
            resetUIState(false);
        } finally {
            state.isDownloadActive = false;
            fetchButton.disabled = false;
            scheduleProgressHide(5000);
        }
        return;
    }

    const loadedKey = JSON.stringify([url, currentSettings.lyricsVariant,
        shouldFetchSyllableLyrics(), allowUnsyncedLyrics()]);
    if (loadedTracks.has(loadedKey)) {
        logStatus('Loading...');
        const tracks = loadedTracks.get(loadedKey);
        setTimeout(() => renderAlbumDetails(tracks, url), 100);
        fetchButton.disabled = false;
        return;
    }
    const metadataReport = beginErrorReport(url, null, signal, downloadReportAudioMode(selectedMode));
    try {
        const { tracks } = await fetchCatalogMetadata(url, signal, metadataReport);
        for (const track of tracks || []) downloadMetadataReports.set(track, { snapshot: () => metadataReport.snapshot() });

        if (!tracks || tracks.length === 0) {
            throw new Error('Track Unavailable');
        }

        const isSingleSong = tracks.length === 1 && !isAlbumCollectionUrl(url);
        if (isSingleSong) {
            state.fetchedTracks = tracks;
            state.currentAlbumUrl = url;
            handleSingleTrackDownload(0, document.createElement('div')).finally(() => {
                // Archive ignores the link it already has open, so the same song couldn't be tried again
                if (state.currentAlbumUrl === url) state.currentAlbumUrl = null;
            });
        } else {
            loadedTracks.set(loadedKey, tracks);
            renderAlbumDetails(tracks, url);
        }
    } catch (error) {
        if (error.name !== 'AbortError') {
            console.error('Metadata fetch failed');
            const message = reportErrorMessage(error.message, 'Failed to fetch metadata');
            metadataReport.fail(message);
            logStatus(message, true);
        } else {
            logStatus('Fetch cancelled.');
        }
        resetUIState(false);
    } finally {
        if (!state.isDownloadActive) {
            fetchButton.disabled = false;
        }
    }
}

function setupEventListeners() {
    const logoText = document.getElementById('logo-text');
    setSelectedBackendMode(getSelectedBackendMode(), { silent: true });
    hideUrlModeChip();
    moveModeToChip();
    settingsToggle.addEventListener('click', () => toggleSettings(true));
    backButton.addEventListener('click', () => toggleSettings(false));
    infoToggle.addEventListener('click', () => toggleInfo(true));
    infoBackButton.addEventListener('click', () => toggleInfo(false));
    saveSettingsButton.addEventListener('click', () => {
        saveSettings();
        toggleSettings(false);
    });
    if (resetSettingsButton) {
        resetSettingsButton.addEventListener('click', resetSettingsToDefaults);
    }
    if (createMultiDiscFoldersInput) {
        createMultiDiscFoldersInput.addEventListener('change', updateDiscFolderLabel);
    }
    settingsPage.querySelectorAll('details').forEach((section) => {
        section.addEventListener('toggle', () => {
            if (window.innerWidth <= 640 || !mainContainer.classList.contains('settings-active')) return;
            updateHeight(settingsPage);
            requestAnimationFrame(() => updateHeight(settingsPage));
        });
    });
    if (urlModeTrigger) {
        urlModeTrigger.addEventListener('click', (event) => {
            event.stopPropagation();
            toggleUrlModeMenu();
        });
        urlModeTrigger.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            openUrlModeMenu();
            const activeOption = urlModeOptions.find((opt) => opt.classList.contains('is-active')) || urlModeOptions[0];
            activeOption?.focus();
        });
        window.addEventListener('scroll', closeUrlModeMenu, true); // scroll doesn't bubble, so capture
        window.addEventListener('resize', closeUrlModeMenu);
    }
    for (const option of urlModeOptions) {
        option.addEventListener('click', () => {
            const nextMode = normalizeBackendMode(option.dataset.mode);
            if (nextMode === 'off') {
                clearUrlModeChip();
            } else {
                showUrlModeChip();
                setSelectedBackendMode(nextMode);
            }
            closeUrlModeMenu();
            urlInput?.focus();
        });
        option.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeUrlModeMenu();
                urlModeTrigger?.focus();
            }
        });
    }
    if (urlModeClear) {
        urlModeClear.addEventListener('click', () => {
            clearUrlModeChip();
            urlInput.focus();
        });
    }
    document.addEventListener('pointerdown', (event) => {
        if (isUrlModeMenuOpen()) {
            if (!urlModeChip?.contains(event.target) && !urlModeMenu?.contains(event.target)) {
                closeUrlModeMenu();
            }
        }
        if (isSearchOpen()) {
            if (!searchDropdown.contains(event.target) && !urlInput.contains(event.target)) {
                closeSearchDropdown();
            }
        }
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && isSelectedTracksModalOpen()) {
            event.preventDefault();
            closeSelectedTracksModal(false);
            return;
        }
        if (event.key === 'Escape' && isSearchOpen()) {
            closeSearchDropdown();
            return;
        }
        if (event.key !== 'Escape') return;
        if (!isUrlModeMenuOpen()) return;
        closeUrlModeMenu();
        urlModeTrigger?.focus();
    });
    if (urlInput) {
        urlInput.addEventListener('input', () => {
            moveModeToChip();

            const rawVal = urlInput.value.trim();
            const isUrl = rawVal.startsWith('http') || rawVal.includes('music.apple.com');

            if (isUrl) cancelSearch();
            else queueSearch(rawVal);
        });
        urlInput.addEventListener('keydown', (event) => {
            if (handleSearchKey(event)) return;

            if (event.key === 'Backspace') {
                if (!isUrlModeChipVisible()) return;
                const start = Number.isFinite(urlInput.selectionStart) ? urlInput.selectionStart : -1;
                const end = Number.isFinite(urlInput.selectionEnd) ? urlInput.selectionEnd : -1;
                if (start === 0 && end === 0) {
                    clearUrlModeChip();
                    event.preventDefault();
                }
            }
        });
    }
    if (pasteUrlButton) {
        pasteUrlButton.addEventListener('click', async () => {
            try {
                await pasteUrlFromClipboard();
                window.toast?.success('Pasted URL');
            } catch (error) {
                const message = String(error?.message || '');
                if (message === 'Clipboard is empty') {
                    window.toast?.info('Clipboard is empty');
                } else {
                    window.toast?.error('Unable to read clipboard. Paste manually.');
                }
            }
        });
    }
    allPlaceholdersList.addEventListener('click', async (e) => {
        const chip = e.target.closest('.placeholder-chip');
        if (!chip) return;
        const placeholder = chip.getAttribute('data-placeholder');
        if (!placeholder) return;
        try {
            await copyToClipboard(placeholder);
            window.toast?.success(`Copied ${placeholder}`);
        } catch (_) {
            window.toast?.error('Failed to copy placeholder');
        }
    });
    albumHeaderDownload.addEventListener('click', handleAlbumDownload);
    albumTrackList.addEventListener('click', (e) => {
        const icon = e.target.closest('.track-download-icon');
        if (icon) {
            const trackItem = icon.closest('.track-item');
            if (trackItem && trackItem.classList.contains('unavailable-track')) return;
            const trackIndex = icon.dataset.trackIndex;
            handleSingleTrackDownload(parseInt(trackIndex, 10), icon);
            return;
        }

        if (state.isDownloadActive || isSelectedTracksModalOpen()) return;
        const trackItem = e.target.closest('.track-item[data-track-index]');
        if (trackItem) {
            if (trackItem.classList.contains('unavailable-track')) return;
            toggleAlbumTrackSelection(parseInt(trackItem.dataset.trackIndex, 10));
        }
    });
    albumTrackList.addEventListener('keydown', (event) => {
        if (state.isDownloadActive || isSelectedTracksModalOpen()) return;
        const trackItem = event.target.closest('.track-item[data-track-index]');
        if (!trackItem) return;
        if (trackItem.classList.contains('unavailable-track')) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggleAlbumTrackSelection(parseInt(trackItem.dataset.trackIndex, 10));
    });
    if (selectedTracksModal) {
        selectedTracksModal.addEventListener('click', (event) => {
            const target = event.target;
            if (!(target instanceof HTMLElement)) return;
            if (target.dataset.modalClose === 'true') {
                closeSelectedTracksModal(false);
            }
        });
    }
    if (selectedTracksContinueButton) {
        selectedTracksContinueButton.addEventListener('click', () => closeSelectedTracksModal(true));
    }
    if (selectedTracksBackButton) {
        selectedTracksBackButton.addEventListener('click', () => closeSelectedTracksModal(false));
    }
    cancelButton.addEventListener('click', () => {
        logStatus('Cancelling…');
        state.isDownloadActive = false;
        state.downloadAbortController.abort();
        audioProcessor.cancel();

        enhancedProgressBar.style.width = '100%';
        enhancedProgressBar.removeAttribute('data-determinate');
        enhancedProgressContainer.classList.remove('hidden');
        try { if (ffmpeg.isLoaded()) ffmpeg.terminate(); } catch { }
        scheduleProgressHide(1200);
    });
    fetchButton.addEventListener('click', openLink);
    if (logoText) {
        logoText.addEventListener('click', () => {
            if (!isEngineReady) return;
            playLogoAnimation();
        });
    }
}

function playLogoAnimation() {
    const logoText = document.getElementById('logo-text');
    if (!logoText) return;
    const chars = logoText.querySelectorAll('.logo-char');
    chars.forEach(char => {
        char.classList.remove('animate-a', 'animate-m', 'animate-dash', 'animate-d', 'animate-l');
        char.style.removeProperty('color');
        void char.offsetWidth;
    });
    if (chars.length === 5) {
        chars[0].classList.add('animate-a');
        chars[1].classList.add('animate-m');
        chars[2].classList.add('animate-dash');
        chars[3].classList.add('animate-d');
        chars[4].classList.add('animate-l');
    }
}

let subtitleRebalanceFrameId = null;

// the words come from CSS (data-text), so count lines from the box height
const HERO_SUBTITLE_MAX_LINES = 2;
const HERO_SUBTITLE_MIN_FONT_PX = 9;

function heroSubtitleLines(subtitleElement) {
    const lineHeight = Number.parseFloat(window.getComputedStyle(subtitleElement).lineHeight);
    if (!(lineHeight > 0)) return 0;
    return Math.round(subtitleElement.getBoundingClientRect().height / lineHeight);
}

function rebalanceHeroSubtitle() {
    const subtitleElement = document.querySelector('p.subtitle');
    if (!subtitleElement) return;

    subtitleElement.style.removeProperty('font-size');
    if (heroSubtitleLines(subtitleElement) <= HERO_SUBTITLE_MAX_LINES) return;

    const baseSizePx = Number.parseFloat(window.getComputedStyle(subtitleElement).fontSize);
    if (!Number.isFinite(baseSizePx) || baseSizePx <= HERO_SUBTITLE_MIN_FONT_PX) return;

    let fits = HERO_SUBTITLE_MIN_FONT_PX;
    let tooLarge = baseSizePx;
    while (tooLarge - fits > 0.125) {
        const size = (fits + tooLarge) / 2;
        subtitleElement.style.fontSize = `${size}px`;
        if (heroSubtitleLines(subtitleElement) <= HERO_SUBTITLE_MAX_LINES) fits = size;
        else tooLarge = size;
    }
    subtitleElement.style.fontSize = `${fits}px`;
}

function scheduleHeroSubtitleRebalance() {
    if (subtitleRebalanceFrameId !== null) {
        cancelAnimationFrame(subtitleRebalanceFrameId);
    }
    subtitleRebalanceFrameId = requestAnimationFrame(() => {
        subtitleRebalanceFrameId = null;
        rebalanceHeroSubtitle();
    });
}

if (typeof ResizeObserver === 'function') {
    const heroSubtitleColumn = document.querySelector('p.subtitle')?.parentElement;
    let heroSubtitleColumnWidth = -1;
    if (heroSubtitleColumn) {
        new ResizeObserver(entries => {
            const width = Math.round(entries[entries.length - 1].contentRect.width);
            if (width === heroSubtitleColumnWidth) return;
            heroSubtitleColumnWidth = width;
            scheduleHeroSubtitleRebalance();
        }).observe(heroSubtitleColumn);
    }
}

window.addEventListener('load', () => {
    loadSettings();
    setupEventListeners();
    syncUrlModeMenuUI();
    scheduleHeroSubtitleRebalance();
    window.addEventListener('resize', () => {
        scheduleHeroSubtitleRebalance();
        updateHeight();
    });
    if (document.fonts?.ready) {
        document.fonts.ready.then(() => {
            scheduleHeroSubtitleRebalance();
        }).catch(() => { });
    }
    setTimeout(() => {
        setContainerHeight(downloadPage);
        initPageResizeObserver();
    }, 100);
    const hasVisited = localStorage.getItem('am-dl-visited');
    if (!hasVisited) {
        firstVisitNotice.classList.remove('hidden');
        localStorage.setItem('am-dl-visited', 'true');
        shouldPlayStartupLogoAnimation = true;
        if (isEngineReady && !hasPlayedStartupLogoAnimation) {
            hasPlayedStartupLogoAnimation = true;
            setTimeout(playLogoAnimation, 150);
        }
    } else {
        const logoText = document.getElementById('logo-text');
        if (logoText) {
            const chars = logoText.querySelectorAll('.logo-char');
            chars.forEach(char => char.style.color = 'var(--text-primary)');
        }
    }
});

initializeApp();
