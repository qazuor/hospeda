/**
 * @file auth-mcp-redirect-log.ts
 * @description Logs redirect URIs the MCP OAuth allowlist refused (HOS-2184),
 * so the callback of an AI client we do not support yet can be read from the
 * logs after somebody tries to connect it, instead of guessed.
 */

import { apiLogger } from '../utils/logger';

/** Longest redirect URI kept in the refusal log; anything past it is cut. */
const LOGGED_REDIRECT_URI_MAX_LENGTH = 300;

/** Most redirect URIs kept in one refusal log line. */
const LOGGED_REDIRECT_URIS_MAX_COUNT = 10;

/**
 * Arguments for {@link logRefusedMcpRedirect}. RO-RO.
 */
export interface LogRefusedMcpRedirectArgs {
    /** Where the refusal happened: DCR or the authorize request (CIMD clients). */
    readonly stage: 'registration' | 'authorize';
    /** The redirect URIs the client sent, as received (untrusted). */
    readonly redirectUris: readonly unknown[];
    /** The `client_name` the client sent at registration, if any (untrusted). */
    readonly clientName?: unknown;
}

/**
 * Logs a redirect the allowlist refused, so the callback of an AI client we do
 * not know yet can be read from the logs after somebody tries to connect it,
 * instead of guessed (HOS-2184). Redirect URIs are public client callbacks,
 * not secrets. The input is attacker-controlled, so it is bounded: at most
 * {@link LOGGED_REDIRECT_URIS_MAX_COUNT} URIs, each cut to
 * {@link LOGGED_REDIRECT_URI_MAX_LENGTH} characters, non-strings replaced.
 *
 * @param args - The stage, the URIs and the optional client name
 */
export function logRefusedMcpRedirect({
    stage,
    redirectUris,
    clientName
}: LogRefusedMcpRedirectArgs): void {
    const bound = (value: unknown): string =>
        typeof value === 'string'
            ? value.slice(0, LOGGED_REDIRECT_URI_MAX_LENGTH)
            : `<${typeof value}>`;
    apiLogger.warn(
        {
            stage,
            redirectUris: redirectUris.slice(0, LOGGED_REDIRECT_URIS_MAX_COUNT).map(bound),
            redirectUriCount: redirectUris.length,
            clientName: clientName === undefined ? undefined : bound(clientName)
        },
        '[mcp-oauth] redirect URI refused by the allowlist'
    );
}
