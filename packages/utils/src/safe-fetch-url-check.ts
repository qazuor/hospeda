/**
 * URL and address checks of the SSRF defence, usable with or without a request.
 *
 * `safe-fetch.ts` runs them on every hop before connecting. `checkExternalUrl`
 * runs the same checks alone, for a caller that only stores the address
 * (HOS-4430). Server-only: it resolves DNS.
 *
 * @module utils/safe-fetch-url-check
 */

import { lookup } from 'node:dns/promises';
import { isBlockedAddress } from './safe-fetch-ip';

/** Why {@link checkExternalUrl} refused an address. */
export type ExternalUrlRejection =
    | 'INVALID_URL'
    | 'NOT_HTTPS'
    | 'EMBEDDED_CREDENTIALS'
    | 'PRIVATE_ADDRESS'
    | 'DNS_FAILED';

/** Result of {@link checkExternalUrl}. */
export type CheckExternalUrlResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: ExternalUrlRejection };

// ---------------------------------------------------------------------------
// Private helpers — SSRF checks
// ---------------------------------------------------------------------------

/** Parsed safe URL details returned by {@link assertSafeUrl}. */
export interface SafeUrlInfo {
    readonly host: string;
    readonly href: string;
}

/**
 * Validates URL policy synchronously (no network I/O).
 *
 * Checks:
 * - Must be parseable as a URL
 * - Scheme must be `https:`
 * - No userinfo (embedded credentials) in the URL
 *
 * @throws `SafeFetchBlocked` object (not an `Error`) when the URL is unsafe.
 *   Callers `return` the thrown value directly.
 */
export function assertSafeUrl(rawUrl: string): SafeUrlInfo {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return throwBlocked(`Invalid URL: ${rawUrl}`, 'INVALID_URL');
    }

    if (parsed.protocol !== 'https:') {
        return throwBlocked(
            `Blocked scheme "${parsed.protocol}" — only HTTPS is allowed`,
            'NOT_HTTPS'
        );
    }

    // URL.username / URL.password are populated when userinfo is present.
    if (parsed.username !== '' || parsed.password !== '') {
        return throwBlocked('Embedded credentials in URL are not allowed', 'EMBEDDED_CREDENTIALS');
    }

    return { host: parsed.hostname, href: parsed.href };
}

/**
 * Constructs a blocked result and throws it (used as a non-Error flow-control
 * mechanism). `reason` stays inside this package: `safeExternalFetch` drops it.
 */
export function throwBlocked(error: string, reason?: ExternalUrlRejection): never {
    // We use `throw` here so TypeScript's control-flow analysis treats callers
    // as terminated. The `catch` in `safeExternalFetch` re-packages it.
    throw { ok: false as const, status: 0 as const, error, blocked: true as const, reason };
}

// ---------------------------------------------------------------------------
// DNS check + IP pinning
// ---------------------------------------------------------------------------

/**
 * Result of a successful private-address assertion: the first verified IP
 * that will be used to pin the TCP connection, and its address family.
 */
export interface PinnedAddress {
    readonly address: string;
    readonly family: 4 | 6;
}

/**
 * Resolves `hostname` via DNS and asserts ALL addresses are public.
 * Bracketed IPv6 literals (BUG 2 fix) are validated directly without DNS.
 * Uses `{ all: true }` to catch DNS-rebinding (mixed public+private records).
 *
 * @returns The first verified IP + its family (used to pin the TCP connection).
 * @throws A `SafeFetchBlocked` object when any resolved address is blocked.
 */
export async function assertNoPrivateAddress(hostname: string): Promise<PinnedAddress> {
    // Block bare "localhost" before DNS (it resolves to 127.0.0.1/::1 but an
    // attacker might configure a wildcard; block the name itself too).
    if (hostname === 'localhost') {
        throwBlocked('Hostname "localhost" is not allowed', 'PRIVATE_ADDRESS');
    }

    // --- BUG 2 FIX: IPv6 literal detection ---
    // URL.hostname for https://[::1]/ returns "[::1]" WITH brackets.
    // dns.lookup rejects bracketed addresses with ENOTFOUND, which is the
    // wrong error signal and fails public IPv6 literals like [2606:2800::1].
    // Instead: strip brackets, validate directly, skip DNS.
    if (hostname.startsWith('[') && hostname.endsWith(']')) {
        const addr = hostname.slice(1, -1);
        if (isBlockedAddress(addr)) {
            throwBlocked(
                `IPv6 literal "${hostname}" is a blocked private address: ${addr}`,
                'PRIVATE_ADDRESS'
            );
        }
        // Determine family: all stripped bracket addresses are IPv6
        return { address: addr, family: 6 };
    }

    let addresses: { address: string; family: number }[];
    try {
        addresses = await lookup(hostname, { all: true });
    } catch {
        throwBlocked(`DNS resolution failed for hostname: ${hostname}`, 'DNS_FAILED');
    }

    if (addresses.length === 0) {
        throwBlocked(`No DNS records found for hostname: ${hostname}`, 'DNS_FAILED');
    }

    for (const { address } of addresses) {
        if (isBlockedAddress(address)) {
            throwBlocked(
                `Hostname "${hostname}" resolves to a blocked private address: ${address}`,
                'PRIVATE_ADDRESS'
            );
        }
    }

    // Return the first address as the pinned IP. All records were verified
    // above so any of them is safe; we pin the first to be deterministic.
    const first = addresses[0];
    if (first === undefined) {
        throwBlocked(`No DNS records found for hostname: ${hostname}`, 'DNS_FAILED');
    }
    const family = first.family === 6 ? 6 : 4;
    return { address: first.address, family };
}

// ---------------------------------------------------------------------------
// Check without a request
// ---------------------------------------------------------------------------

/**
 * Tells whether an address is a public HTTPS one, without requesting it.
 *
 * Applies exactly the checks of `safeExternalFetch`: parseable, HTTPS, no
 * embedded credentials, and every address the name resolves to is public. It
 * resolves DNS and opens no connection.
 *
 * A name can resolve to something else later, so a positive answer never
 * replaces `safeExternalFetch` when the address is finally requested.
 *
 * @param input - `{ url }`, the address to check.
 * @returns `{ ok: true }`, or `{ ok: false, reason }`. Never throws for a refused
 *   address.
 */
export async function checkExternalUrl({
    url
}: {
    readonly url: string;
}): Promise<CheckExternalUrlResult> {
    try {
        const { host } = assertSafeUrl(url);
        await assertNoPrivateAddress(host);
        return { ok: true };
    } catch (error) {
        const reason = (error as { readonly reason?: ExternalUrlRejection } | null)?.reason;
        if (!reason) throw error;
        return { ok: false, reason };
    }
}
