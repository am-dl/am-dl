import { STOREFRONT } from '../storefront.js';

export function withAvailabilityHint(message) {
    if (typeof message !== 'string' || !/\b(?:failed to fetch metadata|track unavailable)\b/i.test(message)) return message;
    const hint = `Make sure the content is available in this site's region: ${STOREFRONT.toUpperCase()}.`;
    return message.includes(hint) ? message : `${message}\n${hint}`;
}
