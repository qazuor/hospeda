import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { PUBLICATION_LIMIT_KEYS } from '@repo/verticals';
import { expect, it, vi } from 'vitest';

const listings = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => ({}),
    listingPublicationModel: {
        listByOwner: async () => listings.rows,
        readPublicationInstants: async () => new Map()
    }
}));

import { previewDowngradeSurplus } from '../../../../src/services/billing/subscription/downgrade-surplus-preview';

const effectiveAt = new Date('2027-01-13T12:00:00.000Z');

it.each([
    [4, 0],
    [1, 2],
    [null, 0]
])('counts the surplus over the limit held after the change (%s)', async (limit, surplusCount) => {
    listings.rows = [1, 2, 3].map((day) => ({
        id: `listing-${day}`,
        family: 'SINGLE',
        createdAt: new Date(Date.UTC(2026, 0, day)),
        publicationStatus: PublicationStatusEnum.PUBLISHED
    }));
    const limitAfterPlanChange = vi.fn().mockResolvedValue(limit);

    const preview = await previewDowngradeSurplus(
        {
            userId: 'owner-1',
            vertical: VerticalEnum.ACCOMMODATION,
            targetPlanVersionId: 'target',
            effectiveAt
        },
        { limitAfterPlanChange }
    );

    expect(preview).toMatchObject({ applicable: true, targetLimit: limit, surplusCount });
    expect(limitAfterPlanChange).toHaveBeenCalledWith({
        userId: 'owner-1',
        vertical: VerticalEnum.ACCOMMODATION,
        key: PUBLICATION_LIMIT_KEYS.accommodation,
        targetPlanVersionId: 'target',
        effectiveAt
    });
});
