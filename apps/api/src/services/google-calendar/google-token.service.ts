/**
 * Google Calendar OAuth token service (HOS-157 Phase 2 — Layer 2).
 *
 * Exposes {@link getValidGoogleAccess}, the single entry point callers (the
 * sync service, the manual-sync route) use to obtain a usable Google Calendar
 * access token for one connection. It reads the stored, decrypted credential
 * via {@link getGoogleCredentialByConnection} and decides, based on how close the token is
 * to expiry, whether the cached `accessToken` can be returned as-is or whether
 * it must be refreshed first.
 *
 * ## Refresh path
 *
 * When the cached token is within the near-expiry margin (see
 * {@link needsRefresh}), {@link handleNearExpiryToken} exchanges the stored
 * refresh token for a new access token via {@link refreshAccessToken},
 * persists it via {@link saveRefreshedGoogleTokens}, and returns the new access
 * token. Because Google's refresh grant does NOT return a new refresh token
 * (see `google-oauth-client.ts`), the stored refresh token is preserved across
 * refreshes; only when Google unexpectedly issues a rotated one is it
 * persisted. Failures are classified via {@link classifyGoogleRefreshFailure}
 * into a typed `GoogleTokenRefreshError` (`terminal` vs `transient`) before
 * being rethrown; no partial/corrupt persistence happens on failure.
 *
 * Unlike the MercadoLibre token service, a terminal failure here is scoped to a
 * single host's connection, so NO admin alert is fired — the caller records the
 * error on that connection's sync state (marking it `ERROR`) so the host UI can
 * prompt a reconnect.
 *
 * ## Concurrency — per-connection single-flight, single-process scope only
 *
 * Two overlapping callers for the SAME connection must not both start a
 * refresh (redundant HTTP calls, and a redundant write race). This module
 * guards against that with a per-connection single-flight map
 * ({@link inFlightRefresh}): the first caller to reach the near-expiry branch
 * for a given connection starts the refresh and stores its promise keyed by
 * `connectionId` and credential; any caller that arrives for the same connection while
 * that promise is pending awaits and returns the SAME promise. Refreshes for
 * DIFFERENT connections proceed independently: two units of one listing may
 * hold different Google accounts, so sharing a refresh between them would give
 * one the token of the other (HOS-4084). For the same reason a caller that arrives after
 * the host reconnected does not share the refresh of the credential that was replaced, and
 * that late refresh is not saved over the new one (HOS-4082). Once an in-flight refresh settles, its map entry
 * is cleared.
 *
 * **Staggered callers**: a caller that arrives after a prior refresh cycle for
 * the same connection already completed re-reads the credential fresh inside
 * its own critical section before deciding to refresh, rather than trusting a
 * potentially-stale value from its own earlier read.
 *
 * **Scope limitation**: this map is a module-level JS variable — it only
 * protects concurrent calls within a single Node.js process/instance. It gives
 * NO protection against two separate API instances (e.g. two replicas, or a
 * replica racing the cron worker) refreshing the same connection at once.
 * That broader (distributed-lock) scope is out of scope, matching the
 * MercadoLibre precedent. Google refresh tokens are not single-use, so a
 * cross-instance double refresh is merely wasteful, not corrupting.
 *
 * @module services/google-calendar/google-token.service
 */

import type { CredentialMark } from '@repo/db';
import {
    type GoogleCredential,
    getGoogleCredentialByConnection,
    saveRefreshedGoogleTokens
} from './google-calendar-credential.repository.js';
import { refreshAccessToken } from './google-oauth-client.js';
import { classifyGoogleRefreshFailure, GoogleTokenRefreshError } from './google-token.errors.js';

