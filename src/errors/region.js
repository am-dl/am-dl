// only when the server says REGION_UNAVAILABLE. a 403 or error text can mean other things
export function normalizeRegionFailure(value) {
    if (value?.code !== 'REGION_UNAVAILABLE') return null;
    if (typeof value.region !== 'string' || !/^[a-z]{2}$/i.test(value.region)) return null;
    return {
        code: 'REGION_UNAVAILABLE',
        region: value.region.toLowerCase(),
        error: `Selected content is not available to download in the site's region: ${value.region.toUpperCase()}.`
    };
}

export class RegionUnavailableError extends Error {
    constructor(payload) {
        const failure = normalizeRegionFailure(payload);
        super(failure?.error || 'Could not confirm content availability. Please try again.');
        this.name = 'RegionUnavailableError';
        if (failure) Object.assign(this, failure);
    }
}

export function regionAlbumSummary(succeeded, failures) {
    const regional = failures.filter(track => track.code === 'REGION_UNAVAILABLE');
    const region = regional.find(track => /^[a-z]{2}$/i.test(track.region || ''))?.region;
    const other = failures.length - regional.length;
    return [
        `${succeeded} tracks completed`,
        regional.length ? `${regional.length} unavailable in the site's region${region ? ': ' + region.toUpperCase() : ''}` : '',
        other ? `${other} failed` : ''
    ].filter(Boolean).join('; ') + '.';
}
