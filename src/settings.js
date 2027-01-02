import { logStatus } from './ui-helpers.js';

const singleTrackNamingInput = document.getElementById('singleTrackNaming');
const albumZipNamingInput = document.getElementById('albumZipNaming');
const singleDiscTrackNamingInput = document.getElementById('singleDiscTrackNaming');
const multiDiscTrackNamingInput = document.getElementById('multiDiscTrackNaming');
export const createMultiDiscFoldersInput = document.getElementById('createMultiDiscFolders');
const multiDiscFolderLabelContainer = document.getElementById('multiDiscFolderLabelContainer');
const multiDiscFolderLabelInput = document.getElementById('multiDiscFolderLabel');
const explicitTagFormatInput = document.getElementById('explicitTagFormat');
const doNotTagAudiosInput = document.getElementById('doNotTagAudios');
const tagAllGenresInput = document.getElementById('tagAllGenres');
const saveCoverArtInput = document.getElementById('saveCoverArt');
const saveLrcAlbumInput = document.getElementById('saveLrcAlbum');
const saveLrcSingleInput = document.getElementById('saveLrcSingle');
const embedLyricsAlbumInput = document.getElementById('embedLyricsAlbum');
const embedLyricsSingleInput = document.getElementById('embedLyricsSingle');
const embedLyricsTypeInput = document.getElementById('embedLyricsType');
const lyricsVariantInput = document.getElementById('lyricsVariant');
const saveLrcTypeInput = document.getElementById('saveLrcType');
const saveDescriptionInput = document.getElementById('saveDescription');
const saveCoverArtSingleInput = document.getElementById('saveCoverArtSingle');
const saveDescriptionSingleInput = document.getElementById('saveDescriptionSingle');
const loadAnimatedArtworkUIInput = document.getElementById('loadAnimatedArtworkUI');
const saveAnimatedArtworkSingleInput = document.getElementById('saveAnimatedArtworkSingle');
const useAlbumReleaseDateForTracksInput = document.getElementById('useAlbumReleaseDateForTracks');
const useAlbumReleaseDateForSingleInput = document.getElementById('useAlbumReleaseDateForSingle');
const originalReleaseDateTagNameInput = document.getElementById('originalReleaseDateTagName');
const releaseDateTagStyleSelect = document.getElementById('releaseDateTagStyle');
export const allPlaceholdersList = document.getElementById('all-placeholders-list');
const mvQualitySelect = document.getElementById('mvQualitySelect');
const embedMvSubtitlesInput = document.getElementById('embedMvSubtitles');
const saveMvSubtitleFileInput = document.getElementById('saveMvSubtitleFile');
const atmosRenameExtensionSelect = document.getElementById('atmosRenameExtension');

const ALL_PLACEHOLDERS = [
    '{trackName}', '{artistName}', '{albumName}', '{albumArtist}',
    '{trackNumber}', '{trackCount}', '{discNumber}', '{discCount}',
    '{year}', '{releaseDate}', '{genre}', '{composer}', '{copyright}',
    '{explicit}', '{isrc}', '{trackId}', '{upc}', '{label}'
];

