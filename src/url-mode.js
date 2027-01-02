import { updateHeight } from './page.js';

const urlInput = document.getElementById('urlInput');
const urlModeChip = document.getElementById('urlModeChip');
const urlModeTrigger = document.getElementById('urlModeTrigger');
const urlModeMenu = document.getElementById('urlModeMenu');
const urlModeOptions = Array.from(document.querySelectorAll('.url-mode-option'));
const downloadPage = document.getElementById('download-page');

export function normalizeBackendMode(value) {
    if (value === 'atmos' || value === 'binaural' || value === 'downmix') return value;
    return 'off';
}

const URL_MODE_LABELS = {
    off: 'Off (AAC)',
    atmos: '-atmos',
    binaural: '-b',
    downmix: '-d'
};

function setUrlModeMenuOpenState(isOpen) {
    if (!urlModeMenu || !urlModeTrigger) return;
    urlModeMenu.classList.toggle('hidden', !isOpen);
    urlModeTrigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (urlModeChip) {
        urlModeChip.classList.toggle('is-open', isOpen);
    }
    if (isOpen && urlModeChip) {
        const rect = urlModeChip.getBoundingClientRect();
        const pageZoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
        urlModeMenu.style.top = `${rect.bottom / pageZoom + 6}px`;
        urlModeMenu.style.left = `${rect.left / pageZoom}px`;
    }
}

export function isUrlModeMenuOpen() {
    return !!urlModeMenu && !urlModeMenu.classList.contains('hidden');
}

export function closeUrlModeMenu() {
    setUrlModeMenuOpenState(false);
}

export function openUrlModeMenu() {
    setUrlModeMenuOpenState(true);
}

export function toggleUrlModeMenu() {
    setUrlModeMenuOpenState(!isUrlModeMenuOpen());
}

export function syncUrlModeMenuUI() {
    const selectedMode = normalizeBackendMode(urlModeChip?.dataset.mode);
    if (urlModeTrigger) {
        urlModeTrigger.textContent = URL_MODE_LABELS[selectedMode] || URL_MODE_LABELS.off;
        urlModeTrigger.setAttribute('data-mode', selectedMode);
    }
    for (const option of urlModeOptions) {
        const optionMode = normalizeBackendMode(option.dataset.mode);
        const isSelected = optionMode === selectedMode;
        option.classList.toggle('is-active', isSelected);
        option.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    }
}

export function isUrlModeChipVisible() {
    return !!urlModeChip && !urlModeChip.classList.contains('is-hidden');
}

export function showUrlModeChip() {
    if (!urlModeChip) return;
    urlModeChip.classList.remove('is-hidden');
}

export function hideUrlModeChip() {
    if (!urlModeChip) return;
    urlModeChip.classList.add('is-hidden');
    closeUrlModeMenu();
}

export function clearUrlModeChip() {
    setSelectedBackendMode('off');
    hideUrlModeChip();
}

export function splitModePrefix(value) {
    const raw = String(value || '');
    const flagRegex = /^\s*-(atmos|binaural|b|downmix|d)\b\s*/i;
    let remaining = raw;
    let matchedMode = null;
    let consumedLength = 0;

    while (true) {
        const match = remaining.match(flagRegex);
        if (!match) break;

        const rawFlag = String(match[1] || '').toLowerCase();
        if (matchedMode === null) {
            const modeMap = {
                'b': 'binaural',
                'd': 'downmix',
                'binaural': 'binaural',
                'downmix': 'downmix'
            };
            matchedMode = modeMap[rawFlag] || rawFlag;
        }

        consumedLength += match[0].length;
        remaining = remaining.slice(match[0].length);
    }

    return {
        hasModePrefix: matchedMode !== null,
        mode: matchedMode !== null ? normalizeBackendMode(matchedMode) : 'off',
        urlText: remaining,
        consumedLength
    };
}

export function moveModeToChip() {
    if (!urlInput) return false;
    const sourceValue = String(urlInput.value || '');
    const parsed = splitModePrefix(sourceValue);

    if (!parsed.hasModePrefix) return false;

    const prevStart = Number.isFinite(urlInput.selectionStart) ? urlInput.selectionStart : sourceValue.length;
    const prevEnd = Number.isFinite(urlInput.selectionEnd) ? urlInput.selectionEnd : sourceValue.length;

    if (parsed.hasModePrefix) {
        showUrlModeChip();
        setSelectedBackendMode(parsed.mode);
    }
    urlInput.value = parsed.urlText;

    const adjustCursor = (cursor) => Math.max(0, cursor - parsed.consumedLength);
    const nextStart = adjustCursor(prevStart);
    const nextEnd = adjustCursor(prevEnd);
    try {
        urlInput.setSelectionRange(nextStart, nextEnd);
    } catch { }
    return true;
}

export function getSelectedBackendMode() {
    return normalizeBackendMode(urlModeChip?.dataset.mode);
}

export function setSelectedBackendMode(mode, { silent = false } = {}) {
    const normalizedMode = normalizeBackendMode(mode);
    if (urlModeChip) {
        urlModeChip.dataset.mode = normalizedMode;
    }
    syncUrlModeMenuUI();
    if (!silent) {
        updateHeight(downloadPage);
    }
}
