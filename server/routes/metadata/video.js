import { catalogResponse, videoMetadata } from '../../lib/catalog.js';
import { fixtureMode, fixtureVideoMetadata } from '../../fixture.js';

export default function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureVideoMetadata(context);
    return catalogResponse(context, (catalog, id) => videoMetadata(catalog, id), 'music-videos');
}
