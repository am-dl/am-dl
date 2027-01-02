// sends the server's requests on Node, Bun and Deno. their built-in fetch has no
// way to block private addresses like 127.0.0.1, so we use the undici package
//
// without /index.js in the import, Bun uses its own built-in undici. that one skips
// our address check without any error
import { Agent, fetch as undiciFetch } from 'undici/index.js';
import { installNodeTransport } from '../server/lib/secure-fetch.js';
import { publicLookup } from './public-dns.js';

export const dispatcher = new Agent({ connect: { lookup: publicLookup } });
export const nodeTransport = (url, options) => undiciFetch(url, { ...options, dispatcher });
installNodeTransport(nodeTransport);
