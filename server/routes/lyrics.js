import { catalogResponse } from '../lib/catalog.js';
import { lyricsMetadata, readLyricsOptions } from '../lib/lyrics.js';
import { fixtureMode, fixtureLyrics } from '../fixture.js';

export default function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureLyrics();
    return catalogResponse(context, (catalog, id, params) => lyricsMetadata(catalog, id, readLyricsOptions(params)));
}
