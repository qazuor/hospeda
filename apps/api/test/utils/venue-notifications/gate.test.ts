/**
 * HOS-2266: the venue notification gate. True only with the key AND PUBLISHED AND
 * not deleted; fail closed; one lookup per distinct owner.
 */
import { VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const OWNER_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const KEY = 'venue_event_notifications';

const mockEffectiveSet = vi.fn();

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mockEffectiveSet })
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { readVenueNotificationGate } = await import('../../../src/utils/venue-notifications/gate');

const setWith = (userId: string, keys: readonly string[]) =>
    rehydrateEffectiveSet({
        version: 1,
        userId,
        vertical: VerticalEnum.VENUE,
        hasLiveNonTrialTitle: false,
        inheritsTouristVip: false,
        entries: keys.map((key) => ({ key, value: 1, strategy: 'MAX' as const }))
    });

const venue = (id: string, ownerId: string, over: Record<string, unknown> = {}) => ({
    id,
    ownerId,
    publicationStatus: 'PUBLISHED',
    deletedAt: null,
    ...over
});

beforeEach(() => {
    vi.clearAllMocks();
    mockEffectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
        setWith(userId, userId === OWNER_A ? [KEY] : [])
    );
});

describe('readVenueNotificationGate', () => {
    it('is true for a published, live venue whose owner holds the key', async () => {
        const gate = await readVenueNotificationGate({ venues: [venue('v1', OWNER_A)] });

        expect(gate.get('v1')).toBe(true);
    });

    it('is false when the owner plan lacks the key', async () => {
        const gate = await readVenueNotificationGate({ venues: [venue('v1', OWNER_B)] });

        expect(gate.get('v1')).toBe(false);
    });

    it('is false for a venue that is not PUBLISHED, without reading the plan', async () => {
        const gate = await readVenueNotificationGate({
            venues: [venue('v1', OWNER_A, { publicationStatus: 'DRAFT' })]
        });

        expect(gate.get('v1')).toBe(false);
        expect(mockEffectiveSet).not.toHaveBeenCalled();
    });

    it('is false for a deleted venue', async () => {
        const gate = await readVenueNotificationGate({
            venues: [venue('v1', OWNER_A, { deletedAt: new Date() })]
        });

        expect(gate.get('v1')).toBe(false);
    });

    it('fails closed when the effective set lookup throws', async () => {
        mockEffectiveSet.mockRejectedValue(new Error('db down'));

        const gate = await readVenueNotificationGate({ venues: [venue('v1', OWNER_A)] });

        expect(gate.get('v1')).toBe(false);
    });

    it('is false for an owner whose effective set holds nothing', async () => {
        mockEffectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
            setWith(userId, [])
        );

        const gate = await readVenueNotificationGate({ venues: [venue('v1', OWNER_A)] });

        expect(gate.get('v1')).toBe(false);
    });

    it('does ONE lookup per distinct owner and answers every venue', async () => {
        const gate = await readVenueNotificationGate({
            venues: [venue('v1', OWNER_A), venue('v2', OWNER_A), venue('v3', OWNER_B)]
        });

        expect(mockEffectiveSet).toHaveBeenCalledTimes(2);
        expect([gate.get('v1'), gate.get('v2'), gate.get('v3')]).toEqual([true, true, false]);
    });

    it('asks the VENUE vertical', async () => {
        await readVenueNotificationGate({ venues: [venue('v1', OWNER_A)] });

        expect(mockEffectiveSet).toHaveBeenCalledWith({
            userId: OWNER_A,
            vertical: VerticalEnum.VENUE
        });
    });
});
