import { escapeHtml, extractTagValue, getTrackNumber, getDiscNumber } from './utils.js';
import { buildLink, readLink } from './links.js';
import { logStatus } from './ui-helpers.js';
import { currentSettings, changeSetting } from './settings.js';
import { createArtworkBackground } from './artwork.js';
import { state } from './state.js';
import { STOREFRONT } from './storefront.js';
import { API_ROUTES, readApiError } from './api.js';
import { setContainerHeight } from './page.js';
import { artworkLoader, getCoverUrl, getAnimatedArtworkMp4Url } from './covers.js';

const mainContainer = document.getElementById('mainContainer');
const albumDetailsView = document.getElementById('album-details-view');
const albumCoverArt = document.getElementById('album-cover-art');
const albumTitle = document.getElementById('album-title');
const albumArtist = document.getElementById('album-artist');
const albumMeta = document.getElementById('album-meta');
const albumMetaSecondary = document.getElementById('album-meta-secondary');
const albumHeaderDownload = document.getElementById('album-header-download');
const albumTrackList = document.getElementById('album-track-list');
const selectedTracksModal = document.getElementById('selectedTracksModal');
const selectedTracksModalSummary = document.getElementById('selectedTracksModalSummary');
const selectedTracksModalList = document.getElementById('selectedTracksModalList');
const selectedTracksContinueButton = document.getElementById('selectedTracksContinueButton');
const selectedTracksBackButton = document.getElementById('selectedTracksBackButton');
const albumReleaseDate = document.getElementById('album-release-date');
const albumCopyright = document.getElementById('album-copyright');
const albumStats = document.getElementById('album-stats');
const downloadPage = document.getElementById('download-page');

export const albumArtwork = createArtworkBackground(artworkLoader, url => {
    albumCoverArt.style.backgroundImage = `url(${url})`;
});

export const selectedAlbumTrackIndexes = new Set();
let selectedTracksModalResolver = null;
let selectedTracksModalLastFocusedElement = null;

export function isAlbumCollectionUrl(url) {
    return readLink(url)?.kind === 'album';
}

export function allowUnsyncedLyrics() {
    const wantsEmbedded = currentSettings.embedLyricsSingle || currentSettings.embedLyricsAlbum;
    const wantsSidecar = currentSettings.saveLrcSingle || currentSettings.saveLrcAlbum;
    return wantsEmbedded || wantsSidecar;
}

export function shouldFetchSyllableLyrics() {
    const wantsSyllableEmbedded =
        (currentSettings.embedLyricsSingle || currentSettings.embedLyricsAlbum) &&
        currentSettings.embedLyricsType === 'Syllable';
    const wantsSyllableSidecar =
        (currentSettings.saveLrcSingle || currentSettings.saveLrcAlbum) &&
        (currentSettings.saveLrcType === 'Syllable' || currentSettings.saveLrcType === 'TTML_Syllable');
    return wantsSyllableEmbedded || wantsSyllableSidecar;
}

