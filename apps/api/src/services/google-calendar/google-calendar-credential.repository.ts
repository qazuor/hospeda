/**
 * Google Calendar OAuth credential repository (HOS-157 Phase 2 — Layer 2).
 *
 * Bridges the encryption-AGNOSTIC `accommodation_calendar_sync` model (in
 * `@repo/db`, which stores/reads the token columns as opaque ciphertext) with
 * apps/api's `oauth-vault` crypto. Every read here decrypts the stored token
 * triplets; every write encrypts before delegating to the model. The model
 * itself never sees plaintext, and this module never issues raw SQL — it goes
 * exclusively through `accommodationCalendarSyncModel`.
 *
 * Unlike the MercadoLibre credential repository (one global row in
 * `external_oauth_credentials`), Google Calendar credentials are PER
 * CONNECTION: one per unit, or per common listing (`unitId: null`), found by
 * `(accommodationId, unitId, provider=GOOGLE_CALENDAR)`; once read, every other
 * step names it by `connectionId` (HOS-4084). The idempotent connect/reconnect race handling lives in
 * the model's `upsertConnection` (`onConflictDoUpdate`), so this module stays a
 * thin encrypt/decrypt shim.
 *
 * ## Google refresh-token semantics
 *
 * Google's `refresh_token` grant does NOT return a new refresh token (see
 * `google-oauth-client.ts`). So {@link saveRefreshedGoogleTokens} accepts an
 * OPTIONAL refresh token and, when omitted, leaves the stored refresh-token
 * columns untouched (the model's `updateTokens` skips undefined columns). The
 * originally-issued refresh token stays valid across refreshes.
 *
 * **SECURITY**: the decrypted `accessToken`/`refreshToken` MUST NOT be logged
 * anywhere in the call stack. This module never logs them.
 *
 * @module services/google-calendar/google-calendar-credential.repository
 */

import {
    accommodationCalendarSyncModel,
    type CredentialMark,
    type DrizzleClient,
    type StoredCalendarConnection
} from '@repo/db';
import {
    type AccommodationCalendarSync,
    CalendarEventScopeEnum,
    OccupancySourceEnum
} from '@repo/schemas';
import { decryptSecret, encryptSecret } from '../../utils/oauth-vault.js';

/** The `provider` value for all Google Calendar connection rows. */
const GOOGLE_PROVIDER = OccupancySourceEnum.GOOGLE_CALENDAR;

/**
 * Decrypted Google Calendar OAuth credential + connection state, as returned by
 * {@link getGoogleCredential}.
 */
export interface GoogleCredential {
    /** The connection row this credential was read from. */
    readonly connectionId: string;
    /** The unit the connection belongs to, or `null` for a common listing. */
    readonly unitId: string | null;
    /** Decrypted OAuth access token. MUST NOT be logged. */
    readonly accessToken: string;
    /**
     * Decrypted OAuth refresh token, or `null` when the connection has no
     * stored refresh token (e.g. a reconnect that did not re-prompt consent).
     * MUST NOT be logged. Without it, the access token cannot be refreshed.
     */
    readonly refreshToken: string | null;
    /**
     * Access token expiry as reported by Google, or `null` if unknown (treated
     * as "needs refresh" by the token service).
     */
    readonly expiresAt: Date | null;
    /** The external Google Calendar id (e.g. `'primary'`), or `null` before first connect. */
    readonly externalCalendarId: string | null;
    /** Which events block days (HOS-4604). */
    readonly eventScope: CalendarEventScopeEnum;
    /** The Google Calendar incremental sync token (`nextSyncToken`), or `null` before first sync. */
    readonly syncToken: string | null;
    /** Whether this connection is currently active. */
    readonly isActive: boolean;
    /** Whether the digest of its calendar is stored (HOS-4085). */
    readonly hasFeedDigest: boolean;
    /** Whether the digest of its Google account is stored (HOS-4082). */
    readonly hasProviderAccountDigest: boolean;
    /** Which stored credential this is, to write only while the row still holds it (HOS-4082). */
    readonly credentialMark: CredentialMark;
    /** The host (or system actor) that created this connection — used to attribute sync-written occupancy rows. */
    readonly createdById: string;
}

/**
 * Input for {@link saveRefreshedGoogleTokens}.
 */
