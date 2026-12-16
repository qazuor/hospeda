import type { VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const mocks = vi.hoisted(() => ({
    getById: vi.fn(),
    findActiveForExperience: vi.fn()
}));

vi.mock('@repo/db', async (importActual) => ({
    ...(await importActual<typeof import('@repo/db')>()),
    ownerPromotionModel: { findActiveForExperience: mocks.findActiveForExperience }
}));

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        ExperienceService: class {
            getById = mocks.getById;
        }
    };
});

/** Stands for the TOURIST floor plan's `max_free_visible_promotions` row (HOS-2589). */
const FREE_QUOTA = 2;

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    {
                        key: 'max_free_visible_promotions',
                        value: FREE_QUOTA,
                        strategy: 'MAX' as const
                    }
                ]
            })
    })
}));

vi.mock('../../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { publicGetExperiencePromotionsRoute } = await import(
    '../../../../src/routes/experience/public/getPromotions.js'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { Hono } = await import('hono');
const EXPERIENCE_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => vi.clearAllMocks());

function makeApp() {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', {
            id: '11111111-1111-4111-8111-111111111111',
            roles: [],
            permissions: []
        } as never);
        return next();
    });
    app.route('/', publicGetExperiencePromotionsRoute);
    return app;
}

describe('GET public experience promotions', () => {
    it('returns currently visible promotion records for a published experience', async () => {
        mocks.getById.mockResolvedValue({ data: { publicationStatus: 'PUBLISHED' } });
        mocks.findActiveForExperience.mockResolvedValue([
            {
                id: '33333333-3333-4333-8333-333333333333',
                title: 'Cena especial',
                description: null,
                discountType: 'percentage',
                discountValue: 20,
                validFrom: new Date('2026-11-01T00:00:00Z'),
                validUntil: null,
                touristAudience: 'plus'
            }
        ]);

        const response = await makeApp().request(`/${EXPERIENCE_ID}/promotions`);

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
            data: {
                items: [{ title: 'Cena especial', discountType: 'percentage', discountValue: 20 }]
            }
        });
    });

    it('returns 404 and skips promotion reads for an unpublished experience', async () => {
        mocks.getById.mockResolvedValue({ data: { publicationStatus: 'DRAFT' } });

        const response = await makeApp().request(`/${EXPERIENCE_ID}/promotions`);

        expect(response.status).toBe(404);
        expect(mocks.findActiveForExperience).not.toHaveBeenCalled();
    });

    it('HOS-2589 AC-10: a non-VIP reader gets at most the free quota in full, never cached', async () => {
        mocks.getById.mockResolvedValue({ data: { publicationStatus: 'PUBLISHED' } });
        mocks.findActiveForExperience.mockResolvedValue(
            Array.from({ length: 5 }, (_, n) => ({
                id: `33333333-3333-4333-8333-33333333333${n}`,
                title: `Promo ${n}`,
                description: null,
                discountType: 'percentage',
                discountValue: 10 + n,
                validFrom: new Date('2026-11-01T00:00:00Z'),
                validUntil: null,
                touristAudience: 'plus'
            }))
        );

        const response = await makeApp().request(`/${EXPERIENCE_ID}/promotions`);
        const body = (await response.json()) as { data: { items: unknown[] } };

        expect(body.data.items).toHaveLength(FREE_QUOTA);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
    });
});
