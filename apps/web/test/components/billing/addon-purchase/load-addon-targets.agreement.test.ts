/** HOS-3585 (AC-7.11): an agreement vertical lists no add-on destination. */
import type { AddonOffersResponse } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    loadListingTargets,
    loadSubscriptionTargets
} from '@/components/billing/addon-purchase/load-addon-targets';

const { listMine, listingNotices } = vi.hoisted(() => ({
    listMine: vi.fn(),
    listingNotices: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine },
    publishApi: { listingNotices }
}));

/** What the API sends an owner with an agreement on `venue`: that vertical is already gone. */
const offer = {
    productId: '123e4567-e89b-42d3-a456-426614174001',
    compatibleVerticals: ['accommodation'],
    alreadyGrantedVerticals: []
} as unknown as AddonOffersResponse['items'][number];

beforeEach(() => {
    vi.clearAllMocks();
});

describe('add-on destinations of an owner with an agreement on venue', () => {
    it('lists the paid subscription and not the agreement child', async () => {
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [
                    {
                        id: 'paid',
                        vertical: 'accommodation',
                        status: 'ACTIVE',
                        plan: { name: 'A' }
                    },
                    { id: 'child', vertical: 'venue', status: 'ACTIVE', plan: { name: 'B' } }
                ]
            }
        });

        const { items } = await loadSubscriptionTargets({ offer, fallbackMessage: 'error' });

        expect(items.map((item) => item.id)).toEqual(['paid']);
    });

    it('never asks for the listings of the agreement vertical', async () => {
        listingNotices.mockResolvedValue({ ok: true, data: { items: [] } });

        await loadListingTargets({ offer, fallbackMessage: 'error' });

        expect(listingNotices.mock.calls).toEqual([[{ vertical: 'accommodation' }]]);
    });
});