function formatDuration(millis) {
    if (!millis) return '';
    const totalSeconds = Math.floor(millis / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}m ${seconds}s`;
}

export function isVideoTrack(trackData) {
    if (!trackData || typeof trackData !== 'object') return false;

    if (trackData.isVideo === true) return true;

    const stikValue = trackData.tags?.stik?.[0];
    if (stikValue != null) {
        const stik = Number(stikValue);
        if (!Number.isNaN(stik)) return stik === 6;
    }

    const kind = String(
        trackData.kind ||
        trackData.mediaType ||
        trackData.type ||
        trackData.playParams?.kind ||
        trackData.attributes?.playParams?.kind ||
        ''
    ).toLowerCase();

    if (kind) return kind === 'music-video' || kind === 'music-videos' || kind === 'musicvideo';

    const coverUrl = String(trackData.coverUrl || '');
    return coverUrl.includes('/Video/');
}

export function setAlbumInteractionsEnabled(enabled) {
    albumHeaderDownload.style.pointerEvents = enabled ? 'auto' : 'none';
    albumTrackList.style.pointerEvents = enabled ? 'auto' : 'none';
    document.querySelectorAll('.track-download-icon').forEach(icon => icon.style.pointerEvents = enabled ? 'auto' : 'none');
}

export function getSelectedTracks() {
    if (selectedAlbumTrackIndexes.size === 0) {
        return state.fetchedTracks.filter(track => track.isAvailable !== false);
    }
    return state.fetchedTracks.filter((track, index) => selectedAlbumTrackIndexes.has(index) && track.isAvailable !== false);
}

function updateTrackSelection(trackItem, isSelected) {
    if (!trackItem) return;

    trackItem.classList.toggle('is-selected', isSelected);
    trackItem.setAttribute('data-selected', isSelected ? 'true' : 'false');

    const trackIndex = Number.parseInt(trackItem.dataset.trackIndex || '', 10);
    const trackData = state.fetchedTracks[trackIndex];
    const trackNumber = getTrackNumber(trackData?.tags) || `${trackIndex + 1}`;
    const trackName = extractTagValue(trackData?.tags?.['\xa9nam']) || 'Track';
    trackItem.setAttribute('aria-label', `${isSelected ? 'Deselect' : 'Select'} track ${trackNumber}: ${trackName}`);
}

export function clearAlbumTrackSelection() {
    selectedAlbumTrackIndexes.clear();
    albumTrackList.querySelectorAll('.track-item[data-track-index]').forEach((trackItem) => {
        updateTrackSelection(trackItem, false);
    });
}

export function toggleAlbumTrackSelection(trackIndex) {
    if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.fetchedTracks.length) {
        return;
    }

    if (selectedAlbumTrackIndexes.has(trackIndex)) {
        selectedAlbumTrackIndexes.delete(trackIndex);
    } else {
        selectedAlbumTrackIndexes.add(trackIndex);
    }

    updateTrackSelection(
        albumTrackList.querySelector(`.track-item[data-track-index="${trackIndex}"]`),
        selectedAlbumTrackIndexes.has(trackIndex)
    );
}

export function isSelectedTracksModalOpen() {
    return !!selectedTracksModal && !selectedTracksModal.classList.contains('hidden');
}

export function closeSelectedTracksModal(confirmed = false) {
    if (selectedTracksModal) {
        selectedTracksModal.classList.add('hidden');
        selectedTracksModal.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('selection-modal-open');
    mainContainer.removeAttribute('inert');

    const resolve = selectedTracksModalResolver;
    selectedTracksModalResolver = null;

    const lastFocusedElement = selectedTracksModalLastFocusedElement;
    selectedTracksModalLastFocusedElement = null;

    if (resolve) {
        resolve(confirmed);
    }

    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
        requestAnimationFrame(() => lastFocusedElement.focus());
    }
}

function renderSelectedTracks(tracks) {
    if (!selectedTracksModalSummary || !selectedTracksModalList) return;

    selectedTracksModalSummary.textContent = tracks.length === 1
        ? '1 selected track'
        : `${tracks.length} selected tracks`;

    selectedTracksModalList.innerHTML = '';
    tracks.forEach((trackData) => {
        const item = document.createElement('li');
        item.className = 'selection-modal-track';

        const title = document.createElement('span');
        title.className = 'selection-modal-track-title';
        title.textContent = extractTagValue(trackData.tags['\xa9nam']) || 'Unknown Track';

        item.appendChild(title);
        selectedTracksModalList.appendChild(item);
    });
}

export function confirmSelectedTracksDownload(tracks) {
    if (!selectedTracksModal || !selectedTracksContinueButton || !selectedTracksBackButton) {
        return Promise.resolve(true);
    }
    if (selectedTracksModalResolver) {
        return Promise.resolve(false);
    }

    renderSelectedTracks(tracks);
    selectedTracksModalLastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    selectedTracksModal.classList.remove('hidden');
    selectedTracksModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('selection-modal-open');
    mainContainer.setAttribute('inert', '');

    return new Promise((resolve) => {
        selectedTracksModalResolver = resolve;
        requestAnimationFrame(() => selectedTracksContinueButton.focus());
    });
}

function formatReleaseDateDisplay(releaseDateValue) {
    const normalized = String(releaseDateValue || '').trim();
    if (!normalized) return '';

    const dateOnlyMatch = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    let parsedDate = null;

    if (dateOnlyMatch) {
        const year = Number(dateOnlyMatch[1]);
        const monthIndex = Number(dateOnlyMatch[2]) - 1;
        const day = Number(dateOnlyMatch[3]);
        parsedDate = new Date(year, monthIndex, day);
    } else {
        const candidate = new Date(normalized);
        if (!Number.isNaN(candidate.getTime())) {
            parsedDate = candidate;
        }
    }

    if (!parsedDate || Number.isNaN(parsedDate.getTime())) {
        return normalized;
    }

    return parsedDate.toLocaleDateString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric'
    });
}

function firstTagText(tracks, picker) {
    for (const track of tracks || []) {
        const value = picker(track);
        const text = String(value || '').trim();
        if (text) return text;
    }
    return '';
}

function buildAlbumFooterLegalText(tracks) {
    const label = firstTagText(tracks, (track) => {
        if (track?.albumRecordLabel) return track.albumRecordLabel;
        return extractTagValue(track?.tags?.label) || '';
    });
    const copyright = firstTagText(tracks, (track) => {
        if (track?.albumCopyright) return track.albumCopyright;
        return extractTagValue(track?.tags?.copyright) || '';
    });

    if (label && copyright) {
        const copyrightLower = copyright.toLowerCase();
        const labelLower = label.toLowerCase();
        if (copyrightLower.includes(labelLower)) {
            return copyright;
        }
        return `${label} - ${copyright}`;
    }

    return copyright || label || '';
}

function lyricsQuery(id) {
    const allowUnsynced = allowUnsyncedLyrics();
    return new URLSearchParams({
        id,
        unsynced: allowUnsynced ? '1' : '0',
        syllable: shouldFetchSyllableLyrics() ? '1' : '0',
        variant: allowUnsynced ? currentSettings.lyricsVariant : 'original'
    });
}

export async function fetchCatalogMetadata(url, signal, report = null) {
    const requestFetch = report?.fetch('Metadata', fetch) || fetch;
    const link = readLink(url);
    if (!link) throw new Error('Could not identify a valid song or album URL.');
    logStatus('Fetching metadata...');
    const query = new URLSearchParams({ id: link.id });
    if (link.storefront && link.storefront !== STOREFRONT) query.set('storefront', link.storefront);
    let [response, artwork] = await Promise.all([
        requestFetch(`${API_ROUTES.metadata}/${link.kind}?${query}`, { signal }),
        fetchCatalogArtwork(link, signal, requestFetch)
    ]);
    if (!response.ok) throw await readApiError(response, 'Failed to fetch metadata');
    const data = await response.json();
    const id = String((link.kind === 'album' ? data.album?.id : data.trackId) || link.id);
    if (id !== link.id) {
        artwork = await fetchCatalogArtwork({ kind: link.kind, id }, signal, requestFetch);
        // the pasted link still has the other country's ID
        for (const track of link.kind === 'album' ? data.tracks || [] : [data]) {
            track.link = buildLink(link.kind, id, STOREFRONT);
        }
    }
    if (link.kind === 'album') {
        const tracks = Array.isArray(data.tracks) ? data.tracks : [];
        logStatus(`Found ${tracks.length} track(s).`);
        return { tracks: tracks.map(track => withArtwork(track, artwork)), album: data.album || null };
    }
    return { tracks: [withArtwork(data, artwork)] };
}

async function fetchCatalogArtwork(link, signal, requestFetch) {
    try {
        const response = await requestFetch(`${API_ROUTES.artwork}?${new URLSearchParams({ kind: link.kind, id: link.id })}`, { signal });
        return response.ok ? await response.json() : null;
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        return null;
    }
}

function withArtwork(track, artwork) {
    if (!artwork) return track;
    const { tracks, ...shared } = artwork;
    return { ...track, ...shared, ...(tracks?.[track.trackId] || {}) };
}

export async function loadTrackLyrics(trackData, signal, report = null) {
    if (!trackData?.lyricsPending) return;
    if (!trackData.hasLyrics) {
        delete trackData.lyricsPending;
        return;
    }
    const requestFetch = report?.fetch('Metadata', fetch) || fetch;
    try {
        const response = await requestFetch(`${API_ROUTES.lyrics}?${lyricsQuery(trackData.trackId)}`, { signal });
        if (!response.ok) return;
        Object.assign(trackData, await response.json());
        delete trackData.lyricsPending;
    } catch (error) {
        if (error.name === 'AbortError') throw error;
    }
}

export function renderAlbumDetails(tracks, url) {
    closeSelectedTracksModal(false);
    selectedAlbumTrackIndexes.clear();

    if (tracks.length === 0) {
        logStatus("No archivable tracks found.", true);
        albumDetailsView.classList.remove('visible');
        return;
    }

    const allUnavailable = tracks.every(t => t.isAvailable === false);
    if (allUnavailable) {
        window.toast?.error('This album is only available for purchase.');
    }

    state.fetchedTracks = tracks;
    state.currentAlbumUrl = url;
    state.currentAlbumEditorialNotes = tracks[0]?.editorialNotes || null;
    state.currentCollectionIsAlbum = isAlbumCollectionUrl(url);

    const firstTrack = tracks[0];
    const albumReleaseDateValue = String(firstTrack.albumReleaseDate || extractTagValue(firstTrack.tags['\xa9day']) || '').trim();
    const year = albumReleaseDateValue.split('-')[0];
    albumCoverArt.innerHTML = '';
    albumArtwork.set(getCoverUrl(firstTrack));

    if (currentSettings.loadAnimatedArtworkUI && firstTrack.editorialVideo?.squareUrl) {
        getAnimatedArtworkMp4Url(firstTrack.editorialVideo.squareUrl).then(async (mp4Url) => {
            if (mp4Url && currentSettings.loadAnimatedArtworkUI) {
                try {
                    const videoResponse = await fetch(mp4Url);
                    if (!videoResponse.ok) return;
                    const videoBuffer = await videoResponse.arrayBuffer();
                    const blob = new Blob([videoBuffer], { type: 'video/mp4' });
                    const blobUrl = URL.createObjectURL(blob);

                    if (!currentSettings.loadAnimatedArtworkUI) return;

                    const video = document.createElement('video');
                    video.src = blobUrl;
                    video.loop = true;
                    video.muted = true;
                    video.playsInline = true;
                    video.preload = 'auto';
                    video.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit;pointer-events:none;position:absolute;top:0;left:0;opacity:0;transition:opacity 0.4s ease-in-out;will-change:transform;';

                    if (getComputedStyle(albumCoverArt).position === 'static') {
                        albumCoverArt.style.position = 'relative';
                    }

                    video.oncanplay = () => {
                        video.style.opacity = '1';
                        video.play().catch(() => { });
                    };

                    albumCoverArt.appendChild(video);

                    if (!localStorage.getItem('amdl-animated-ui-toast-shown')) {
                        localStorage.setItem('amdl-animated-ui-toast-shown', '1');
                        const toastMsg = document.createElement('div');
                        toastMsg.style.display = 'flex';
                        toastMsg.style.alignItems = 'center';
                        toastMsg.innerHTML = `<span>New Update now shows animated artwork. Disable this behaviour? This can be changed later in settings</span><button id="toast-disable-anim" class="settings-header-action" style="margin-left: 8px; flex-shrink: 0;">Disable</button>`;
                        toastMsg.querySelector('#toast-disable-anim').onclick = (e) => {
                            changeSetting('loadAnimatedArtworkUI', false);
                            albumCoverArt.innerHTML = '';
                            const t = e.target.closest('.toast');
                            if (t) {
                                t.classList.add('toast--hide');
                                setTimeout(() => t.remove(), 200);
                            }
                        };
                        window.toast?._createToast(toastMsg, 'info', 10000);
                    }
                } catch (err) {
                    console.error('Failed to load animated artwork blob:');
                }
            }
        });
    }

    const albumTitleText = extractTagValue(firstTrack.tags['\xa9alb']) || 'Unknown Album';
    const isAlbumExplicit = tracks.some(track => track.tags.rtng?.[0] === 1);
    if (isAlbumExplicit) {
        albumTitle.innerHTML = `${escapeHtml(albumTitleText)} <span class="explicit-badge">E</span>`;
    } else {
        albumTitle.textContent = albumTitleText;
    }

    albumArtist.textContent = extractTagValue(firstTrack.tags.aART) || extractTagValue(firstTrack.tags['\xa9ART']) || 'Unknown Artist';

    const genre = extractTagValue(firstTrack.tags['\xa9gen']);
    const totalDuration = tracks.reduce((sum, track) => sum + (track.durationInMillis || 0), 0);

    albumMeta.textContent = '';

    const metaLine2Parts = [genre, year].filter(Boolean);
    albumMetaSecondary.textContent = metaLine2Parts.join(' • ');

    albumTrackList.innerHTML = '';

    let currentDisc = null;
    const discNumbers = new Set(tracks.map(t => getDiscNumber(t.tags)).filter(Boolean));
    const isMultiDisc = discNumbers.size > 1;

    tracks.forEach((trackData, index) => {
        const tags = trackData.tags;
        const isVideo = isVideoTrack(trackData);

        if (isMultiDisc) {
            const trackDisc = getDiscNumber(tags);
            if (trackDisc && trackDisc !== currentDisc) {
                const discHeader = document.createElement('li');
                discHeader.className = 'disc-header';
                discHeader.textContent = `Disc ${trackDisc}`;
                albumTrackList.appendChild(discHeader);
                currentDisc = trackDisc;
            }
        }

        const trackItem = document.createElement('li');
        const isUnavailable = trackData.isAvailable === false;
        trackItem.className = 'track-item' + (isUnavailable ? ' unavailable-track' : '');
        trackItem.setAttribute('tabindex', isUnavailable ? '-1' : '0');
        trackItem.dataset.trackIndex = String(index);
        trackItem.setAttribute('data-selected', 'false');

        const trackNum = getTrackNumber(tags) || `${index + 1}`;
        const trackName = extractTagValue(tags['\xa9nam']) || 'Unknown Track';
        const trackArtist = extractTagValue(tags['\xa9ART']) || '';
        const mvBadge = isVideo ? ' [MV]' : '';
        const isExplicit = tags.rtng?.[0] === 1;
        const explicitBadge = isExplicit ? '<span class="explicit-badge">E</span>' : '';

        trackItem.innerHTML = `
          <span class="track-number" aria-hidden="true">
            <span class="track-number-label">
              <span class="track-number-text">${escapeHtml(trackNum)}</span>
              <svg class="track-number-check" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5"></path>
              </svg>
            </span>
          </span>
          <div class="track-info">
            <div class="track-name">${escapeHtml(trackName)}${mvBadge}${explicitBadge}</div>
            <div class="track-artist">${escapeHtml(trackArtist)}</div>
          </div>
          <div class="track-download-icon" data-track-index="${index}">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
          </div>
        `;
        updateTrackSelection(trackItem, false);
        albumTrackList.appendChild(trackItem);
    });

    const legalText = buildAlbumFooterLegalText(tracks);
    if (albumReleaseDateValue) {
        const formattedDate = formatReleaseDateDisplay(albumReleaseDateValue);
        albumReleaseDate.textContent = formattedDate;
    } else {
        albumReleaseDate.textContent = '';
    }

    const songsString = tracks.length === 1 ? '1 Song' : `${tracks.length} Songs`;
    const statsParts = [songsString, formatDuration(totalDuration)].filter(Boolean);
    albumStats.textContent = statsParts.join(', ') + '.';

    albumCopyright.textContent = legalText;

    const shouldShowAlbumDownload = state.currentCollectionIsAlbum || tracks.length > 1;
    albumHeaderDownload.classList.toggle('hidden', !shouldShowAlbumDownload);
    const wasVisible = albumDetailsView.classList.contains('visible');
    albumDetailsView.classList.add('visible');

    if (!wasVisible) {
        albumDetailsView.addEventListener('transitionend', () => setContainerHeight(downloadPage), { once: true });
    } else {
        setContainerHeight(downloadPage);
    }
    logStatus('Ready.');
}