/**
 * Safety margin, in milliseconds, applied before a token's reported
 * `expiresAt`. A token within this margin of expiring is treated as
 * "needs refresh" even though it has not technically expired yet, to avoid a
 * request failing mid-flight due to the token expiring between the check and
 * its use.
 */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/**
 * Determines whether a Google access token with the given expiry should be
 * refreshed rather than reused as-is.
 *
 * A token is considered to need a refresh once it is within
 * {@link REFRESH_MARGIN_MS} of `expiresAt` (including the boundary itself),
 * already past it, or when the expiry is unknown (`null`).
 *
 * @param expiresAt - The token's reported expiry timestamp, or `null` if unknown.
 * @returns `true` when the token is within the refresh margin, already expired,
 * or has no known expiry; `false` when it is still comfortably valid.
 *
 * @example
 * ```ts
 * needsRefresh(new Date(Date.now() + 60 * 60 * 1000)); // false — 1h left
 * needsRefresh(new Date(Date.now() + 2 * 60 * 1000));  // true — 2min left
 * needsRefresh(null);                                  // true — unknown expiry
 * ```
 */
export function needsRefresh(expiresAt: Date | null): boolean {
    if (expiresAt === null) {
        return true;
    }
    const remainingMs = expiresAt.getTime() - Date.now();
    return remainingMs <= REFRESH_MARGIN_MS;
}

/** A valid access token and the stored credential it belongs to. */
export interface GoogleAccess {
    /** The plaintext access token. MUST NOT be logged. */
    readonly accessToken: string;
    /** Lets the caller write only while the connection still holds this credential. */
    readonly credentialMark: CredentialMark;
}

/**
 * Module-level per-connection single-flight guard for
 * {@link handleNearExpiryToken}. Keyed by `connectionId` and the credential the
 * caller read; each value is the in-flight refresh promise for it. An entry is removed once
 * its promise settles.
 *
 * **Process-local only** — see the module doc's concurrency section for the
 * accepted scope limitation.
 */
const inFlightRefresh = new Map<string, Promise<GoogleAccess>>();

/**
 * Redeems the given refresh token for a new access token via
 * {@link refreshAccessToken} and persists it via
 * {@link saveRefreshedGoogleTokens}.
 *
 * Google's refresh grant normally omits a new refresh token, so
 * `result.refreshToken` is usually `undefined` and the stored one is preserved;
 * on the rare occasion Google rotates it, the new one is persisted.
 *
 * @param credential - The stored credential to refresh.
 * @param refreshToken - Its refresh token.
 * @returns The newly-issued access token and the mark of the credential as it was saved.
 * @throws {GoogleTokenRefreshError} Classified via {@link classifyGoogleRefreshFailure}
 * when the Google token endpoint rejects the refresh. No persistence happens on
 * failure. Also `transient` when the credential was replaced meanwhile: the new token
 * belongs to one the connection no longer holds, so it is neither saved nor returned.
 */
async function performRefresh(
    { connectionId, credentialMark }: GoogleCredential,
    refreshToken: string
): Promise<GoogleAccess> {
    try {
        const result = await refreshAccessToken({ refreshToken });

        const savedMark = await saveRefreshedGoogleTokens({
            connectionId,
            credentialMark,
            accessToken: result.accessToken,
            ...(result.refreshToken === undefined ? {} : { refreshToken: result.refreshToken }),
            ...(result.scope === undefined ? {} : { tokenScope: result.scope }),
            tokenExpiresAt: new Date(Date.now() + result.expiresIn * 1000)
        });

        if (savedMark === null) {
            throw new GoogleTokenRefreshError(
                'The Google Calendar connection was replaced while its token was being refreshed',
                'transient'
            );
        }
        return { accessToken: result.accessToken, credentialMark: savedMark };
    } catch (error) {
        throw classifyGoogleRefreshFailure(error);
    }
}

/**
 * Handles the near-expiry / already-expired case for a connection's Google
 * credential: refreshes the access token and returns the new one, guarded by
 * the per-connection {@link inFlightRefresh} single-flight map so
 * overlapping callers for the same connection share one refresh.
 *
 * Re-reads the credential fresh inside its own critical section (staggered
 * caller safety) before deciding whether a real refresh is still needed.
 *
 * @param staleCredential - The credential the caller read, which needs a refresh.
 * @returns The valid access — either a freshly-confirmed cached one (if
 * another caller already refreshed since the original read), a newly refreshed
 * one, or the shared result of an already-in-flight refresh.
 * @throws {GoogleTokenRefreshError} With `kind: 'terminal'` if the connection
 * was removed between the original read and this re-check, or has no stored
 * refresh token, or — see {@link performRefresh} — when the refresh itself fails.
 */
