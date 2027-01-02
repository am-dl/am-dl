import { extractTagValue, getTrackNumber, getTrackTotal, getDiscNumber, getDiscTotal } from './utils.js';
import { currentSettings } from './settings.js';

export function formatFileName(template, trackData, placeholderOverrides = null) {
    const tags = trackData.tags;
    const releaseDate = extractTagValue(tags['\xa9day']) || '';
    const year = releaseDate.split('-')[0];
    const isExplicit = tags.rtng?.[0] === 1;
    const explicitTag = isExplicit ? (currentSettings.explicitTagFormat ?? ' [E]') : '';
    const trackNumberRaw = getTrackNumber(tags);
    const trackNumberPadded = trackNumberRaw ? trackNumberRaw.padStart(2, '0') : '';
    const tagTrackId = extractTagValue(tags.cnID) || '';
    const trackId = trackData.trackId != null ? String(trackData.trackId) : (tagTrackId != null ? String(tagTrackId) : '');

    const placeholders = {
        trackName: extractTagValue(tags['\xa9nam']) || 'Unknown Track',
        artistName: extractTagValue(tags['\xa9ART']) || 'Unknown Artist',
        albumName: extractTagValue(tags['\xa9alb']) || 'Unknown Album',
        albumArtist: extractTagValue(tags.aART) || extractTagValue(tags['\xa9ART']) || 'Unknown Artist',
        trackNumber: trackNumberPadded,
        trackCount: getTrackTotal(tags),
        discNumber: getDiscNumber(tags),
        discCount: getDiscTotal(tags),
        year: year,
        releaseDate: releaseDate,
        genre: extractTagValue(tags['\xa9gen']) || '',
        composer: extractTagValue(tags['\xa9wrt']) || '',
        copyright: extractTagValue(tags.copyright) || '',
        explicit: explicitTag,
        isrc: extractTagValue(tags['----:com.apple.iTunes:ISRC']) || '',
        trackId: trackId,
        upc: extractTagValue(tags['----:com.apple.iTunes:UPC']) || '',
        label: extractTagValue(tags.label) || '',
    };
    if (placeholderOverrides && typeof placeholderOverrides === 'object') {
        Object.assign(placeholders, placeholderOverrides);
    }
    // a function, because "$$" in a title turned into "$" as a replacement string
    // one pass, so a title like "{artistName}" isn't filled in again
    const fileName = String(template).replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(placeholders, key) ? placeholders[key] || '' : match);
    return fileName.replace(/\s\s+/g, ' ').replace(/[\\/:*?"<>|]/g, '_').replace(/_{2,}/g, '_').trim();
}

export function getFinalTrackFileName(trackData, allTracks, forceAlbumMode = false) {
    const isAlbum = forceAlbumMode || allTracks.length > 1;
    let template;
    if (isAlbum) {
        const discNumbers = new Set(allTracks.map(t => getDiscNumber(t.tags)).filter(Boolean));
        const isMultiDisc = discNumbers.size > 1;
        template = isMultiDisc ? currentSettings.multiDiscTrackNaming : currentSettings.singleDiscTrackNaming;
    } else {
        template = currentSettings.singleTrackNaming;
    }
    return formatFileName(template, trackData);
}

export function formatAlbumZipName(template, trackData) {
    const albumReleaseDate = String(trackData?.albumReleaseDate || '').trim();
    const placeholderOverrides = { isrc: '' };
    if (albumReleaseDate) {
        placeholderOverrides.releaseDate = albumReleaseDate;
        placeholderOverrides.year = albumReleaseDate.split('-')[0] || '';
    }
    return formatFileName(template, trackData, placeholderOverrides);
}

export function safeFolderName(value, fallback = 'Disc') {
    const safe = String(value || fallback)
        .replace(/\s\s+/g, ' ')
        .replace(/[\\/:*?"<>|]/g, '_')
        .replace(/_{2,}/g, '_')
        .trim();
    return safe || fallback;
}

export function atmosFileName(fileName) {
    const ext = currentSettings.atmosRenameExtension;
    return ext === 'm4v' || ext === 'mp4' ? fileName.replace(/\.m4a$/i, `.${ext}`) : fileName;
}
