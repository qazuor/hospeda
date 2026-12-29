/**
 * Revoking a calendar grant closes the grant of ONE connection (HOS-4084).
 *
 * The units of a listing may each hold their own Google grant. Only the database model, the
 * vault and Google are faked here: the adapter and the credential repository are the real
 * ones, so the test covers which stored credential reaches Google.
 */
import { OccupancySourceEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rows, revokeToken } = vi.hoisted(() => ({
    rows: new Map<string, Record<string, unknown>>(),
    revokeToken: vi.fn()
}));

vi.mock('@repo/db', () => ({
    accommodationCalendarSyncModel: { findById: async (id: string) => rows.get(id) ?? null },
    // HOS-4082: this file pins the HOS-4084 contract (which credential reaches Google), so the
    // account rule is stubbed to "last connection, no sibling" and covered by its own tests.
    findAccountRevocationContext: async () => ({ ownDigest: 'account-1', siblingDigests: [] }),
    getDb: () => ({})
}));

vi.mock('../../../src/utils/oauth-vault.js', () => ({
    encryptSecret: vi.fn(),
    decryptSecret: ({ ciphertext }: { ciphertext: string }) => ({
        plaintext: ciphertext.replace(/^enc:/, '')
    })
}));

vi.mock('../../../src/services/google-calendar/google-oauth-client.js', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../src/services/google-calendar/google-oauth-client.js')
    >()),
    revokeToken
}));

import { calendarConnectionRevocationAdapter } from '../../../src/services/calendar-sync/calendar-connection-revocation.adapter.js';

/** Stores a Google connection whose tokens carry its own label. */
const store = (label: string, unitId: string | null) =>
    rows.set(`conn-${label}`, {
        id: `conn-${label}`,
        accommodationId: 'listing-1',
        unitId,
        provider: OccupancySourceEnum.GOOGLE_CALENDAR,
        accessTokenCiphertext: `enc:access-${label}`,
        accessTokenIv: 'iv',
        accessTokenAuthTag: 'tag',
        refreshTokenCiphertext: `enc:refresh-${label}`,
        refreshTokenIv: 'iv',
        refreshTokenAuthTag: 'tag',
        isActive: false,
        createdById: 'host-1'
    });

const revokeGoogle = (connectionId: string) =>
    calendarConnectionRevocationAdapter.revoke({
        connectionId,
        provider: OccupancySourceEnum.GOOGLE_CALENDAR
    });

describe('revocation of one connection (HOS-4084)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        revokeToken.mockResolvedValue(undefined);
        rows.clear();
        store('coral', 'unit-coral');
        store('ceibo', 'unit-ceibo');
    });

    it('revokes a unit with its own credential and leaves the sibling alone', async () => {
        const coralBefore = structuredClone(rows.get('conn-coral'));

        const result = await revokeGoogle('conn-ceibo');

        expect(result).toEqual({ revoked: true });
        expect(revokeToken.mock.calls).toEqual([[{ token: 'refresh-ceibo' }]]);
        expect(rows.get('conn-coral')).toEqual(coralBefore);
    });

    it('revokes a common listing as before', async () => {
        store('common', null);

        expect(await revokeGoogle('conn-common')).toEqual({ revoked: true });
        expect(revokeToken.mock.calls).toEqual([[{ token: 'refresh-common' }]]);
    });

    it.each([
        ['does not exist', 'conn-unknown'],
        ['belongs to another provider', 'conn-feed']
    ])('does not claim a revocation when the connection %s', async (_label, connectionId) => {
        rows.set('conn-feed', {
            ...rows.get('conn-coral'),
            id: 'conn-feed',
            provider: OccupancySourceEnum.AIRBNB
        });

        const result = await revokeGoogle(connectionId);

        expect(result.revoked).toBe(false);
        expect(revokeToken).not.toHaveBeenCalled();
    });

    it('does not claim a revocation when the stored credential cannot be used', async () => {
        rows.set('conn-ceibo', { ...rows.get('conn-ceibo'), accessTokenCiphertext: null });

        const result = await revokeGoogle('conn-ceibo');

        expect(result.revoked).toBe(false);
        expect(revokeToken).not.toHaveBeenCalled();
    });
});