const SETTINGS_STORAGE_KEY = 'am-dl-settings';
const SETTINGS_KEYS = Object.freeze([
    'singleTrackNaming', 'albumZipNaming', 'singleDiscTrackNaming', 'multiDiscTrackNaming',
    'createMultiDiscFolders', 'multiDiscFolderLabel', 'explicitTagFormat', 'saveCoverArt', 'saveCoverArtSingle', 'saveLrcAlbum', 'saveLrcSingle',
    'embedLyricsAlbum', 'embedLyricsSingle', 'embedLyricsType', 'saveLrcType', 'lyricsVariant',
    'doNotTagAudios', 'tagAllGenres', 'saveDescription', 'saveDescriptionSingle', 'useAlbumReleaseDateForTracks', 'useAlbumReleaseDateForSingle', 'originalReleaseDateTagName', 'releaseDateTagStyle', 'mvQuality', 'embedMvSubtitles', 'saveMvSubtitleFile', 'loadAnimatedArtworkUI', 'saveAnimatedArtwork', 'saveAnimatedArtworkSingle',
    'atmosRenameExtension'
]);
const SETTINGS_REQUIRED_TEMPLATE_KEYS = new Set([
    'singleTrackNaming', 'albumZipNaming', 'singleDiscTrackNaming', 'multiDiscTrackNaming'
]);
const SETTINGS_BOOLEAN_KEYS = new Set([
    'saveCoverArt', 'saveCoverArtSingle', 'saveLrcAlbum', 'saveLrcSingle', 'embedLyricsAlbum',
    'doNotTagAudios', 'tagAllGenres', 'embedLyricsSingle', 'saveDescription', 'saveDescriptionSingle', 'loadAnimatedArtworkUI', 'saveAnimatedArtwork', 'saveAnimatedArtworkSingle', 'createMultiDiscFolders',
    'embedMvSubtitles', 'saveMvSubtitleFile', 'useAlbumReleaseDateForTracks', 'useAlbumReleaseDateForSingle'
]);
const SETTINGS_ALLOWED_VALUES = {
    releaseDateTagStyle: new Set(['full', 'year']),
    embedLyricsType: new Set(['Synced', 'Unsynced', 'Syllable']),
    lyricsVariant: new Set(['original', 'pronunciation', 'translation']),
    saveLrcType: new Set(['Synced', 'Unsynced', 'Syllable', 'TTML_Synced', 'TTML_Syllable']),
    mvQuality: new Set(['1080p', '4k']),
    atmosRenameExtension: new Set(['none', 'm4v', 'mp4'])
};
const SETTINGS_DEFAULTS = Object.freeze({
    singleTrackNaming: '{artistName} - {trackName}{explicit}',
    albumZipNaming: '{albumArtist} - {albumName} ({year})',
    singleDiscTrackNaming: '{trackNumber}. {trackName}{explicit}',
    multiDiscTrackNaming: '{discNumber}-{trackNumber}. {trackName}{explicit}',
    createMultiDiscFolders: true,
    multiDiscFolderLabel: 'Disc',
    explicitTagFormat: ' [Explicit]',
    doNotTagAudios: false,
    tagAllGenres: false,
    saveCoverArt: true,
    saveCoverArtSingle: false,
    saveLrcAlbum: false,
    saveLrcSingle: false,
    embedLyricsAlbum: true,
    embedLyricsSingle: true,
    embedLyricsType: 'Unsynced',
    lyricsVariant: 'original',
    saveLrcType: 'Synced',
    saveDescription: false,
    saveDescriptionSingle: false,
    useAlbumReleaseDateForTracks: false,
    useAlbumReleaseDateForSingle: false,
    originalReleaseDateTagName: 'RELEASEDATE',
    releaseDateTagStyle: 'full',
    mvQuality: '4k',
    embedMvSubtitles: true,
    saveMvSubtitleFile: false,
    loadAnimatedArtworkUI: true,
    saveAnimatedArtwork: false,
    saveAnimatedArtworkSingle: false,
    atmosRenameExtension: 'none'
});

export let currentSettings = {};

function getDefaultSettings() {
    return { ...SETTINGS_DEFAULTS };
}

function normalizeSettings(rawSettings = {}) {
    const safeRaw = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
    const normalized = getDefaultSettings();

    SETTINGS_KEYS.forEach((key) => {
        if (!Object.prototype.hasOwnProperty.call(safeRaw, key)) return;
        const value = safeRaw[key];

        if (SETTINGS_BOOLEAN_KEYS.has(key)) {
            normalized[key] = value === true || value === false ? value : !!value;
            return;
        }

        if (Object.prototype.hasOwnProperty.call(SETTINGS_ALLOWED_VALUES, key)) {
            const normalizedValue = String(value ?? '').trim();
            if (SETTINGS_ALLOWED_VALUES[key].has(normalizedValue)) {
                normalized[key] = normalizedValue;
            }
            return;
        }

        if (value == null) return;
        normalized[key] = String(value);
    });

    SETTINGS_REQUIRED_TEMPLATE_KEYS.forEach((key) => {
        if (!String(normalized[key] || '').trim()) {
            normalized[key] = SETTINGS_DEFAULTS[key];
        }
    });

    if (!String(normalized.multiDiscFolderLabel || '').trim()) {
        normalized.multiDiscFolderLabel = SETTINGS_DEFAULTS.multiDiscFolderLabel;
    }

    if (typeof normalized.explicitTagFormat !== 'string') {
        normalized.explicitTagFormat = SETTINGS_DEFAULTS.explicitTagFormat;
    }

    normalized.originalReleaseDateTagName = fixReleaseDateTag(
        normalized.originalReleaseDateTagName
    );

    return normalized;
}

