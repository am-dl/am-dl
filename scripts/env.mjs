import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { isLocalHost } from '../server/lib/secure-fetch.js';

// .native gives E:\ even when the shell is in e:\. the Vite build fails with a small letter
export const root = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));

export function read(name, dir = root) {
    try {
        return readFileSync(join(dir, name), 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw error;
    }
}

export function readVars(dir = root) {
    return parseEnv(read('.dev.vars', dir));
}

const COUNTRY = /(COUNTRY\s*=\s*)['"]([^'"]*)['"]/;

export function country(dir = root) {
    return (COUNTRY.exec(read('country.js', dir))?.[2] || '').trim().toLowerCase();
}

export function setCountry(value, dir = root) {
    const file = read('country.js', dir);
    writeFileSync(join(dir, 'country.js'), file.replace(COUNTRY, (_, start) => `${start}'${value}'`));
}

export const PROVIDERS = [
    { label: 'AAC', url: 'AAC_API', token: 'AAC_TOKEN' },
    { label: 'Dolby Atmos', url: 'ATMOS_API', token: 'ATMOS_TOKEN' },
    { label: 'Music videos', url: 'MV_API', token: 'MV_TOKEN' },
];

export function isLocalAddress(value) {
    return URL.canParse(value) && isLocalHost(new URL(value).hostname);
}

export function addressProblem(value, { local = false } = {}) {
    let url;
    try { url = new URL(value); } catch { return 'This is not a full address. It should look like https://media.example.com'; }
    if (isLocalHost(url.hostname)) {
        if (!local) return 'Cloudflare cannot reach a local address. Use a public one that starts with https://';
        if (!/^https?:$/.test(url.protocol)) return 'The address must start with http:// or https://';
        return url.username || url.password || url.search ? 'Leave out logins and anything after a ?' : '';
    }
    if (url.protocol !== 'https:') return 'The address must start with https://';
    if (url.port || url.username || url.password || url.search) return 'Leave out ports, logins and anything after a ?';
    const host = url.hostname;
    if (!host.includes('.') || host.includes(':') || /^\d+(\.\d+){3}$/.test(host) ||
        /\.(localhost|local|internal|lan|home\.arpa|localdomain|test|invalid|example)$/.test(host)) {
        return 'This address does not work. Use a public one, or localhost if the service runs on this computer.';
    }
    return '';
}
