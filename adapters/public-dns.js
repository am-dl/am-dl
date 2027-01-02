import { lookup } from 'node:dns';
import ipaddr from 'ipaddr.js';

function publicAddress(address) {
    if (!ipaddr.isValid(address)) return false;
    const ip = ipaddr.process(address);
    // 'unicast' alone lets some odd IPv6 ranges through. only 2000::/3 is public
    return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip.parts[0] & 0xe000) === 0x2000);
}

// a public hostname can point at the local network, so one private address is
// enough to refuse it.
// it runs while connecting: checking earlier leaves time for DNS to change
export function publicLookup(host, options, callback, resolve = lookup) {
    resolve(host, { ...options, all: true }, (error, records) => {
        if (error || !records?.length || !records.every(r => publicAddress(r.address))) {
            return callback(new Error('Destination unavailable'));
        }
        if (options.all) return callback(null, records);
        callback(null, records[0].address, records[0].family);
    });
}
