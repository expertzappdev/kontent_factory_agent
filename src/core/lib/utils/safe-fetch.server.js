import 'server-only';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

/**
 * GET a user-supplied URL from the server without reaching internal addresses (SSRF guard).
 *
 * - Only http/https, no credentials in the URL, only ports 80/443.
 * - The IP is checked when the socket connects (custom `lookup`), so DNS rebinding cannot
 *   swap in a private address after the check. IP literals are checked before connecting.
 * - Redirects are followed by hand and every hop is checked again.
 * - The body is capped (after decompression) so a huge page cannot exhaust memory.
 */

export class UnsafeUrlError extends Error {
    constructor(message) {
        super(message);
        this.name = 'UnsafeUrlError';
        this.code = 'URL_NOT_ALLOWED';
    }
}

const DEFAULT_PORTS = { 'http:': 80, 'https:': 443 };
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;

const blockedIpv4 = new net.BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
    ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) {
    blockedIpv4.addSubnet(network, prefix, 'ipv4');
}

// IPv6: only global unicast (2000::/3) is public, minus the special ranges inside it.
// This also rejects ::1, ::, IPv4-mapped (::ffff:0:0/96), ULA (fc00::/7), link-local and multicast.
const globalIpv6 = new net.BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
const blockedIpv6 = new net.BlockList();
for (const [network, prefix] of [
    ['2001::', 23], // IETF special-purpose block, includes Teredo (2001::/32)
    ['2001:db8::', 32], // documentation
    ['2002::', 16], // 6to4, embeds an IPv4 address
    ['3fff::', 20], // documentation
]) {
    blockedIpv6.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(address) {
    try {
        const family = net.isIP(address);
        if (family === 4) return !blockedIpv4.check(address, 'ipv4');
        if (family === 6) return globalIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6');
    } catch {
        // A malformed address (for example with a zone id) is not public.
    }
    return false;
}

function toUrl(input) {
    if (input instanceof URL) return new URL(input.toString());
    try {
        return new URL(String(input));
    } catch {
        throw new UnsafeUrlError('Invalid URL');
    }
}

function assertAllowedUrl(urlObj, { isAddressAllowed, allowedPorts }) {
    if (!(urlObj.protocol in DEFAULT_PORTS)) {
        throw new UnsafeUrlError(`Protocol not allowed: ${urlObj.protocol}`);
    }
    if (urlObj.username || urlObj.password) {
        throw new UnsafeUrlError('Credentials in URL are not allowed');
    }
    const port = urlObj.port ? Number(urlObj.port) : DEFAULT_PORTS[urlObj.protocol];
    if (!allowedPorts.includes(port)) {
        throw new UnsafeUrlError(`Port not allowed: ${port}`);
    }
    const host = urlObj.hostname.replace(/^\[|\]$/g, '');
    if (!host) throw new UnsafeUrlError('Missing host');
    // Node skips `lookup` for IP literals, so they are checked here.
    if (net.isIP(host) && !isAddressAllowed(host)) {
        throw new UnsafeUrlError(`Address not allowed: ${host}`);
    }
}

function createGuardedLookup(isAddressAllowed, dnsLookup) {
    return (hostname, options, callback) => {
        const lookupOptions = typeof options === 'number' ? { family: options } : { ...options };
        dnsLookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
            if (error) return callback(error);
            const list = Array.isArray(addresses) ? addresses : [];
            // Strict: if any resolved address is internal, refuse the host.
            if (list.length === 0 || list.some((entry) => !isAddressAllowed(entry.address))) {
                return callback(new UnsafeUrlError(`Host resolves to a non-public address: ${hostname}`));
            }
            if (lookupOptions.all) return callback(null, list);
            return callback(null, list[0].address, list[0].family);
        });
    };
}

function requestOnce(urlObj, { headers, signal, lookup }) {
    return new Promise((resolve, reject) => {
        const client = urlObj.protocol === 'https:' ? https : http;
        const req = client.request(urlObj, { method: 'GET', headers, signal, lookup, agent: false }, resolve);
        req.once('error', reject);
        req.end();
    });
}

async function readBody(res, maxBytes) {
    const encoding = String(res.headers['content-encoding'] || '').trim().toLowerCase();
    let decoder = null;
    if (encoding === 'gzip' || encoding === 'x-gzip' || encoding === 'deflate') decoder = zlib.createUnzip();
    else if (encoding === 'br') decoder = zlib.createBrotliDecompress();

    const source = decoder ? res.pipe(decoder) : res;
    if (decoder) res.once('error', (error) => decoder.destroy(error));

    const chunks = [];
    let size = 0;
    let truncated = false;
    for await (const chunk of source) {
        const room = maxBytes - size;
        if (chunk.length >= room) {
            chunks.push(chunk.subarray(0, room));
            size += room;
            truncated = chunk.length > room;
            break;
        }
        chunks.push(chunk);
        size += chunk.length;
    }
    if (truncated) res.destroy();
    const body = Buffer.concat(chunks);
    return { body, text: body.toString('utf8'), truncated };
}

export function createSafeFetch({
    isAddressAllowed = isPublicAddress,
    allowedPorts = [80, 443],
    dnsLookup = dns.lookup,
} = {}) {
    const lookup = createGuardedLookup(isAddressAllowed, dnsLookup);

    return async function guardedFetch(input, {
        headers = {},
        signal,
        maxRedirects = DEFAULT_MAX_REDIRECTS,
        maxBytes = DEFAULT_MAX_BYTES,
    } = {}) {
        let current = toUrl(input);
        for (let redirects = 0; ; redirects += 1) {
            signal?.throwIfAborted();
            assertAllowedUrl(current, { isAddressAllowed, allowedPorts });

            const res = await requestOnce(current, { headers, signal, lookup });
            const status = res.statusCode || 0;

            if (REDIRECT_STATUSES.has(status) && res.headers.location) {
                res.resume();
                if (redirects >= maxRedirects) throw new Error('Too many redirects');
                try {
                    current = new URL(res.headers.location, current);
                } catch {
                    throw new UnsafeUrlError('Invalid redirect location');
                }
                continue;
            }

            const { body, text, truncated } = await readBody(res, maxBytes);
            return { ok: status >= 200 && status < 300, status, url: current.toString(), body, text, truncated };
        }
    };
}

export const safeFetch = createSafeFetch();