function getSettingsInputMap() {
    return {
        singleTrackNaming: singleTrackNamingInput,
        albumZipNaming: albumZipNamingInput,
        singleDiscTrackNaming: singleDiscTrackNamingInput,
        multiDiscTrackNaming: multiDiscTrackNamingInput,
        createMultiDiscFolders: createMultiDiscFoldersInput,
        multiDiscFolderLabel: multiDiscFolderLabelInput,
        explicitTagFormat: explicitTagFormatInput,
        doNotTagAudios: doNotTagAudiosInput,
        tagAllGenres: tagAllGenresInput,
        saveCoverArt: saveCoverArtInput,
        saveCoverArtSingle: saveCoverArtSingleInput,
        saveLrcAlbum: saveLrcAlbumInput,
        saveLrcSingle: saveLrcSingleInput,
        embedLyricsAlbum: embedLyricsAlbumInput,
        embedLyricsSingle: embedLyricsSingleInput,
        embedLyricsType: embedLyricsTypeInput,
        lyricsVariant: lyricsVariantInput,
        saveLrcType: saveLrcTypeInput,
        saveDescription: saveDescriptionInput,
        saveDescriptionSingle: saveDescriptionSingleInput,
        useAlbumReleaseDateForTracks: useAlbumReleaseDateForTracksInput,
        useAlbumReleaseDateForSingle: useAlbumReleaseDateForSingleInput,
        originalReleaseDateTagName: originalReleaseDateTagNameInput,
        releaseDateTagStyle: releaseDateTagStyleSelect,
        mvQuality: mvQualitySelect,
        embedMvSubtitles: embedMvSubtitlesInput,
        saveMvSubtitleFile: saveMvSubtitleFileInput,
        loadAnimatedArtworkUI: loadAnimatedArtworkUIInput,
        saveAnimatedArtwork: document.getElementById('saveAnimatedArtwork'),
        saveAnimatedArtworkSingle: saveAnimatedArtworkSingleInput,
        atmosRenameExtension: atmosRenameExtensionSelect
    };
}

export function updateDiscFolderLabel() {
    if (!multiDiscFolderLabelContainer || !createMultiDiscFoldersInput) return;
    const show = !!createMultiDiscFoldersInput.checked;
    multiDiscFolderLabelContainer.classList.toggle('is-collapsed', !show);
    multiDiscFolderLabelContainer.setAttribute('aria-hidden', show ? 'false' : 'true');
    if (multiDiscFolderLabelInput) {
        multiDiscFolderLabelInput.disabled = !show;
    }
}

function readSettingsFromUI() {
    const uiMap = getSettingsInputMap();
    const draft = {};

    SETTINGS_KEYS.forEach((key) => {
        const el = uiMap[key];
        if (!el) return;
        draft[key] = el.type === 'checkbox' ? !!el.checked : el.value;
    });

    return draft;
}

function applySettingsToUI(settings) {
    const uiMap = getSettingsInputMap();
    SETTINGS_KEYS.forEach((key) => {
        const el = uiMap[key];
        if (!el) return;
        const value = settings[key];
        if (el.type === 'checkbox') {
            el.checked = !!value;
        } else {
            el.value = value ?? '';
        }
    });
    updateDiscFolderLabel();
    window.dispatchEvent(new Event('settings-ui-updated'));
}

export function loadSettings() {
    let savedSettings = {};
    const sVal = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (sVal) {
        try {
            const parsed = JSON.parse(sVal);
            if (parsed && typeof parsed === 'object') {
                savedSettings = parsed;
            }
        } catch { }
    }

    currentSettings = normalizeSettings(savedSettings);
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(currentSettings));
    applySettingsToUI(currentSettings);

    allPlaceholdersList.innerHTML = ALL_PLACEHOLDERS
        .map((ph) => `<button type="button" class="placeholder-chip" data-placeholder="${ph}" title="Click to copy"><code>${ph}</code></button>`)
        .join('');
}

export function saveSettings() {
    currentSettings = normalizeSettings(readSettingsFromUI());
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(currentSettings));
    applySettingsToUI(currentSettings);
    logStatus('Settings saved!');
}

// not saveSettings(), it would also save changes on the Settings page that the user
// hasn't saved yet
export function changeSetting(key, value) {
    currentSettings = normalizeSettings({ ...currentSettings, [key]: value });
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(currentSettings));
    const el = getSettingsInputMap()[key];
    if (el?.type === 'checkbox') el.checked = currentSettings[key];
    else if (el) el.value = currentSettings[key];
}

export function resetSettingsToDefaults() {
    currentSettings = getDefaultSettings();
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(currentSettings));
    applySettingsToUI(currentSettings);
    logStatus('Settings reset to defaults.');
    window.toast?.info('Settings reset to defaults.');
}

export function fixReleaseDateTag(raw) {
    let name = String(raw ?? '').trim();
    const fullKeyMatch = name.match(/^----:com\.apple\.iTunes:(.+)$/i);
    if (fullKeyMatch) {
        name = String(fullKeyMatch[1] || '').trim();
    }
    name = name.replace(/[^A-Za-z0-9._-]/g, '');
    return name || SETTINGS_DEFAULTS.originalReleaseDateTagName;
}

// Apple sends every genre, often with the parent "Music" last
export function applyGenrePreference(tags) {
    const genres = tags['\xa9gen'];
    if (!currentSettings.tagAllGenres && Array.isArray(genres) && genres.length > 1) tags['\xa9gen'] = [genres[0]];
    return tags;
}