export interface SaveRefreshedGoogleTokensInput {
    /** The connection whose token was refreshed. */
    readonly connectionId: string;
    /** The credential that was refreshed: if the row holds another one, nothing is saved. */
    readonly credentialMark: CredentialMark;
    /** The newly-issued plaintext access token to encrypt and persist. MUST NOT be logged. */
    readonly accessToken: string;
    /**
     * The plaintext refresh token to persist, when Google issued a new one.
     * Omit (or `undefined`) to leave the stored refresh token unchanged —
     * Google's refresh grant does not return a new refresh token.
     */
    readonly refreshToken?: string;
    /** Updated OAuth scope(s), if changed. */
    readonly tokenScope?: string;
    /** New access token expiry, as reported by Google. */
    readonly tokenExpiresAt: Date;
}

/**
 * Input for {@link saveGoogleConnection}.
 */
export interface SaveGoogleConnectionInput {
    /** The accommodation being connected. */
    readonly accommodationId: string;
    /** The unit being connected, or `null` for a common listing. */
    readonly unitId: string | null;
    /** The Google calendar id to sync (e.g. `'primary'`). */
    readonly externalCalendarId?: string | null;
    /** Digest of that calendar, when its real id is known. Omitted, the next sync fills it in. */
    readonly feedDigest?: string;
    /** Digest of the Google account, when it is known. Omitted, the next sync fills it in. */
    readonly providerAccountDigest?: string;
    /** The plaintext access token to encrypt and persist. MUST NOT be logged. */
    readonly accessToken: string;
    /** The plaintext refresh token to encrypt and persist, if Google issued one. MUST NOT be logged. */
    readonly refreshToken?: string | null;
    /** OAuth scope(s) granted, as reported by Google. */
    readonly tokenScope?: string | null;
    /** Access token expiry, as reported by Google. */
    readonly tokenExpiresAt?: Date | null;
    /** The host (or system actor) establishing the connection. */
    readonly createdById: string;
}

/**
 * Reads and decrypts the Google Calendar credential + connection state for an
 * accommodation.
 *
 * @param params.accommodationId - The accommodation to look up.
 * @param params.unitId - The unit, or `null` for a common listing.
 * @returns The decrypted {@link GoogleCredential}, or `null` when no Google
 * Calendar connection row exists for the accommodation.
 *
 * @example
 * ```ts
 * const credential = await getGoogleCredential({ accommodationId, unitId: null });
 * if (credential?.isActive) {
 *   // Use credential.accessToken — NEVER log it.
 * }
 * ```
 */
export async function getGoogleCredential(params: {
    accommodationId: string;
    unitId: string | null;
}): Promise<GoogleCredential | null> {
    const { accommodationId, unitId } = params;

    const row = await accommodationCalendarSyncModel.findByAccommodationAndProvider({
        accommodationId,
        unitId,
        provider: GOOGLE_PROVIDER
    });

    return row === null ? null : decryptRow(row);
}

/**
 * Reads and decrypts the Google Calendar credential of ONE connection row.
 *
 * @param params.connectionId - The connection to read.
 * @param params.tx - The caller's transaction, if any.
 * @returns The decrypted {@link GoogleCredential}, or `null` when the row does not exist
 * or is not a Google Calendar connection.
 */
export async function getGoogleCredentialByConnection(params: {
    connectionId: string;
    tx?: DrizzleClient;
}): Promise<GoogleCredential | null> {
    const row = await accommodationCalendarSyncModel.findById(params.connectionId, params.tx);
    return row === null || row.provider !== GOOGLE_PROVIDER ? null : decryptRow(row);
}

/** Decrypts the secrets of a connection row and maps its state. */
function decryptRow(row: AccommodationCalendarSync): GoogleCredential {
    const { plaintext: accessToken } = decryptSecret({
        ciphertext: row.accessTokenCiphertext,
        iv: row.accessTokenIv,
        authTag: row.accessTokenAuthTag
    });

    let refreshToken: string | null = null;
    if (
        row.refreshTokenCiphertext !== null &&
        row.refreshTokenIv !== null &&
        row.refreshTokenAuthTag !== null
    ) {
        refreshToken = decryptSecret({
            ciphertext: row.refreshTokenCiphertext,
            iv: row.refreshTokenIv,
            authTag: row.refreshTokenAuthTag
        }).plaintext;
    }

    return {
        connectionId: row.id,
        unitId: row.unitId,
        accessToken,
        refreshToken,
        expiresAt: row.tokenExpiresAt ?? null,
        externalCalendarId: row.externalCalendarId ?? null,
        eventScope: row.eventScope ?? CalendarEventScopeEnum.ALL,
        syncToken: row.syncToken ?? null,
        isActive: row.isActive,
        hasFeedDigest: (row as StoredCalendarConnection).feedDigest !== null,
        hasProviderAccountDigest: (row as StoredCalendarConnection).providerAccountDigest !== null,
        credentialMark: { accessTokenIv: row.accessTokenIv, refreshTokenIv: row.refreshTokenIv },
        createdById: row.createdById
    };
}

