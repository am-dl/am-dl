import { normalizeAtmosFailure as normalizePublicFailure } from '../../src/errors/atmos.js';
import { configuredStorefront } from './storefront.js';

export function normalizeAtmosFailure(payload, status = 0, env = null) {
    const failure = normalizePublicFailure(payload, status);
    // the provider's account can be on another storefront, which isn't the site's region
    if (failure.code === 'REGION_UNAVAILABLE' && failure.region !== configuredStorefront(env)) {
        return normalizePublicFailure(null, status);
    }
    return failure;
}

export function trimSlash(url) {
    return String(url || '').replace(/\/+$/, '');
}

export function stripTokenValue(raw) {
    return String(raw || '').trim().replace(/^"+|"+$/g, '').trim();
}

export function getAtmosApiUrl(env) {
    return trimSlash(env?.ATMOS_API || '');
}

export function getAtmosToken(env) {
    return stripTokenValue(
        env?.ATMOS_TOKEN
    );
}

export function buildAtmosAuthHeaders(env) {
    const token = getAtmosToken(env);
    const headers = { Accept: 'application/json' };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    return headers;
}

export function atmosUpstreamFailure(status = 500) {
    return Response.json(normalizeAtmosFailure(null, status), { status });
}

export async function readUpstreamBody(response) {
    try {
        return await response.text();
    } catch {
        return '';
    }
}
