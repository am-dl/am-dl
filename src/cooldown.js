import { logStatus, updateProgress } from './ui-helpers.js';
import { state } from './state.js';
import { setAlbumInteractionsEnabled } from './album.js';
import { setBusy } from './progress.js';

const fetchButton = document.getElementById('fetch-button');
const cancelButton = document.getElementById('cancel-button');
const enhancedProgressContainer = document.getElementById('enhanced-progress-container');

const DOWNLOAD_COOLDOWN_UNTIL_KEY = 'download_cooldown_until';
const DOWNLOAD_COOLDOWN_TYPE_KEY = 'download_cooldown_type';
export const SINGLE_TRACK_COOLDOWN_SEC = 7;
export const ALBUM_COOLDOWN_SEC = 30;

export function cooldownLeftMs() {
    const until = parseInt(localStorage.getItem(DOWNLOAD_COOLDOWN_UNTIL_KEY) || '0', 10);
    if (!Number.isFinite(until) || until <= 0) return 0;
    return Math.max(0, until - Date.now());
}

function setDownloadCooldown(seconds, type) {
    localStorage.setItem(DOWNLOAD_COOLDOWN_UNTIL_KEY, String(Date.now() + seconds * 1000));
    localStorage.setItem(DOWNLOAD_COOLDOWN_TYPE_KEY, type);
}

function clearDownloadCooldown() {
    localStorage.removeItem(DOWNLOAD_COOLDOWN_UNTIL_KEY);
    localStorage.removeItem(DOWNLOAD_COOLDOWN_TYPE_KEY);
}

function getDownloadCooldownMessage(type, seconds) {
    if (type === 'album') {
        return `You can continue getting the next album after ${seconds} seconds`;
    }
    return `Next archive in ${seconds}s...`;
}

export async function enforceDownloadCooldown(explicitMessageFn = null) {
    let remainingMs = cooldownLeftMs();
    if (remainingMs <= 0) {
        clearDownloadCooldown();
        return;
    }

    const cooldownType = localStorage.getItem(DOWNLOAD_COOLDOWN_TYPE_KEY) || 'single';
    const messageFn = explicitMessageFn || ((seconds) => getDownloadCooldownMessage(cooldownType, seconds));
    const wasActive = state.isDownloadActive;

    state.isDownloadActive = true;
    fetchButton.disabled = true;
    setAlbumInteractionsEnabled(false);
    cancelButton.classList.remove('hidden');
    enhancedProgressContainer.classList.remove('hidden');

    try {
        while (remainingMs > 0) {
            if (state.downloadAbortController.signal.aborted) {
                clearDownloadCooldown();
                break;
            }
            const seconds = Math.ceil(remainingMs / 1000);
            const message = messageFn(seconds);
            updateProgress(100, message);
            logStatus(message);
            await new Promise(r => setTimeout(r, 1000));
            remainingMs = cooldownLeftMs();
        }
        if (remainingMs <= 0) {
            clearDownloadCooldown();
            updateProgress(100, 'Ready');
            logStatus('Ready');
        }
    } finally {
        if (!wasActive) {
            setBusy(false);
        }
    }
}

export async function waitForActiveDownloadCooldown() {
    if (cooldownLeftMs() <= 0) {
        clearDownloadCooldown();
        return;
    }
    await enforceDownloadCooldown();
}

export async function runPostDownloadCooldown(seconds, type) {
    setDownloadCooldown(seconds, type);
    await enforceDownloadCooldown((remainingSeconds) => getDownloadCooldownMessage(type, remainingSeconds));
}
