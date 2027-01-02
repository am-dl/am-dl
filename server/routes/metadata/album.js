import { catalogResponse, albumMetadata } from '../../lib/catalog.js';
import { fixtureMode, fixtureAlbumMetadata } from '../../fixture.js';

export default function onRequestGet(context) {
    if (fixtureMode(context.env)) return fixtureAlbumMetadata(context);
    return catalogResponse(context, (catalog, id) => albumMetadata(catalog, id), 'albums');
}