/**
 * Persists a refreshed Google access token (and, only if Google issued one, a
 * new refresh token) on its connection row, encrypting each secret first.
 *
 * Never touches sync-state columns. When {@link SaveRefreshedGoogleTokensInput.refreshToken}
 * is omitted, the stored refresh-token columns are left unchanged.
 *
 * @param input - The refreshed tokens + expiry to persist.
 * @returns The mark of the stored credential, or `null` when the host reconnected or
 * disconnected during the refresh and nothing was saved (HOS-4082).
 *
 * @example
 * ```ts
 * await saveRefreshedGoogleTokens({
 *   connectionId,
 *   credentialMark: credential.credentialMark,
 *   accessToken: refreshed.accessToken,
 *   tokenExpiresAt: new Date(Date.now() + refreshed.expiresIn * 1000),
 * });
 * ```
 */
export async function saveRefreshedGoogleTokens(
    input: SaveRefreshedGoogleTokensInput
): Promise<CredentialMark | null> {
    const { connectionId, accessToken, refreshToken, tokenScope, tokenExpiresAt } = input;
    const { credentialMark } = input;

    const accessTokenEncrypted = encryptSecret({ plaintext: accessToken });

    const rotated =
        refreshToken === undefined ? undefined : encryptSecret({ plaintext: refreshToken });

    const saved = await accommodationCalendarSyncModel.updateTokens({
        connectionId,
        credentialMark,
        accessTokenCiphertext: accessTokenEncrypted.ciphertext,
        accessTokenIv: accessTokenEncrypted.iv,
        accessTokenAuthTag: accessTokenEncrypted.authTag,
        ...(rotated === undefined
            ? {}
            : {
                  refreshTokenCiphertext: rotated.ciphertext,
                  refreshTokenIv: rotated.iv,
                  refreshTokenAuthTag: rotated.authTag
              }),
        ...(tokenScope === undefined ? {} : { tokenScope }),
        tokenExpiresAt
    });
    if (!saved) return null;
    return {
        accessTokenIv: accessTokenEncrypted.iv,
        refreshTokenIv: rotated?.iv ?? credentialMark.refreshTokenIv
    };
}

/**
 * Creates or re-establishes a Google Calendar connection for an accommodation,
 * encrypting the access (and, if issued, refresh) token before delegating to
 * the model's idempotent {@link upsertConnection}.
 *
 * Used by the OAuth callback route (Layer 4) after a successful
 * authorization-code exchange.
 *
 * @param input - The connection details + tokens to persist.
 * @param tx - The caller's transaction, if any.
 *
 * @example
 * ```ts
 * await saveGoogleConnection({
 *   accommodationId,
 *   unitId: null,
 *   externalCalendarId: 'primary',
 *   accessToken: tokens.accessToken,
 *   refreshToken: tokens.refreshToken,
 *   tokenScope: tokens.scope,
 *   tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
 *   createdById: hostUserId,
 * });
 * ```
 */
export async function saveGoogleConnection(
    input: SaveGoogleConnectionInput,
    tx?: DrizzleClient
): Promise<void> {
    const {
        accommodationId,
        unitId,
        externalCalendarId,
        feedDigest,
        providerAccountDigest,
        accessToken,
        refreshToken,
        tokenScope,
        tokenExpiresAt,
        createdById
    } = input;

    const accessTokenEncrypted = encryptSecret({ plaintext: accessToken });

    const refreshTokenColumns =
        refreshToken === undefined || refreshToken === null
            ? {}
            : (() => {
                  const enc = encryptSecret({ plaintext: refreshToken });
                  return {
                      refreshTokenCiphertext: enc.ciphertext,
                      refreshTokenIv: enc.iv,
                      refreshTokenAuthTag: enc.authTag
                  };
              })();

    const connection = {
        accommodationId,
        unitId,
        provider: GOOGLE_PROVIDER,
        externalCalendarId: externalCalendarId ?? null,
        ...(feedDigest === undefined ? {} : { feedDigest }),
        ...(providerAccountDigest === undefined ? {} : { providerAccountDigest }),
        accessTokenCiphertext: accessTokenEncrypted.ciphertext,
        accessTokenIv: accessTokenEncrypted.iv,
        accessTokenAuthTag: accessTokenEncrypted.authTag,
        ...refreshTokenColumns,
        tokenScope: tokenScope ?? null,
        tokenExpiresAt: tokenExpiresAt ?? null,
        createdById
    };
    await accommodationCalendarSyncModel.upsertConnection(connection, tx);
}
