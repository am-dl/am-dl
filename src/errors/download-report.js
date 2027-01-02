import { buildLink, readLink } from '../links.js';
import { withAvailabilityHint } from './availability-hint.js';
import { SERVER_BUSY_ERROR } from './server-busy.js';
import { MV_NOT_STREAMABLE_ERROR } from './mv-streamable.js';
import { FFMPEG_ERROR } from '../processing/ffmpeg.js';

const LABELS = ['Metadata', 'Preparation', 'Audio transfer', 'Video transfer'];
const MODES = new Map([
    ['aac', 'AAC'], ['atmos', 'Dolby Atmos'],
    ['binaural', 'Binaural'], ['downmix', 'Downmix'], ['mv', 'Music video']
]);
// people share these reports, so only messages listed here get copied.
// any other message shows up as the generic one
const MESSAGES = new Set([
    SERVER_BUSY_ERROR, MV_NOT_STREAMABLE_ERROR, FFMPEG_ERROR,
    'Failed to fetch metadata', 'Track Unavailable', 'Preparation Failed', 'Song Not Available/Restricted',
    'Archiving Failed', 'Unable to process this audio. Please try again.',
    'Unable to download this audio. Please try again.', 'Unable to archive this audio. Please try again.',
    'Unable to create this album download. Please try again.',
    'Could not confirm content availability. Please try again.',
    'Dolby Atmos is not available for this track.', 'The selected format is not available for this track.',
    'Please select a valid track and format.', 'Please wait before trying again.',
    'Could not prepare this track. Please try again.',
    'Unable to prepare this video. Please try again.', 'Video unavailable in this region.',
    'Unable to process this video. Please try again.',
    'Unable to process this video. Check available storage and try again.',
    'Unable to start video processing. Please try again.',
    'Unable to load video processing. Please try again.', 'A video is already processing.',
    'A video is processing in another tab. Please wait.', 'Not enough browser storage for this video.',
    'This browser cannot save large videos. Try a current browser with available storage.'
]);

export function reportErrorMessage(message, fallback = 'Unable to process this audio. Please try again.') {
    if ([...MESSAGES].some(value => withAvailabilityHint(value) === message)) return message;
    const regional = typeof message === 'string' && (
        /^Selected content is not available to download in the site's region: [A-Z]{2}\.$/.test(message) ||
        /^(?:Dolby Atmos is not available for this track|The selected format is not available for this track) in region: [A-Z]{2}\.$/.test(message));
    return withAvailabilityHint(MESSAGES.has(message) || regional ? message : MESSAGES.has(fallback) ? fallback : 'Unable to process this audio. Please try again.');
}

export function publicMusicLink(value) {
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.port || url.username || url.password ||
            url.searchParams.getAll('i').length > 1) return 'Unknown';
        const link = readLink(value);
        return link?.storefront ? buildLink(link.kind, link.id, link.storefront) : 'Unknown';
    } catch { return 'Unknown'; }
}

