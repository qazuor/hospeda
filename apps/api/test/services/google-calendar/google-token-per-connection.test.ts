/**
 * The token refresh is shared per CONNECTION, not per listing (HOS-4084).
 *
 * Two units of one listing may be connected to different Google accounts. While the
 * single-flight map was keyed by listing, the second unit received the token of the first
 * one's account. Only the database model, the vault and Google are faked here: the
 * credential repository is the real one, so the test covers which row is read and written.
 */
import { OccupancySourceEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFindById, mockUpdateTokens, mockRefreshAccessToken } = vi.hoisted(() => ({
    mockFindById: vi.fn(),
    mockUpdateTokens: vi.fn(),
    mockRefreshAccessToken: vi.fn()
}));

vi.mock('@repo/db', () => ({
    accommodationCalendarSyncModel: { findById: mockFindById, updateTokens: mockUpdateTokens }
}));

vi.mock('../../../src/utils/oauth-vault.js', () => ({
    encryptSecret: ({ plaintext }: { plaintext: string }) => ({
        ciphertext: `enc:${plaintext}`,
        iv: 'iv',
        authTag: 'tag'
    }),
    decryptSecret: ({ ciphertext }: { ciphertext: string }) => ({
        plaintext: ciphertext.replace(/^enc:/, '')
    })
}));

vi.mock('../../../src/services/google-calendar/google-oauth-client.js', () => ({
    refreshAccessToken: mockRefreshAccessToken
}));

import { getValidGoogleToken } from '../../../src/services/google-calendar/google-token.service.js';

/** An expired connection row of the same listing, one per unit. */
const expiredRow = (unit: string) => ({
    id: `conn-${unit}`,
    accommodationId: 'listing-1',
    unitId: `unit-${unit}`,
    provider: OccupancySourceEnum.GOOGLE_CALENDAR,
    accessTokenCiphertext: `enc:old-${unit}`,
    accessTokenIv: 'iv',
    accessTokenAuthTag: 'tag',
    refreshTokenCiphertext: `enc:refresh-${unit}`,
    refreshTokenIv: 'iv',
    refreshTokenAuthTag: 'tag',
    tokenExpiresAt: new Date(Date.now() - 1000),
    isActive: true,
    createdById: 'host-1'
});

describe('single-flight refresh per connection (HOS-4084)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUpdateTokens.mockResolvedValue(undefined);
        mockFindById.mockImplementation(async (id: string) => expiredRow(id.replace('conn-', '')));
        mockRefreshAccessToken.mockImplementation(
            ({ refreshToken }: { refreshToken: string }) =>
                new Promise((resolve) => {
                    setTimeout(
                        () => resolve({ accessToken: `new-of-${refreshToken}`, expiresIn: 3599 }),
                        5
                    );
                })
        );
    });

    it('refreshes once for two overlapping requests of one connection', async () => {
        const tokens = await Promise.all([
            getValidGoogleToken({ connectionId: 'conn-coral' }),
            getValidGoogleToken({ connectionId: 'conn-coral' })
        ]);

        expect(tokens).toEqual(['new-of-refresh-coral', 'new-of-refresh-coral']);
        expect(mockRefreshAccessToken).toHaveBeenCalledTimes(1);
        expect(mockUpdateTokens).toHaveBeenCalledTimes(1);
    });

    it('refreshes each connection of one listing with its own account', async () => {
        const tokens = await Promise.all([
            getValidGoogleToken({ connectionId: 'conn-coral' }),
            getValidGoogleToken({ connectionId: 'conn-ceibo' })
        ]);

        expect(tokens).toEqual(['new-of-refresh-coral', 'new-of-refresh-ceibo']);
        expect(mockRefreshAccessToken).toHaveBeenCalledTimes(2);
        const saved = mockUpdateTokens.mock.calls.map(([input]) => [
            input.connectionId,
            input.accessTokenCiphertext
        ]);
        expect(saved.sort()).toEqual([
            ['conn-ceibo', 'enc:new-of-refresh-ceibo'],
            ['conn-coral', 'enc:new-of-refresh-coral']
        ]);
    });
});
