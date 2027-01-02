import { artworkMetadata, catalogResponse } from '../lib/catalog.js';
import { fixtureMode, fixtureArtwork } from '../fixture.js';

export default function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureArtwork(context);
    return catalogResponse(context, (catalog, id, params) => artworkMetadata(catalog, params.get('kind'), id));
}
