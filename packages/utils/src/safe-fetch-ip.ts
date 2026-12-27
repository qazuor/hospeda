/**
 * IP-address classification helpers for SSRF defence.
 *
 * Pure, side-effect-free functions that decide whether an IPv4 or IPv6 address
 * may be reached from a user-supplied URL. They are consumed by
 * `safe-fetch-url-check.ts` and can be tested without any mocking. Server-only:
 * it uses `node:net`.
 *
 * @module utils/safe-fetch-ip
 */

import { BlockList, isIP } from 'node:net';

/** Builds a list of subnets of one family. */
function subnets(
    family: 'ipv4' | 'ipv6',
    ranges: ReadonlyArray<readonly [network: string, prefix: number]>
): BlockList {
    const list = new BlockList();
    for (const [network, prefix] of ranges) list.addSubnet(network, prefix, family);
    return list;
}

/** IPv4 ranges that must never be reached from user-supplied URLs. */
const BLOCKED_IPV4 = subnets('ipv4', [
    ['0.0.0.0', 8], // "this" network
    ['10.0.0.0', 8], // RFC 1918 private
    ['100.64.0.0', 10], // CGNAT (RFC 6598)
    ['127.0.0.0', 8], // loopback
    ['169.254.0.0', 16], // link-local / cloud IMDS (169.254.169.254)
    ['172.16.0.0', 12], // RFC 1918 private
    ['192.0.0.0', 24], // IETF protocol assignments
    ['192.168.0.0', 16], // RFC 1918 private
    ['198.18.0.0', 15], // benchmarking (RFC 2544)
    ['224.0.0.0', 4], // multicast
    ['240.0.0.0', 4] // reserved, and the broadcast address
]);

/** IPv4 written as IPv6 (`::ffff:a.b.c.d`): the IPv4 it names is what is checked. */
const IPV4_MAPPED = subnets('ipv6', [['::ffff:0:0', 96]]);

/**
 * The only IPv6 space with public hosts. Allowing it, instead of listing what is
 * private, also leaves out `::`, `::a.b.c.d`, NAT64 (`64:ff9b::/96`), link-local,
 * unique local and multicast addresses.
 */
const GLOBAL_UNICAST_IPV6 = subnets('ipv6', [['2000::', 3]]);

/** Parts of the global space that tunnel to an IPv4 or name no real host. */
const BLOCKED_GLOBAL_IPV6 = subnets('ipv6', [
    ['2001::', 32], // Teredo
    ['2001:db8::', 32], // documentation
    ['2002::', 16] // 6to4
]);

/** Decides for a valid IPv6 address. */
function isBlockedIpv6(address: string): boolean {
    if (IPV4_MAPPED.check(address, 'ipv6')) {
        // `BlockList` matches a mapped address against the IPv4 rules.
        return BLOCKED_IPV4.check(address, 'ipv6');
    }
    return (
        !GLOBAL_UNICAST_IPV6.check(address, 'ipv6') || BLOCKED_GLOBAL_IPV6.check(address, 'ipv6')
    );
}

/**
 * Returns `true` when the resolved IP address (IPv4 or IPv6) is in a range
 * that must not be reachable from user-supplied URLs. Anything that is not a
 * valid address is blocked too.
 *
 * Also exported so the test suite can assert individual address decisions.
 *
 * @param ip - IPv4 dotted-decimal or IPv6 string (brackets optional for IPv6).
 * @returns `true` if the address is blocked (private/reserved), `false` if public.
 *
 * @example
 * ```ts
 * isBlockedAddress('127.0.0.1')          // true  — loopback
 * isBlockedAddress('169.254.169.254')    // true  — AWS metadata
 * isBlockedAddress('93.184.216.34')      // false — public IP
 * isBlockedAddress('::1')               // true  — IPv6 loopback
 * isBlockedAddress('64:ff9b::a9fe:a9fe') // true  — NAT64 of the metadata address
 * isBlockedAddress('2606:2800::1')      // false — public IPv6
 * ```
 */
export function isBlockedAddress(ip: string): boolean {
    // URL hostnames carry brackets around an IPv6 address.
    const address = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;
    const family = isIP(address);
    if (family === 4) return BLOCKED_IPV4.check(address, 'ipv4');
    return family === 6 ? isBlockedIpv6(address) : true;
}