function handleNearExpiryToken(staleCredential: GoogleCredential): Promise<GoogleAccess> {
    const { connectionId, credentialMark } = staleCredential;
    const { accessTokenIv, refreshTokenIv } = credentialMark;
    const flightKey = `${connectionId}:${refreshTokenIv ?? accessTokenIv}`;
    const existing = inFlightRefresh.get(flightKey);
    if (existing !== undefined) {
        return existing;
    }

    const refreshPromise = (async () => {
        try {
            const freshCredential = await getGoogleCredentialByConnection({ connectionId });

            if (freshCredential === null) {
                throw new GoogleTokenRefreshError(
                    'No Google Calendar connection found for this accommodation — connect the calendar first',
                    'terminal'
                );
            }

            if (!needsRefresh(freshCredential.expiresAt)) {
                return {
                    accessToken: freshCredential.accessToken,
                    credentialMark: freshCredential.credentialMark
                };
            }

            if (freshCredential.refreshToken === null) {
                throw new GoogleTokenRefreshError(
                    'Google Calendar connection has no refresh token — the host must reconnect the calendar',
                    'terminal'
                );
            }

            return await performRefresh(freshCredential, freshCredential.refreshToken);
        } finally {
            inFlightRefresh.delete(flightKey);
        }
    })();

    inFlightRefresh.set(flightKey, refreshPromise);
    return refreshPromise;
}

/**
 * Returns a valid Google Calendar OAuth access token for one connection,
 * refreshing it first if it is missing, near-expiry, or already expired.
 *
 * When no connection is configured, this throws a `terminal`
 * {@link GoogleTokenRefreshError} directing the host to connect the calendar.
 * When a connection exists and its token is still comfortably valid, the cached
 * `accessToken` is returned directly with no HTTP call. When near-expiry or
 * expired, {@link handleNearExpiryToken} redeems the stored refresh token,
 * persists the new access token, and returns it — see the module doc for the
 * per-connection single-flight guard.
 *
 * @param params.connectionId - The connection to obtain a token for.
 * @returns A valid Google Calendar access token — cached if still valid,
 * freshly refreshed otherwise — with the mark of the credential it belongs to.
 * @throws {GoogleTokenRefreshError} With `kind: 'terminal'` when no connection
 * exists, the connection has no refresh token, or the refresh is classified as
 * terminal (e.g. `invalid_grant`) — all of which require the host to reconnect.
 * @throws {GoogleTokenRefreshError} With `kind: 'transient'` when the refresh
 * fails for a retryable reason (network error, Google 5xx, timeout).
 *
 * @example
 * ```ts
 * const { accessToken, credentialMark } = await getValidGoogleAccess({ connectionId });
 * // Use accessToken to call the Google Calendar API.
 * ```
 */
export async function getValidGoogleAccess(params: {
    connectionId: string;
}): Promise<GoogleAccess> {
    const { connectionId } = params;

    const credential = await getGoogleCredentialByConnection({ connectionId });

    if (credential === null) {
        throw new GoogleTokenRefreshError(
            'No Google Calendar connection found for this accommodation — connect the calendar first',
            'terminal'
        );
    }

    if (!needsRefresh(credential.expiresAt)) {
        return { accessToken: credential.accessToken, credentialMark: credential.credentialMark };
    }

    return handleNearExpiryToken(credential);
}

/**
 * The access token of {@link getValidGoogleAccess}, for callers that only read from Google.
 *
 * @param params.connectionId - The connection to obtain a token for.
 * @returns A valid Google Calendar access token.
 * @throws {GoogleTokenRefreshError} As {@link getValidGoogleAccess}.
 */
export async function getValidGoogleToken(params: { connectionId: string }): Promise<string> {
    return (await getValidGoogleAccess(params)).accessToken;
}
