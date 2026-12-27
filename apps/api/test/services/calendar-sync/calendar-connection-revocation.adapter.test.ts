/**
 * HOS-663 — the adapter that actually closes a host's calendar grant.
 *
 * Deactivating a connection stops US from using the token; only revocation
 * ends the provider's grant. This file pins the three answers that matter and
 * that a future refactor could quietly get wrong:
 *
 *  1. Google revokes the REFRESH token when there is one. Revoking only the
 *     access token would leave the refresh token free to mint new ones — the
 *     exact access the issue is about closing.
 *  2. A Google `400 invalid_token` counts as revoked. A grant Google no longer
 *     recognises cannot be used; reporting it as a failure would fill the
 *     failure column with rows that are already closed.
 *  3. An iCal provider reports `revoked: false` WITH a reason. There is no
 *     revocation endpoint for a secret feed URL, and claiming success for an
 *     act never performed is the silent failure this issue exists to prevent.
 *
 * @module test/services/calendar-sync/calendar-connection-revocation.adapter
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
    getGoogleCredentialByConnection,
    revokeToken,
    findAccountRevocationContext,
    deleteConnectionByCredential
} = vi.hoisted(() => ({
    getGoogleCredentialByConnection: vi.fn(),
    revokeToken: vi.fn(),
    findAccountRevocationContext: vi.fn(),
    deleteConnectionByCredential: vi.fn()
}));

vi.mock('../../../src/services/google-calendar/google-calendar-credential.repository.js', () => ({
    getGoogleCredentialByConnection
}));

vi.mock('@repo/db', () => ({
    deleteConnectionByCredential,
    findAccountRevocationContext,
    getDb: () => ({})
}));

vi.mock('../../../src/services/google-calendar/google-oauth-client.js', async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import('../../../src/services/google-calendar/google-oauth-client.js')
        >();
    return {
        // The real GoogleOAuthClientError is kept: the adapter branches on
        // `instanceof`, and a stubbed class would make that branch unreachable
        // while every assertion still passed.
        ...actual,
        revokeToken
    };
});

import { calendarConnectionRevocationAdapter } from '../../../src/services/calendar-sync/calendar-connection-revocation.adapter.js';
import { GoogleOAuthClientError } from '../../../src/services/google-calendar/google-oauth-client.js';

const googleCredential = (overrides: Record<string, unknown> = {}) => ({
    connectionId: 'conn-1',
    unitId: null,
    accessToken: 'access-token-value',
    refreshToken: 'refresh-token-value',
    expiresAt: null,
    externalCalendarId: 'primary',
    syncToken: null,
    isActive: false,
    createdById: 'user-1',
    credentialMark: { accessTokenIv: 'access-iv', refreshTokenIv: 'refresh-iv' },
    ...overrides
});

describe('calendarConnectionRevocationAdapter — Google', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // HOS-4082: by default the connection is the account's last one, so the adapter
        // proceeds to Google. The sibling rule below overrides this per case.
        findAccountRevocationContext.mockResolvedValue({
            ownDigest: 'account-1',
            siblingDigests: []
        });
    });

    it('revokes the REFRESH token, not the access token', async () => {
        getGoogleCredentialByConnection.mockResolvedValue(googleCredential());
        revokeToken.mockResolvedValue(undefined);

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({ revoked: true });
        expect(revokeToken).toHaveBeenCalledWith({ token: 'refresh-token-value' });
    });

    it('falls back to the access token when the connection has no refresh token', async () => {
        getGoogleCredentialByConnection.mockResolvedValue(googleCredential({ refreshToken: null }));
        revokeToken.mockResolvedValue(undefined);

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({ revoked: true });
        expect(revokeToken).toHaveBeenCalledWith({ token: 'access-token-value' });
    });

    it('treats an already-invalid token as revoked', async () => {
        getGoogleCredentialByConnection.mockResolvedValue(googleCredential());
        revokeToken.mockRejectedValue(
            new GoogleOAuthClientError(
                'Google OAuth token revocation failed with status 400',
                400,
                {
                    error: 'invalid_token'
                }
            )
        );

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({ revoked: true });
    });

    it('reports a real Google failure instead of claiming success', async () => {
        getGoogleCredentialByConnection.mockResolvedValue(googleCredential());
        revokeToken.mockRejectedValue(
            new GoogleOAuthClientError('Google OAuth token revocation failed with status 503', 503)
        );

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result.revoked).toBe(false);
        expect(result.revoked === false && result.reason).toContain('503');
    });

    it('never leaks the token into the failure reason', async () => {
        getGoogleCredentialByConnection.mockResolvedValue(googleCredential());
        revokeToken.mockRejectedValue(new Error('network unreachable'));

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result.revoked).toBe(false);
        expect(result.revoked === false && result.reason).not.toContain('refresh-token-value');
        expect(result.revoked === false && result.reason).not.toContain('access-token-value');
    });

    it('reports a failure when the stored credential cannot be read', async () => {
        getGoogleCredentialByConnection.mockRejectedValue(new Error('vault key missing'));

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result.revoked).toBe(false);
        expect(result.revoked === false && result.reason).toContain('vault key missing');
        expect(revokeToken).not.toHaveBeenCalled();
    });

    it('fails closed when the connection cannot be found (HOS-4084)', async () => {
        getGoogleCredentialByConnection.mockResolvedValue(null);

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-gone',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result.revoked).toBe(false);
        expect(result.revoked === false && result.reason).toContain('no google connection');
        expect(revokeToken).not.toHaveBeenCalled();
    });
});

describe('calendarConnectionRevocationAdapter — last account connection (HOS-4082)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getGoogleCredentialByConnection.mockResolvedValue(googleCredential());
        revokeToken.mockResolvedValue(undefined);
        deleteConnectionByCredential.mockResolvedValue(true);
    });

    it('skips Google when another active connection shares the account', async () => {
        findAccountRevocationContext.mockResolvedValue({
            ownDigest: 'account-1',
            siblingDigests: ['account-1']
        });

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({
            revoked: false,
            closedLocally: true,
            reason: 'another active connection uses the same google account'
        });
        expect(revokeToken).not.toHaveBeenCalled();
        expect(deleteConnectionByCredential).toHaveBeenCalledWith({
            db: {},
            connectionId: 'conn-1',
            credentialMark: { accessTokenIv: 'access-iv', refreshTokenIv: 'refresh-iv' }
        });
    });

    it('skips Google when the connection has no account digest', async () => {
        findAccountRevocationContext.mockResolvedValue({ ownDigest: null, siblingDigests: [] });

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({
            revoked: false,
            closedLocally: true,
            reason: 'the google account of this connection is not known'
        });
        expect(revokeToken).not.toHaveBeenCalled();
        expect(deleteConnectionByCredential).toHaveBeenCalledWith({
            db: {},
            connectionId: 'conn-1',
            credentialMark: { accessTokenIv: 'access-iv', refreshTokenIv: 'refresh-iv' }
        });
    });

    it('skips Google when another active connection has no digest', async () => {
        findAccountRevocationContext.mockResolvedValue({
            ownDigest: 'account-1',
            siblingDigests: [null]
        });

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({
            revoked: false,
            closedLocally: true,
            reason: 'another active connection may use the same google account'
        });
        expect(revokeToken).not.toHaveBeenCalled();
        expect(deleteConnectionByCredential).toHaveBeenCalledWith({
            db: {},
            connectionId: 'conn-1',
            credentialMark: { accessTokenIv: 'access-iv', refreshTokenIv: 'refresh-iv' }
        });
    });

    it.each([
        ['is refused', () => deleteConnectionByCredential.mockRejectedValue(new Error('db down'))],
        ['finds another credential', () => deleteConnectionByCredential.mockResolvedValue(false)]
    ])('does not claim a local close when the delete %s', async (_label, arrange) => {
        findAccountRevocationContext.mockResolvedValue({ ownDigest: null, siblingDigests: [] });
        arrange();

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result).toEqual({ revoked: false, reason: expect.any(String) });
        expect(revokeToken).not.toHaveBeenCalled();
    });

    it('keeps the credential when Google was asked, whatever it answered', async () => {
        findAccountRevocationContext.mockResolvedValue({
            ownDigest: 'account-1',
            siblingDigests: ['account-2']
        });
        const input = {
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        };

        expect(await calendarConnectionRevocationAdapter.revoke(input)).toEqual({ revoked: true });
        revokeToken.mockRejectedValue(new Error('network unreachable'));
        expect(await calendarConnectionRevocationAdapter.revoke(input)).toMatchObject({
            revoked: false
        });

        expect(deleteConnectionByCredential).not.toHaveBeenCalled();
    });

    it('reports a failure when the sibling lookup itself fails', async () => {
        findAccountRevocationContext.mockRejectedValue(new Error('db down'));

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });

        expect(result.revoked).toBe(false);
        expect(revokeToken).not.toHaveBeenCalled();
    });
});

describe('calendarConnectionRevocationAdapter — iCal providers', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each([
        OccupancySourceEnum.AIRBNB,
        OccupancySourceEnum.BOOKING,
        OccupancySourceEnum.OTHER
    ])('reports %s as NOT revoked, with the reason recorded', async (provider) => {
        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider
        });

        expect(result.revoked).toBe(false);
        expect(result.revoked === false && result.reason).toContain('iCal feed');
        // No Google call is made for an iCal provider.
        expect(revokeToken).not.toHaveBeenCalled();
        expect(getGoogleCredentialByConnection).not.toHaveBeenCalled();
    });
});

/**
 * The `switch` used to enumerate what to handle and wave everything else
 * through as `{ revoked: true }` — a gate by exclusion, which fails OPEN.
 *
 * The failure that invites is specific and silent: add `VRBO` or `EXPEDIA` to
 * `OccupancySourceEnum` — real OAuth providers with real grants — and the
 * adapter reports a successful revocation without calling anyone, the cascade
 * counts it in `revoked`, nothing is stamped on the row, and the log line reads
 * "Revoked calendar credential". That is the exact lie this feature exists to
 * refuse, arriving through the door the `default` left open.
 *
 * So `MANUAL` is now an explicit case and `default` fails closed. The
 * enum-completeness test below is what keeps it that way: it enumerates
 * `OccupancySourceEnum` from the schema package rather than restating it, so a
 * value added there without a matching `case` lands in `default` and is
 * asserted to fail closed — without anyone having to remember this file.
 */
