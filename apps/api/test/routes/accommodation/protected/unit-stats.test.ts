/**
 * GET /units/stats (HOS-4123): the order of its answers (401, 400, 404, 403, 422) and who it asks.
 * What it counts is in `packages/service-core/test/integration/services/unit-stats.integration.test.ts`.
 */
import type { OwnerUnitStats } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const PATH = `/${LISTING}/units/stats`;

const state = vi.hoisted(() => ({
    owner: '' as string | null,
    /** Keys of the plan of each user. */
    keys: {} as Record<string, string[]>
}));
vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        getListingAccessPorts: () => ({
            loadFacts: async () => ({
                facts: state.owner
                    ? {
                          ownerId: state.owner,
                          publicationStatus: 'PUBLISHED',
                          businessLines: ['standard']
                      }
                    : null,
                ownerId: state.owner
            }),
            billing: { coverage: async () => ({ covered: false, sources: [] }) },
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: (state.keys[userId] ?? []).map((key) => ({
                        key,
                        value: 1,
                        strategy: 'MAX' as const
                    }))
                })
        })
    };
});

// One `ServiceError` for the source and the `/types` entry (see units.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { unitStatsService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);
const get = vi.spyOn(unitStatsService, 'get');

const STATS: OwnerUnitStats = {
    from: '2030-04-11',
    to: '2030-05-10',
    unitNoun: 'CABIN',
    totals: { inquiries: 7, whatsappClicks: 3, occupancyPct: 41.7 },
    generalInquiries: 4,
    groups: [
        {
            groupId: GROUP,
            name: 'Para 4',
            opened: 12,
            inquiries: 3,
            whatsappClicks: 2,
            occupiedNights: 0,
            possibleNights: 0,
            occupancyPct: null
        }
    ]
};

const person = (permissions: readonly PermissionEnum[] = [], emailVerified = true) => ({
    id: OWNER,
    roles: [],
    permissions,
    emailVerified
});
function request(path = PATH, actor: object = person()) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', actor as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(path, { headers: { 'user-agent': 'vitest' } });
}
const errorOf = async (response: Response) => (await response.json()).error;

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.keys = { [OWNER]: ['view_unit_stats'] };
    get.mockResolvedValue({ data: STATS });
});

describe('GET /{id}/units/stats', () => {
    it.each(['', '?days=30'])('answers the owner with %j (AC-13.2)', async (query) => {
        const response = await request(`${PATH}${query}`);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual(STATS);
        expect(get).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            days: 30
        });
    });

    it('answers 403 ENTITLEMENT_REQUIRED without view_unit_stats, whatever else the plan has (AC-13.5)', async () => {
        state.keys = { [OWNER]: ['view_basic_stats', 'view_advanced_stats'] };
        const response = await request();

        expect(response.status).toBe(403);
        expect(await errorOf(response)).toMatchObject({
            code: 'ENTITLEMENT_REQUIRED',
            details: { entitlementKey: 'view_unit_stats' }
        });
        expect(get).not.toHaveBeenCalled();
    });

    it('answers 401 to a guest, before looking at the period', async () => {
        expect((await request(`${PATH}?days=7`, createGuestActor())).status).toBe(401);
        expect(get).not.toHaveBeenCalled();
    });

    it.each(['7', '31', '0', 'x', ''])('answers 400 for days=%j', async (days) => {
        state.owner = STRANGER;
        expect((await request(`${PATH}?days=${days}`)).status).toBe(400);
        expect(get).not.toHaveBeenCalled();
    });

    it('answers the same 404 for a listing of somebody else and for a missing one, without the plan too', async () => {
        state.keys = {};
        const answers = [];
        for (const owner of [STRANGER, null]) {
            state.owner = owner;
            const response = await request();
            expect(response.status).toBe(404);
            answers.push(await errorOf(response));
        }
        expect(answers[0]).toEqual(answers[1]);
        expect(get).not.toHaveBeenCalled();
    });

    it('answers 422 FAMILY_HAS_NO_UNITS for a common listing, after the plan', async () => {
        get.mockResolvedValue({
            error: new ServiceError('FAMILY_HAS_NO_UNITS' as never, 'A common listing has no units')
        } as never);
        const response = await request();
        expect(response.status).toBe(422);
        expect((await errorOf(response)).code).toBe('FAMILY_HAS_NO_UNITS');

        state.keys = {};
        expect((await request()).status).toBe(403);
    });

    it('is a read: it does not ask for a verified email', async () => {
        expect((await request(PATH, person([], false))).status).toBe(200);
    });

    it('asks support for the plan of the owner, not for their own', async () => {
        const support = person([
            PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
            PermissionEnum.ACCOMMODATION_VIEW_ALL
        ]);
        state.owner = STRANGER;
        expect((await request(PATH, support)).status).toBe(403);

        state.keys = { [STRANGER]: ['view_unit_stats'] };
        expect((await request(PATH, support)).status).toBe(200);
    });
});
