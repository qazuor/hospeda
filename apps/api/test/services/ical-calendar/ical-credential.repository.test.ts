/**
 * iCal Feed Credential Repository Tests (HOS-162 Phase 3 — Layer C)
 *
 * Unit tests for the encrypt/decrypt bridge between the encryption-agnostic
 * `accommodationCalendarSyncModel` and apps/api's OAuth vault, mirroring
 * `google-calendar-credential.repository.test.ts` but for the simpler
 * (no-OAuth, no-refresh-token) iCal feed shape.
 *
 * Mocked collaborators:
 * - `@repo/db` — a stub `accommodationCalendarSyncModel` with spies on
 *   `findByAccommodationAndProvider` and `upsertConnection`.
 * - `../../../src/utils/oauth-vault.js` — deterministic `encryptSecret` /
 *   `decryptSecret` so the ciphertext↔plaintext mapping is assertable
 *   without real crypto (also exercises a real encrypt→decrypt round trip).
 *
 * Scenarios covered (AAA pattern):
 * 1. getIcalCredential returns null when no row exists.
 * 2. getIcalCredential decrypts the feed URL and maps connection state.
 * 3. saveIcalConnection encrypts the feed URL and delegates to
 *    upsertConnection with every OAuth-only column explicitly null.
 * 4. Encrypt→decrypt round trip: a feed URL saved then read back resolves
 *    to the exact original plaintext.
 *
 * @module test/services/ical-calendar/ical-credential.repository
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getIcalCredential,
    getIcalCredentialByConnection,
    saveIcalConnection
} from '../../../src/services/ical-calendar/ical-credential.repository.js';

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const {
    mockFindByAccommodationAndProvider,
    mockFindById,
    mockUpsertConnection,
    mockSaveUnlessConnected
} = vi.hoisted(() => ({
    mockFindByAccommodationAndProvider: vi.fn(),
    mockFindById: vi.fn(),
    mockUpsertConnection: vi.fn().mockResolvedValue({}),
    mockSaveUnlessConnected: vi.fn(({ save }: { save: (tx: string) => unknown }) => save('tx'))
}));

vi.mock('@repo/db', () => ({
    accommodationCalendarSyncModel: {
        findByAccommodationAndProvider: mockFindByAccommodationAndProvider,
        findById: mockFindById,
        upsertConnection: mockUpsertConnection
    }
}));

// The rule itself is covered on a real database (duplicate-feed.integration.test.ts).
vi.mock('../../../src/services/calendar-sync/calendar-duplicate-check.js', () => ({
    saveUnlessConnected: mockSaveUnlessConnected
}));
vi.mock('../../../src/services/calendar-sync/calendar-feed-digest.js', () => ({
    assertNotOwnExport: vi.fn(),
    buildIcalFeedDigest: ({ provider, feedUrl }: { provider: string; feedUrl: string }) =>
        `digest:${provider}:${feedUrl}`,
    buildGoogleFeedDigest: ({ calendarId }: { calendarId: string }) => `digest:${calendarId}`
}));

// Deterministic vault: ciphertext = `enc:<plaintext>`, reversed on decrypt.
vi.mock('../../../src/utils/oauth-vault.js', () => ({
    encryptSecret: vi.fn(({ plaintext }: { plaintext: string }) => ({
        ciphertext: `enc:${plaintext}`,
        iv: `iv:${plaintext}`,
        authTag: `tag:${plaintext}`
    })),
    decryptSecret: vi.fn(({ ciphertext }: { ciphertext: string }) => ({
        plaintext: ciphertext.replace(/^enc:/, '')
    }))
}));

const ACCOMMODATION_ID = 'acc-1234';
const AIRBNB_FEED_URL = 'https://www.airbnb.com/calendar/ical/12345.ics?s=abcdef';

describe('ical-credential.repository', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUpsertConnection.mockResolvedValue({});
    });

    describe('getIcalCredential', () => {
        it('should return null when no connection row exists', async () => {
            // Arrange
            mockFindByAccommodationAndProvider.mockResolvedValue(null);

            // Act
            const result = await getIcalCredential({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            // Assert
            expect(result).toBeNull();
            expect(mockFindByAccommodationAndProvider).toHaveBeenCalledWith({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: 'AIRBNB'
            });
        });

        it('should decrypt the feed URL and map connection state', async () => {
            // Arrange
            mockFindByAccommodationAndProvider.mockResolvedValue({
                id: 'conn-1',
                unitId: null,
                accessTokenCiphertext: `enc:${AIRBNB_FEED_URL}`,
                accessTokenIv: 'iv',
                refreshTokenIv: null,
                accessTokenAuthTag: 'tag',
                isActive: true,
                feedDigest: null,
                createdById: 'host-1'
            });

            // Act
            const result = await getIcalCredential({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            // Assert
            expect(result).toEqual({
                connectionId: 'conn-1',
                unitId: null,
                feedUrl: AIRBNB_FEED_URL,
                isActive: true,
                hasFeedDigest: false,
                credentialMark: { accessTokenIv: 'iv', refreshTokenIv: null },
                createdById: 'host-1'
            });
        });

        it('should map isActive=false for a deactivated connection', async () => {
            // Arrange
            mockFindByAccommodationAndProvider.mockResolvedValue({
                id: 'conn-1',
                unitId: null,
                accessTokenCiphertext: `enc:${AIRBNB_FEED_URL}`,
                accessTokenIv: 'iv',
                refreshTokenIv: null,
                accessTokenAuthTag: 'tag',
                isActive: false,
                feedDigest: null,
                createdById: 'host-1'
            });

            // Act
            const result = await getIcalCredential({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.BOOKING
            });

            // Assert
            expect(result?.isActive).toBe(false);
        });
    });

    describe('getIcalCredentialByConnection (HOS-4084)', () => {
        const row = {
            id: 'conn-ceibo',
            unitId: 'unit-ceibo',
            provider: 'AIRBNB',
            accessTokenCiphertext: `enc:${AIRBNB_FEED_URL}`,
            accessTokenIv: 'iv',
            refreshTokenIv: null,
            isActive: true,
            feedDigest: null,
            createdById: 'host-1'
        };

        it('decrypts the row of that connection and says which unit it belongs to', async () => {
            mockFindById.mockResolvedValue(row);

            expect(await getIcalCredentialByConnection({ connectionId: 'conn-ceibo' })).toEqual({
                connectionId: 'conn-ceibo',
                unitId: 'unit-ceibo',
                feedUrl: AIRBNB_FEED_URL,
                isActive: true,
                hasFeedDigest: false,
                credentialMark: { accessTokenIv: 'iv', refreshTokenIv: null },
                createdById: 'host-1'
            });
            expect(mockFindById).toHaveBeenCalledWith('conn-ceibo');
        });

        it.each([
            ['the row does not exist', null],
            ['the row is a Google connection', { ...row, provider: 'GOOGLE_CALENDAR' }]
        ])('returns null when %s', async (_label, found) => {
            mockFindById.mockResolvedValue(found);

            expect(await getIcalCredentialByConnection({ connectionId: 'conn-ceibo' })).toBeNull();
        });
    });

    describe('saveIcalConnection', () => {
        it('should encrypt the feed URL and delegate to upsertConnection with OAuth-only columns null', async () => {
            // Act
            await saveIcalConnection({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB,
                feedUrl: AIRBNB_FEED_URL,
                createdById: 'host-1'
            });

            // Assert
            expect(mockUpsertConnection).toHaveBeenCalledTimes(1);
            expect(mockUpsertConnection.mock.calls[0]?.[0]).toEqual({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: 'AIRBNB',
                externalCalendarId: null,
                accessTokenCiphertext: `enc:${AIRBNB_FEED_URL}`,
                accessTokenIv: `iv:${AIRBNB_FEED_URL}`,
                accessTokenAuthTag: `tag:${AIRBNB_FEED_URL}`,
                refreshTokenCiphertext: null,
                refreshTokenIv: null,
                refreshTokenAuthTag: null,
                tokenScope: null,
                tokenExpiresAt: null,
                feedDigest: `digest:AIRBNB:${AIRBNB_FEED_URL}`,
                createdById: 'host-1'
            });
            // Written by the transaction that holds the owner's lock (HOS-4085).
            expect(mockUpsertConnection.mock.calls[0]?.[1]).toBe('tx');
        });

        it('writes nothing when another unit already uses the feed (HOS-4085)', async () => {
            mockSaveUnlessConnected.mockRejectedValueOnce(new Error('already connected'));

            await expect(
                saveIcalConnection({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: 'unit-coral',
                    provider: OccupancySourceEnum.AIRBNB,
                    feedUrl: AIRBNB_FEED_URL,
                    createdById: 'host-1'
                })
            ).rejects.toThrow('already connected');

            expect(mockUpsertConnection).not.toHaveBeenCalled();
        });

        it('should support the OTHER provider (generic iCal feed)', async () => {
            // Act
            await saveIcalConnection({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.OTHER,
                feedUrl: 'https://pms.example.com/feed.ics',
                createdById: 'host-2'
            });

            // Assert
            expect(mockUpsertConnection.mock.calls[0]?.[0]).toMatchObject({
                provider: 'OTHER',
                createdById: 'host-2'
            });
        });
    });

    describe('encrypt/decrypt round trip', () => {
        it('should read back the exact plaintext feed URL that was saved', async () => {
            // Arrange — capture what saveIcalConnection persisted, then feed it
            // straight back into a findByAccommodationAndProvider mock.
            await saveIcalConnection({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.BOOKING,
                feedUrl: AIRBNB_FEED_URL,
                createdById: 'host-1'
            });
            const persisted = mockUpsertConnection.mock.calls[0]?.[0];
            mockFindByAccommodationAndProvider.mockResolvedValue({
                id: 'conn-1',
                unitId: null,
                accessTokenCiphertext: persisted.accessTokenCiphertext,
                accessTokenIv: persisted.accessTokenIv,
                accessTokenAuthTag: persisted.accessTokenAuthTag,
                isActive: true,
                feedDigest: null,
                createdById: 'host-1'
            });

            // Act
            const result = await getIcalCredential({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.BOOKING
            });

            // Assert
            expect(result?.feedUrl).toBe(AIRBNB_FEED_URL);
        });
    });
});
