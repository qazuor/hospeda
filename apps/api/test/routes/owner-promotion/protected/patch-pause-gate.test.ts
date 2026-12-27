/**
 * Owner decision 18 (Mi cuenta UI epic): an accommodation owner WITHOUT
 * `create_promotions` can still pause a promotion, and nothing else. Editing
 * and re-activating keep the plan gate.
 */
import { PermissionEnum, RoleEnum, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../../src/middlewares/response';
import { protectedPatchOwnerPromotionRoute } from '../../../../src/routes/owner-promotion/protected/patch';
import { protectedUpdateOwnerPromotionRoute } from '../../../../src/routes/owner-promotion/protected/update';
import type { AppBindings } from '../../../../src/types';

const OWNER = '11111111-1111-4111-8111-111111111111';
const PROMOTION = '99999999-9999-4999-8999-999999999999';
const LISTING = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
    getById: vi.fn(),
    update: vi.fn(),
    count: vi.fn(),
    effectiveSet: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        OwnerPromotionService: class {
            getById = mocks.getById;
            update = mocks.update;
        }
    };
});

vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();
    return {
        ...original,
        ownerPromotionModel: { countActiveForAccommodationOwner: mocks.count }
    };
});

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));

const promotion = {
    id: PROMOTION,
    slug: 'promo',
    ownerId: OWNER,
    title: 'Promo',
    description: null,
    discountType: 'percentage',
    discountValue: 10,
    minNights: null,
    validFrom: '2026-01-01T00:00:00.000Z',
    validUntil: null,
    maxRedemptions: null,
    currentRedemptions: 0,
    lifecycleState: 'ACTIVE',
    entityType: 'accommodation',
    entityId: LISTING,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
};

function app() {
    const hono = new Hono<AppBindings>();
    hono.onError(createErrorHandler());
    hono.use((ctx, next) => {
        ctx.set('actor', {
            id: OWNER,
            roles: [RoleEnum.HOST],
            permissions: Object.values(PermissionEnum),
            emailVerified: true
        } as never);
        return next();
    });
    hono.route('/case', protectedPatchOwnerPromotionRoute);
    hono.route('/case', protectedUpdateOwnerPromotionRoute);
    return hono;
}

const send = (method: 'PATCH' | 'PUT', body: Record<string, unknown>) =>
    app().request(`/case/${PROMOTION}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
const patch = (body: Record<string, unknown>) => send('PATCH', body);

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getById.mockResolvedValue({ data: promotion });
    mocks.update.mockResolvedValue({ data: { ...promotion, lifecycleState: 'INACTIVE' } });
    // A covered plan WITHOUT create_promotions.
    mocks.effectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: true,
                inheritsTouristVip: false,
                entries: []
            })
    );
});

describe('PATCH /owner-promotions/:id without create_promotions', () => {
    it('pauses the promotion', async () => {
        const response = await patch({ lifecycleState: 'INACTIVE' });

        expect(response.status).toBe(200);
        expect(mocks.update).toHaveBeenCalledTimes(1);
    });

    it('refuses an edit with ENTITLEMENT_REQUIRED', async () => {
        const response = await patch({ title: 'Otra' });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('ENTITLEMENT_REQUIRED');
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('refuses a re-activation', async () => {
        const response = await patch({ lifecycleState: 'ACTIVE' });

        expect(response.status).toBe(403);
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('refuses a pause bundled with another change', async () => {
        const response = await patch({ lifecycleState: 'INACTIVE', title: 'Otra' });

        expect(response.status).toBe(403);
        expect(mocks.update).not.toHaveBeenCalled();
    });
});

describe('PATCH /owner-promotions/:id, activating at the max_active_promotions cap', () => {
    beforeEach(() => {
        mocks.count.mockResolvedValue(1);
        mocks.effectiveSet.mockImplementation(
            async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: true,
                    inheritsTouristVip: false,
                    entries: [
                        { key: 'create_promotions', value: 1, strategy: 'MAX' as const },
                        { key: 'max_active_promotions', value: 1, strategy: 'MAX' as const }
                    ]
                })
        );
    });

    it.each([
        ['a paused', { lifecycleState: 'INACTIVE' }],
        ['a draft', { lifecycleState: 'DRAFT' }]
    ])('refuses to activate %s promotion with LIMIT_REACHED', async (_label, stored) => {
        mocks.getById.mockResolvedValue({ data: { ...promotion, ...stored } });

        const response = await patch({ lifecycleState: 'ACTIVE' });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('LIMIT_REACHED');
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('refuses to renew an expired promotion through PATCH validUntil with LIMIT_REACHED', async () => {
        mocks.getById.mockResolvedValue({
            data: { ...promotion, validUntil: '2026-02-01T00:00:00.000Z' }
        });

        const response = await patch({ validUntil: '2999-01-01T00:00:00.000Z' });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('LIMIT_REACHED');
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('refuses to re-activate a paused promotion through PUT with LIMIT_REACHED', async () => {
        mocks.getById.mockResolvedValue({ data: { ...promotion, lifecycleState: 'INACTIVE' } });

        const response = await send('PUT', { lifecycleState: 'ACTIVE' });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('LIMIT_REACHED');
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('refuses to activate a paused promotion with a future start at the cap', async () => {
        mocks.getById.mockResolvedValue({
            data: {
                ...promotion,
                lifecycleState: 'INACTIVE',
                validFrom: '2999-01-01T00:00:00.000Z'
            }
        });

        const response = await patch({ lifecycleState: 'ACTIVE' });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('LIMIT_REACHED');
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it.each([
        ['renames', { title: 'Renamed offer' }],
        ['starts today', { validFrom: '2026-01-01T00:00:00.000Z' }]
    ])('still %s a scheduled promotion at the cap: it already holds its slot', async (_label, body) => {
        mocks.getById.mockResolvedValue({
            data: { ...promotion, validFrom: '2999-01-01T00:00:00.000Z' }
        });

        const response = await patch(body);

        expect(response.status).toBe(200);
    });

    it('still edits a promotion that already holds its slot', async () => {
        const response = await patch({ title: 'Otra' });

        expect(response.status).toBe(200);
        expect(mocks.update).toHaveBeenCalledTimes(1);
    });
});
