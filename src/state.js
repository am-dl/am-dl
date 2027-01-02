export const state = {
    fetchedTracks: [],
    currentAlbumUrl: null,
    currentAlbumEditorialNotes: null,
    downloadAbortController: new AbortController(),
    isDownloadActive: false,
    currentCollectionIsAlbum: false,
};
