import { catalogGet } from './catalog.js';
import { normalizeLyricsVariant, lyricLocalizationParams, selectLyricTtml } from './variant.js';

export function readLyricsOptions(params) {
  return {
    allowUnsyncedLyricsFallback: params.get('unsynced') === '1',
    fetchSyllable: params.get('syllable') === '1',
    lyricsVariant: normalizeLyricsVariant(params.get('variant'))
  };
}

function formatLrcTimestamp(timeStr) {
  if (!timeStr) return null;
  let totalSeconds = 0;
  const parts = timeStr.split(':');
  try {
    if (parts.length === 3) {
      totalSeconds = parseInt(parts[0], 10) * 3600 + parseInt(parts[1], 10) * 60 + parseFloat(parts[2]);
    } else if (parts.length === 2) {
      totalSeconds = parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
    } else if (parts.length === 1) {
      totalSeconds = parseFloat(parts[0]);
    } else {
      return null;
    }
  } catch {
    return null;
  }
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
}

function formatSyllableTimestamp(timeStr) {
  const ts = formatLrcTimestamp(timeStr);
  return ts ? `<${ts.substring(1, ts.length - 1)}>` : null;
}

export function convertTtmlToLrc(ttml) {
  if (!ttml) return null;
  const lines = [];

  const pRegex = /<p\s+([^>]*)>([\s\S]*?)<\/p>/gi;
  let pMatch;
  while ((pMatch = pRegex.exec(ttml)) !== null) {
    const attrsRaw = pMatch[1];
    const content = pMatch[2];

    const beginMatch = attrsRaw.match(/begin="([^"]+)"/);
    if (!beginMatch) continue;

    const lrcTimestamp = formatLrcTimestamp(beginMatch[1]);
    if (!lrcTimestamp) continue;

    const text = decodeLyricsEntities(content.replace(/<[^>]+>/g, '').trim());

    const textLines = text.split('\n').map(s => s.trim());
    for (const line of textLines) {
      if (line) lines.push(`${lrcTimestamp}${line}`);
    }
  }

  return lines.length > 0 ? lines.join('\n') : null;
}

export function convertSyllableTtmlToLrc(ttml) {
  if (!ttml) return null;
  const lines = [];
  let hasAnySyllables = false;

  const divRegex = /<div[^>]*>([\s\S]*?)<\/div>/gi;
  let divMatch;
  while ((divMatch = divRegex.exec(ttml)) !== null) {
    const pRegex = /<p\s+([^>]*)>([\s\S]*?)<\/p>/gi;
    let pMatch;
    while ((pMatch = pRegex.exec(divMatch[1])) !== null) {
      const pAttrsRaw = pMatch[1];
      const pContent = pMatch[2];

      const pBeginMatch = pAttrsRaw.match(/begin="([^"]+)"/);
      if (!pBeginMatch) continue;

      const spanRegex = /(<span\s+[^>]*>[\s\S]*?<\/span>)|([^<]+)/gi;
      let spanMatch;
      const syllables = [];
      let lastSpanEnd = '';
      let isFirstWord = true;
      let sharedTimestampLrc = '';
      let pBeginTimeLrc = formatLrcTimestamp(pBeginMatch[1]);

      while ((spanMatch = spanRegex.exec(pContent)) !== null) {
        if (spanMatch[2]) {
          const textData = decodeLyricsEntities(spanMatch[2]);
          if (textData.trim() === '' && textData.includes(' ')) {
            if (!isFirstWord) syllables.push(' ');
          }
        } else if (spanMatch[1]) {
          const spanTag = spanMatch[1];
          const spanBeginMatch = spanTag.match(/begin="([^"]+)"/);
          const spanEndMatch = spanTag.match(/end="([^"]+)"/);
          const spanText = decodeLyricsEntities(spanTag.replace(/<[^>]+>/g, ''));

          if (spanBeginMatch) {
            const tsLrc = formatLrcTimestamp(spanBeginMatch[1]);
            const tsSyl = formatSyllableTimestamp(spanBeginMatch[1]);
            if (tsSyl) {
              syllables.push(`${tsSyl}${spanText}`);
              hasAnySyllables = true;
              if (isFirstWord) {
                sharedTimestampLrc = tsLrc;
                isFirstWord = false;
              }
            }
          } else {
            syllables.push(spanText);
          }
          if (spanEndMatch) {
            lastSpanEnd = formatSyllableTimestamp(spanEndMatch[1]) || '';
          }
        }
      }

      const joinedSyllables = syllables.join('');
      lines.push(`${sharedTimestampLrc || pBeginTimeLrc}${joinedSyllables}${lastSpanEnd}`);
    }
  }

  return hasAnySyllables && lines.length > 0 ? lines.join('\n') : null;
}

function decodeLyricsEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#10;/g, '\n')
    .replace(/&#13;/g, '');
}

function normalizeLyricsText(text) {
  if (typeof text !== 'string') return null;
  const normalized = decodeLyricsEntities(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  return normalized || null;
}

function convertTtmlToUnsyncedText(ttml) {
  if (!ttml) return null;
  const lines = [];
  const paragraphRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let match;
  while ((match = paragraphRegex.exec(ttml)) !== null) {
    const rawParagraph = match[1]
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    const paragraph = normalizeLyricsText(rawParagraph);
    if (!paragraph) continue;
    lines.push(...paragraph.split('\n').filter(Boolean));
  }
  if (lines.length > 0) return lines.join('\n');

  const fallbackText = ttml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return normalizeLyricsText(fallbackText);
}

function extractUnsyncedLyrics(attributes) {
  if (!attributes) return null;

  const directTextKeys = [
    'text',
    'lyrics',
    'plainLyrics',
    'unsyncedLyrics',
    'displayText'
  ];
  for (const key of directTextKeys) {
    const normalized = normalizeLyricsText(attributes[key]);
    if (normalized) return normalized;
  }

  if (Array.isArray(attributes.lines)) {
    const lineParts = attributes.lines
      .map(line => {
        if (typeof line === 'string') return normalizeLyricsText(line);
        if (line && typeof line.text === 'string') return normalizeLyricsText(line.text);
        if (line && typeof line.string === 'string') return normalizeLyricsText(line.string);
        return null;
      })
      .filter(Boolean);
    if (lineParts.length > 0) return lineParts.join('\n');
  }

  return convertTtmlToUnsyncedText(attributes.ttml);
}

// Apple may send no lyrics when the MEDIA_USER_TOKEN account is from another
// country than the site. that looks the same here as a song without lyrics
async function loadLyrics(context, trackId, attributes, options) {
  const { allowUnsyncedLyricsFallback, fetchSyllable, lyricsVariant } = options;
  const result = {
    lrcContent: null,
    syllableLrcContent: null,
    syncedTtmlContent: null,
    syllableTtmlContent: null,
    syncedLyricsMissing: false,
    usedUnsyncedLyricsFallback: false
  };

  const loadStandardLyrics = async () => {
    if (!attributes?.hasLyrics) return;
    const lyrics = await catalogGet(context, `songs/${trackId}/lyrics`, { optional: true }).catch(() => null);
    const lyricsAttributes = lyrics?.attributes || {};
    const ttml = selectLyricTtml(lyricsAttributes.ttml);
    if (ttml) {
      result.lrcContent = convertTtmlToLrc(ttml);
      result.syncedTtmlContent = ttml;
    }
    if (!result.lrcContent) {
      const unsynced = extractUnsyncedLyrics(lyricsAttributes);
      if (unsynced) {
        result.syncedLyricsMissing = true;
        if (allowUnsyncedLyricsFallback) {
          result.lrcContent = unsynced;
          result.usedUnsyncedLyricsFallback = true;
        }
      }
    }
  };

  if (lyricsVariant === 'original') await loadStandardLyrics();

  if ((attributes?.hasTimeSyncedLyrics && fetchSyllable) || (attributes?.hasLyrics && lyricsVariant !== 'original')) {
    const params = new URLSearchParams(lyricLocalizationParams(lyricsVariant));
    const syllable = await catalogGet(context, `songs/${trackId}/syllable-lyrics?${params}`, { optional: true }).catch(() => null);
    const syllableAttributes = syllable?.attributes || {};
    const ttml = selectLyricTtml(syllableAttributes.ttmlLocalizations || syllableAttributes.ttml, lyricsVariant);
    if (ttml) {
      if (lyricsVariant !== 'original') {
        result.lrcContent = convertTtmlToLrc(ttml);
        result.syncedTtmlContent = ttml;
      }
      result.syllableLrcContent = convertSyllableTtmlToLrc(ttml);
      result.syllableTtmlContent = ttml;
    }
  }
  if (lyricsVariant !== 'original' && !result.lrcContent) await loadStandardLyrics();

  result.syllableLyricsMissing = !!fetchSyllable && !result.syllableLrcContent;
  return result;
}

export async function lyricsMetadata(context, songId, lyricsOptions) {
  const song = await catalogGet(context, `songs/${songId}`);
  return loadLyrics(context, songId, song.attributes, lyricsOptions);
}