describe('calendarConnectionRevocationAdapter — unknown providers fail CLOSED', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('reports MANUAL as revoked — there is no connection and no credential', async () => {
        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.MANUAL
        });

        expect(result).toEqual({ revoked: true });
        expect(revokeToken).not.toHaveBeenCalled();
        expect(getGoogleCredentialByConnection).not.toHaveBeenCalled();
    });

    it('has an EXPLICIT case for every value of OccupancySourceEnum', async () => {
        // The fail-closed test below proves a new enum value cannot be waved
        // through as revoked. It does NOT prove anybody NOTICES it exists:
        // `VRBO` added to the enum lands in `default`, is reported as a
        // failure, and stamps REVOCATION_FAILED on every delete forever while
        // looking like ordinary operation — a real OAuth provider nobody ever
        // got around to implementing.
        //
        // So this asserts the stronger property: every enum value is handled by
        // NAME. Adding one fails here, and the failure names it.
        // Arrange: Google's credential row absent, so its branch resolves
        // without an HTTP call.
        getGoogleCredentialByConnection.mockResolvedValue(null);

        // Act
        const unhandled: string[] = [];
        for (const provider of Object.values(OccupancySourceEnum)) {
            const result = await calendarConnectionRevocationAdapter.revoke({
                connectionId: 'conn-1',
                provider
            });
            if (!result.revoked && result.reason.includes('unknown provider')) {
                unhandled.push(provider);
            }
        }

        // Assert
        expect(unhandled).toEqual([]);
    });

    it('reports a provider the switch does not know as NOT revoked', async () => {
        // Stands in for the `VRBO` somebody adds to the enum next year without
        // touching this adapter.
        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: 'VRBO' as OccupancySourceEnum
        });

        expect(result.revoked).toBe(false);
        expect(result.revoked === false && result.reason).toContain('unknown provider');
        expect(revokeToken).not.toHaveBeenCalled();
    });

    it('answers revoked:true without calling a provider for MANUAL only, across the WHOLE enum', async () => {
        // Arrange: Google's credential row is absent, so its branch cannot close anything.
        // Every value other than MANUAL must justify itself.
        getGoogleCredentialByConnection.mockResolvedValue(null);

        // Act
        const revokedTrue: string[] = [];
        for (const provider of Object.values(OccupancySourceEnum)) {
            const result = await calendarConnectionRevocationAdapter.revoke({
                connectionId: 'conn-1',
                provider
            });
            if (result.revoked) {
                revokedTrue.push(provider);
            } else {
                // A failure without a reason is a failure nobody can act on.
                expect(result.reason.length).toBeGreaterThan(0);
            }
        }

        // Assert: MANUAL is unconditionally true. Anything else appearing here is a
        // value silently taking the fail-open path.
        expect(revokedTrue).toEqual([OccupancySourceEnum.MANUAL]);
    });
});