export function reportBrowserInfo(nav = globalThis.navigator) {
    const ua = typeof nav?.userAgent === 'string' ? nav.userAgent.slice(0, 4096) : '';
    let browser = 'Unknown';
    const brands = nav?.userAgentData?.brands;
    for (const name of ['Microsoft Edge', 'Opera', 'Samsung Internet', 'Google Chrome', 'Chromium']) {
        const brand = Array.isArray(brands) && brands.find(item => item?.brand === name && /^\d{1,3}$/.test(item.version));
        if (brand) { browser = `${name === 'Google Chrome' ? 'Chrome' : name} ${brand.version}`; break; }
    }
    if (browser === 'Unknown') {
        for (const [name, pattern] of [['Edge', /(?:Edg|EdgA|EdgiOS)\/(\d{1,3})\b/], ['Opera', /(?:OPR|OPiOS)\/(\d{1,3})\b/],
            ['Samsung Internet', /SamsungBrowser\/(\d{1,3})\b/], ['Firefox', /(?:Firefox|FxiOS)\/(\d{1,3})\b/],
            ['Chrome', /(?:Chrome|CriOS)\/(\d{1,3})\b/], ['Safari', /Version\/(\d{1,3})\b.*Safari\//]]) {
            const match = pattern.exec(ua);
            if (match) { browser = `${name} ${match[1]}`; break; }
        }
    }
    const platformHint = nav?.userAgentData?.platform;
    let platform = ['Windows', 'Android', 'macOS', 'iOS', 'Linux', 'Chrome OS'].includes(platformHint) ? platformHint : 'Unknown';
    if (platform === 'Unknown') {
        for (const [name, pattern] of [['iOS', /iPhone|iPad|iPod/], ['Android', /Android/], ['Chrome OS', /CrOS/],
            ['Windows', /Windows/], ['macOS', /Macintosh|Mac OS X/], ['Linux', /Linux/]]) {
            if (pattern.test(ua)) { platform = name; break; }
        }
    }
    return { browser, platform };
}

export function createDownloadReport(link, { build = 'Unknown', mode, navigator: nav = globalThis.navigator, onFailure = () => {} } = {}) {
    const info = reportBrowserInfo(nav);
    const version = /^\d+\.\d+\.\d+$/.test(build) ? build : 'Unknown';
    const format = MODES.get(mode) || 'Unknown';
    const scopes = new Map();
    let cancelled = false;
    const context = value => {
        const link = publicMusicLink(value);
        if (scopes.has(link)) return scopes.get(link);
        const statuses = new Map();
        let failure = null;
        let saved = false;
        const scope = {
            link,
            record(label, status) {
                if (!LABELS.includes(label)) return;
                const value = Number.isInteger(status) && status >= 100 && status <= 599 ? status
                    : status === 'No response' ? status : 'Unknown';
                if (!statuses.has(label)) statuses.set(label, new Set());
                statuses.get(label).add(value);
                if (scope !== root) root.record(label, value);
            },
            fetch(label, fetcher) {
                return async (...args) => {
                    try {
                        const response = await fetcher(...args);
                        scope.record(label, response.status);
                        return response;
                    } catch (error) {
                        scope.record(label, 'No response');
                        throw error;
                    }
                };
            },
            inherit(source) {
                for (const [label, values] of source?.snapshot?.() || []) for (const value of values) scope.record(label, value);
                return scope;
            },
            snapshot: () => [...statuses].map(([label, values]) => [label, [...values]]),
            saved: () => { saved = true; },
            fail(message) {
                if (!cancelled && !saved && !failure) {
                    failure = { error: reportErrorMessage(message), statuses: scope.snapshot() };
                    onFailure(report);
                }
            },
            failure: () => failure
        };
        scopes.set(link, scope);
        return scope;
    };
    const root = context(link);
    const report = {
        ...root,
        cancel: () => { cancelled = true; },
        track: context,
        group(links) {
            const targets = [...new Set(links.map(context))];
            return { fetch(label, fetcher) {
                return async (...args) => {
                    try {
                        const response = await fetcher(...args);
                        for (const target of targets) target.record(label, response.status);
                        return response;
                    } catch (error) {
                        for (const target of targets) target.record(label, 'No response');
                        throw error;
                    }
                };
            } };
        },
        format() {
            const entries = [...scopes.values()].filter(scope => scope.failure());
            if (!entries.length) return '';
            const lines = [`Open Build: ${version}`, `Mode: ${format}`, `Browser: ${info.browser}`, `Platform: ${info.platform}`];
            for (const scope of entries) {
                const failure = scope.failure();
                const requests = LABELS.flatMap(label => {
                    const values = failure.statuses.find(item => item[0] === label)?.[1];
                    return values ? [`${label} ${values.join('/')}`] : [];
                });
                lines.push('', `Link: ${scope.link}`, `Requests: ${requests.join('; ') || 'None recorded'}`, `Error: ${failure.error}`);
            }
            return lines.join('\n');
        }
    };
    return report;
}

export function bindErrorReportButton(button, { copy, toast, build, navigator: nav = globalThis.navigator }) {
    let selected = null;
    let feedbackTimer;
    let feedbackVersion = 0;
    const resetFeedback = () => {
        clearTimeout(feedbackTimer);
        feedbackVersion++;
        if (button) button.textContent = 'Copy report';
    };
    button?.addEventListener('click', async () => {
        const report = selected;
        const text = report?.format();
        if (!text) return;
        resetFeedback();
        const version = feedbackVersion;
        try {
            await copy(text);
            if (selected !== report || feedbackVersion !== version) return;
            button.textContent = 'Copied!';
            feedbackTimer = setTimeout(resetFeedback, 2000);
        } catch {
            if (selected === report && feedbackVersion === version) toast.error('Could not copy the error report.');
        }
    });
    return (link, seed, signal, mode) => {
        resetFeedback();
        selected = null;
        button?.classList.add('hidden');
        const report = createDownloadReport(link, { build, mode, navigator: nav, onFailure: report => {
            resetFeedback();
            selected = report;
            button?.classList.remove('hidden');
        } });
        report.inherit(seed);
        if (signal) {
            if (signal.aborted) report.cancel();
            else signal.addEventListener('abort', report.cancel, { once: true });
        }
        return report;
    };
}
