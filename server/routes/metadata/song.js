import { catalogResponse, songMetadata } from '../../lib/catalog.js';
import { fixtureMode, fixtureSongMetadata } from '../../fixture.js';

export default function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureSongMetadata(context);
    return catalogResponse(context, (catalog, id) => songMetadata(catalog, id), 'songs');
}
