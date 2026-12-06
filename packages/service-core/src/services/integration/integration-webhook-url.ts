/**
 * Webhook URL rules of outbound integrations (HOS-2780 spec 7.6, AC-13):
 * - `https://` outside development;
 * - in production, the host must not resolve to a private, loopback, link-local or
 *   otherwise non-public address (no SSRF into the VPS network);
 * - no credentials inside the URL (they would be shown and logged).
 *
 * The resolver is injected so tests never touch DNS.
 */

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** Resolves a host name to every address it points at. */
export type IntegrationHostResolver = (host: string) => Promise<readonly string[]>;

/** Why a webhook URL was refused. */
export type IntegrationWebhookUrlRejection =
    | 'INVALID_URL'
    | 'NOT_HTTPS'
    | 'CREDENTIALS_IN_URL'
    | 'UNRESOLVABLE'
    | 'PRIVATE_ADDRESS';

/** Result of {@link validateIntegrationWebhookUrl}. */
export type IntegrationWebhookUrlCheck =
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: IntegrationWebhookUrlRejection };

/** Input of {@link validateIntegrationWebhookUrl}. */
export interface ValidateIntegrationWebhookUrlInput {
    readonly url: string;
    /** `NODE_ENV` of the running process (`development`, `test`, `production`). */
    readonly nodeEnv: string;
    /** Host resolver; defaults to the system resolver. */
    readonly resolveHost?: IntegrationHostResolver;
}

/** Non-public IPv4 and IPv6 ranges a production webhook may not point at. */
const NON_PUBLIC = (() => {
    const list = new BlockList();
    const v4: ReadonlyArray<readonly [string, number]> = [
        ['0.0.0.0', 8],
        ['10.0.0.0', 8],
        ['100.64.0.0', 10],
        ['127.0.0.0', 8],
        ['169.254.0.0', 16],
        ['172.16.0.0', 12],
        ['192.0.0.0', 24],
        ['192.0.2.0', 24],
        ['192.168.0.0', 16],
        ['198.18.0.0', 15],
        ['198.51.100.0', 24],
        ['203.0.113.0', 24],
        ['224.0.0.0', 4],
        ['240.0.0.0', 4]
    ];
    for (const [network, prefix] of v4) list.addSubnet(network, prefix, 'ipv4');
    const v6: ReadonlyArray<readonly [string, number]> = [
        ['::', 128],
        ['::1', 128],
        ['64:ff9b::', 96],
        ['100::', 64],
        ['2001:db8::', 32],
        ['fc00::', 7],
        ['fe80::', 10],
        ['ff00::', 8]
    ];
    for (const [network, prefix] of v6) list.addSubnet(network, prefix, 'ipv6');
    return list;
})();

/**
 * IPv6 ranges that embed an IPv4 address, refused whole for an IPv6 address. Kept
 * apart because `BlockList` also matches IPv4 addresses against `::/96` and
 * `::ffff:0:0/96`, which would refuse every IPv4 address.
 *
 * - `::/96` IPv4-compatible (`::a.b.c.d`, deprecated) and `::ffff:0:0/96`
 *   IPv4-mapped in any spelling: the URL parser rewrites `[::ffff:127.0.0.1]` as
 *   `::ffff:7f00:1`, which the dotted-form check below does not see.
 * - `2002::/16` 6to4 and `2001::/32` Teredo embed an IPv4 that can be private.
 */
const NON_PUBLIC_EMBEDDED_IPV4 = (() => {
    const list = new BlockList();
    list.addSubnet('::', 96, 'ipv6');
    list.addSubnet('::ffff:0:0', 96, 'ipv6');
    list.addSubnet('2002::', 16, 'ipv6');
    list.addSubnet('2001::', 32, 'ipv6');
    return list;
})();

/** The IPv4 address an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) carries, if any. */
function mappedIpv4(address: string): string | null {
    const match = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
    return match?.[1] ?? null;
}

/**
 * Whether an IP address is outside the public internet (private, loopback,
 * link-local, CGNAT, documentation, multicast, reserved, IPv6 ULA, ...).
 *
 * @param input - `{ address }`, an IPv4 or IPv6 literal.
 * @returns True when the address is not public, or not an IP at all.
 */
export function isNonPublicAddress(input: { readonly address: string }): boolean {
    const address = input.address.replace(/^\[|\]$/g, '');
    const v4 = mappedIpv4(address);
    if (v4) return NON_PUBLIC.check(v4, 'ipv4');
    const family = isIP(address);
    if (family === 4) return NON_PUBLIC.check(address, 'ipv4');
    if (family === 6) {
        return NON_PUBLIC.check(address, 'ipv6') || NON_PUBLIC_EMBEDDED_IPV4.check(address, 'ipv6');
    }
    return true;
}

/** The system resolver: every A and AAAA record. */
const systemResolver: IntegrationHostResolver = async (host) => {
    const records = await lookup(host, { all: true, verbatim: true });
    return records.map((record) => record.address);
};

/**
 * Checks a webhook URL against the rules of spec 7.6. HTTPS is required unless
 * `nodeEnv` is `development`; the public-address check runs only when `nodeEnv` is
 * `production` (staging runs as production too).
 *
 * @param input - The URL, the environment and an optional resolver.
 * @returns `{ ok: true }`, or the reason it is refused.
 */
export async function validateIntegrationWebhookUrl(
    input: ValidateIntegrationWebhookUrlInput
): Promise<IntegrationWebhookUrlCheck> {
    let url: URL;
    try {
        url = new URL(input.url);
    } catch {
        return { ok: false, reason: 'INVALID_URL' };
    }
    const allowsHttp = input.nodeEnv === 'development';
    if (url.protocol !== 'https:' && !(allowsHttp && url.protocol === 'http:')) {
        return { ok: false, reason: 'NOT_HTTPS' };
    }
    if (url.username !== '' || url.password !== '') {
        return { ok: false, reason: 'CREDENTIALS_IN_URL' };
    }
    if (input.nodeEnv !== 'production') return { ok: true };

    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0) {
        return isNonPublicAddress({ address: host })
            ? { ok: false, reason: 'PRIVATE_ADDRESS' }
            : { ok: true };
    }
    let addresses: readonly string[];
    try {
        addresses = await (input.resolveHost ?? systemResolver)(host);
    } catch {
        return { ok: false, reason: 'UNRESOLVABLE' };
    }
    if (addresses.length === 0) return { ok: false, reason: 'UNRESOLVABLE' };
    return addresses.some((address) => isNonPublicAddress({ address }))
        ? { ok: false, reason: 'PRIVATE_ADDRESS' }
        : { ok: true };
}
