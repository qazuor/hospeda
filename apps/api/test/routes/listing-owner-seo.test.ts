import { PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../src/middlewares/response';
import { protectedPatchExperienceRoute } from '../../src/routes/experience/protected/patch';
import { protectedPatchVenueRoute } from '../../src/routes/venue/protected/patch';
import type { AppBindings } from '../../src/types';
import { createGuestActor } from '../../src/utils/actor';

const mocks = vi.hoisted(() => ({ loadFacts: vi.fn(), updateOwn: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    VenueService: class {
        updateOwn = mocks.updateOwn;
    },
    ExperienceService: class {
        updateOwn = mocks.updateOwn;
    }
}));

vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: {
            coverage: async () => ({
                covered: true,
                sources: [
                    {
                        type: 'BASE',
                        scope: 'VERTICAL',
                        target: null,
                        reference: { kind: 'PLAN_VERSION', planVersionId: 'basic' },
                        since: new Date('2025-01-01'),
                        until: 'NEVER_EXPIRES',
                        charged: null,
                        floor: null
                    }
                ]
            })
        },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: true,
                inheritsTouristVip: false,
                entries: [
                    {
                        key: VERTICAL_EDIT_KEY[vertical as keyof typeof VERTICAL_EDIT_KEY],
                        value: 1,
                        strategy: 'MAX'
                    }
                ]
            })
    })
}));

const VERTICAL_EDIT_KEY = {
    [VerticalEnum.VENUE]: 'edit_venue_info',
    [VerticalEnum.EXPERIENCE]: 'edit_experience_info'
} as const;
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const seo = { title: 'A custom title for this local listing', description: '' };

describe.each([
    {
        vertical: VerticalEnum.VENUE,
        plural: 'venues',
        route: protectedPatchVenueRoute,
        line: 'food',
        type: 'CAFE',
        permission: PermissionEnum.VENUE_EDIT_OWN
    },
    {
        vertical: VerticalEnum.EXPERIENCE,
        plural: 'experiences',
        route: protectedPatchExperienceRoute,
        line: 'standard',
        type: 'CULTURAL_TOUR',
        permission: PermissionEnum.EXPERIENCE_EDIT_OWN
    }
])('owner SEO PATCH for $vertical', ({ plural, route, line, type, permission }) => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.loadFacts.mockResolvedValue({
            facts: {
                ownerId: OWNER,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: [line]
            },
            ownerId: OWNER
        });
        mocks.updateOwn.mockResolvedValue({
            data: {
                id: LISTING,
                slug: 'test-listing',
                name: 'Test listing',
                type,
                summary: 'A summary for this test listing.',
                description: 'A description of the test listing that visitors can read.',
                destinationId: LISTING,
                ownerId: OWNER,
                createdById: OWNER,
                updatedById: OWNER,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: [line],
                priceFrom: 1000,
                priceUnit: 'per_person',
                isPriceOnRequest: false,
                createdAt: new Date('2026-12-01'),
                updatedAt: new Date('2026-12-01'),
                seo
            }
        });
    });

    function request({ actorId, body }: { actorId?: string; body: unknown }) {
        const app = new Hono<AppBindings>();
        app.onError(createErrorHandler());
        app.use((ctx, next) => {
            ctx.set(
                'actor',
                actorId
                    ? { id: actorId, roles: [], permissions: [permission], emailVerified: true }
                    : createGuestActor()
            );
            return next();
        });
        const base = `/api/v1/protected/${plural}`;
        app.route(base, route);
        return app.request(`${base}/${LISTING}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
    }

    it('passes the owner SEO updates and clears to the service with only the ordinary edit capability', async () => {
        const response = await request({ actorId: OWNER, body: { seo } });

        expect(await response.json()).toMatchObject({ success: true, data: { seo } });
        expect(response.status).toBe(200);
        expect(mocks.updateOwn).toHaveBeenCalledExactlyOnceWith(
            LISTING,
            { seo },
            expect.objectContaining({ id: OWNER })
        );
    });

    it.each([
        { actorId: OTHER, body: { seo }, status: 404, code: 'NOT_FOUND' },
        { actorId: undefined, body: { seo }, status: 401, code: 'UNAUTHORIZED' },
        {
            actorId: OWNER,
            body: { seo: { title: 'Too short' } },
            status: 400,
            code: 'VALIDATION_ERROR'
        },
        {
            actorId: OWNER,
            body: { seo: { description: 'x'.repeat(161) } },
            status: 400,
            code: 'VALIDATION_ERROR'
        }
    ])('returns $status $code without writing', async ({ actorId, body, status, code }) => {
        const response = await request({ actorId, body });

        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ success: false, error: { code } });
        expect(mocks.updateOwn).not.toHaveBeenCalled();
    });
});
