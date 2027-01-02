import { MP4, MP4Cover, MP4FreeForm } from 'mp4processor';

const LRC_TIMESTAMP_REGEX = /\[\d{2}:\d{2}\.\d{2,3}\]/g;

export function stripLrcTimestamps(lrcText) {
    if (!lrcText) return '';
    return lrcText.replace(LRC_TIMESTAMP_REGEX, '').trim();
}

const TAGS = [
    '\xa9nam', '\xa9ART', 'aART', '\xa9alb', '\xa9wrt', '\xa9gen', '\xa9day', 'trkn', 'disk', 'cpil',
    'covr', '\xa9lyr', 'rtng', 'stik', 'cnID', 'plID', 'cmID', 'geID', 'sonm', 'soal', 'soar',
    '----:com.apple.iTunes:ISRC', '----:com.apple.iTunes:UPC'
];

export function tagAudio(cleanBuffer, { baseTags, trackData, settings: currentSettings, isAlbumDownload, coverArray }, parsedAudio = null) {
    try {
        if (currentSettings.doNotTagAudios) return { blob: new Blob([cleanBuffer], {type:'audio/mp4'}) };
        const audio = parsedAudio || new MP4(cleanBuffer);
        audio.tags = {};
        for (const key of [...TAGS, currentSettings.originalReleaseDateTag]) {
            const value = baseTags[key];
            if (value == null) continue;
            if (key.startsWith('----')) {
                if (Array.isArray(value) && value.length > 0) {
                    audio.tags[key] = [new MP4FreeForm(String(value[0]), 1)];
                }
            } else if (key === 'cpil') {
                const rawValue = (Array.isArray(value) && value.length > 0) ? value[0] : value;
                if (typeof rawValue === 'string') {
                    audio.tags[key] = ['1', 'true', 'yes', 'y', 'on'].includes(rawValue.trim().toLowerCase());
                } else {
                    audio.tags[key] = !!rawValue;
                }
            } else {
                audio.tags[key] = Array.isArray(value) ? value : [value];
            }
        }

        const shouldEmbedLyrics = (trackData.lrcContent || trackData.syllableLrcContent) && (isAlbumDownload ? currentSettings.embedLyricsAlbum : currentSettings.embedLyricsSingle);
        if (shouldEmbedLyrics) {
            let lyricsToEmbed = null;
            if (currentSettings.embedLyricsType === 'Syllable') {
                lyricsToEmbed = trackData.syllableLrcContent || trackData.lrcContent;
            } else if (currentSettings.embedLyricsType === 'Unsynced') {
                lyricsToEmbed = stripLrcTimestamps(trackData.lrcContent || '');
            } else {
                lyricsToEmbed = trackData.lrcContent;
            }
            if (lyricsToEmbed) audio.tags['\xa9lyr'] = [lyricsToEmbed];
        }

        if (coverArray && coverArray.length > 0) {
            const formatType = (coverArray[0] === 0xFF && coverArray[1] === 0xD8 && coverArray[2] === 0xFF) ? MP4Cover.FORMAT_JPEG : MP4Cover.FORMAT_PNG;
            audio.tags['covr'] = [new MP4Cover(coverArray, formatType)];
        }

        const taggedBuffer = audio.save();
        return { blob: new Blob([taggedBuffer], { type: 'audio/mp4' }) };

    } catch {
        return { blob: new Blob([cleanBuffer], { type: 'audio/mp4' }), taggingFailed: true };
    }
}
