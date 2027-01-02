import { normalizeRegionFailure } from './region.js';
// a plain 400/404 can mean anything, not just "no Atmos" or "wrong region"
const MESSAGES = Object.freeze({
    ATMOS_UNAVAILABLE: 'Dolby Atmos is not available for this track.',
    FORMAT_UNAVAILABLE: 'The selected format is not available for this track.',
    INVALID_REQUEST: 'Please select a valid track and format.',
    RATE_LIMITED: 'Please wait before trying again.',
    PREPARATION_FAILED: 'Could not prepare this track. Please try again.'
});

export function normalizeAtmosFailure(payload, status = 0) {
    const source = payload?.detail && typeof payload.detail === 'object' ? payload.detail : payload;
    const regional = normalizeRegionFailure(source);
    if (regional) return regional;
    const code = Object.hasOwn(MESSAGES, source?.code) ? source.code
        : status === 429 ? 'RATE_LIMITED' : 'PREPARATION_FAILED';
    const failure = { code, error: MESSAGES[code] };
    if (code === 'ATMOS_UNAVAILABLE' || code === 'FORMAT_UNAVAILABLE') {
        if (['atmos', 'aac-binaural', 'aac-downmix'].includes(source?.codec)) failure.codec = source.codec;
        if (typeof source?.region === 'string' && /^[a-z]{2}$/i.test(source.region)) failure.region = source.region.toLowerCase();
    }
    return failure;
}

export class AtmosDownloadError extends Error {
    constructor(payload, status = 0) {
        const failure = normalizeAtmosFailure(payload, status);
        let message = failure.error;
        if (failure.region && failure.code !== 'REGION_UNAVAILABLE') message = message.replace(/\.$/, '') + ' in region: ' + failure.region.toUpperCase() + '.';
        super(message);
        this.name = 'AtmosDownloadError';
        this.code = failure.code;
        this.region = failure.region;
    }
}

export function summarizeAtmosAlbum(succeeded, failures) {
    const missing = failures.filter(track => track.code === 'ATMOS_UNAVAILABLE').length;
    const regional = failures.filter(track => track.code === 'REGION_UNAVAILABLE').length;
    const other = failures.length - missing - regional;
    return [succeeded + ' tracks completed', missing ? missing + ' without an available Atmos version' : '', regional ? regional + ' unavailable in the site\'s region' : '', other ? other + ' failed' : ''].filter(Boolean).join('; ') + '.';
}
