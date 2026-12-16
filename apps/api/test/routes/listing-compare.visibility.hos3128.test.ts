/**
 * HOS-3128 (round 2): the comparison rows are strictly PUBLIC whoever compares.
 *
 * The service read is replaced by one that runs the REAL view policy
 * (`checkVenueCanViewEntity` / `checkExperienceCanViewEntity`) over fixture rows,
 * with whatever actor the route hands it. An owner's own draft, a foreign draft
 * and a `*_VIEW_ALL` staff permission would pass that policy for the authenticated
 * actor; they must not pass for the compare rows. A listing that was published and
 * then deleted (GONE) is omitted too, without aborting the batch.
 */
import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    checkExperienceCanViewEntity,
    checkVenueCanViewEntity,
    type ServiceError
} from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../src/middlewares/response';
import { compareExperiencesRoute } from '../../src/routes/experience/protected/compare';
import { compareVenuesRoute } from '../../src/routes/venue/protected/compare';
import type { AppBindings } from '../../src/types';

const TOURIST = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const OTHER_OWNER = '77777777-7777-4777-8777-777777777777';
const ID = {
    published: '44444444-4444-4444-8444-444444444441',
    ownDraft: '44444444-4444-4444-8444-444444444442',
    foreignDraft: '44444444-4444-4444-8444-444444444443',
    gone: '44444444-4444-4444-8444-444444444444',
    neverPublishedDeleted: '44444444-4444-4444-8444-444444444445',
    missing: '44444444-4444-4444-8444-444444444446'
} as const;

const mocks = vi.hoisted(() => ({ venueRead: vi.fn(), experienceRead: vi.fn() }));
vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueService: class {
            getById = mocks.venueRead;
        },
        ExperienceService: class {
            getById = mocks.experienceRead;
        }
    };
});
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries:
                    vertical === VerticalEnum.TOURIST
                        ? [
                              {
                                  key: 'can_compare_accommodations',
                                  value: 1,
                                  strategy: 'MAX' as const
                              },
                              { key: 'max_compare_items', value: 5, strategy: 'MAX' as const }
                          ]
                        : []
            })
    })
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../src/utils/listing-catalog-relations', () => ({
    fetchVenueAmenities: vi.fn(async () => []),
    fetchVenueFeatures: vi.fn(async () => []),
    fetchExperienceAmenities: vi.fn(async () => []),
    fetchExperienceFeatures: vi.fn(async () => [])
}));
vi.mock('../../src/utils/public-listing-projector', () => ({
    projectPublicListings: vi.fn(async ({ listings }: { listings: unknown[] }) => listings)
}));

/** Rows keyed by id. `ownerId` of `ownDraft` is the compare actor itself. */
function rows(base: Record<string, unknown>): Record<string, Record<string, unknown>> {
    const row = (id: string, over: Record<string, unknown>) => ({
        ...base,
        id,
        slug: `slug-${id.slice(-1)}`,
        name: `Listing ${id.slice(-1)}`,
        ownerId: OTHER_OWNER,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        deletedAt: null,
        ...over
    });
    return {
        [ID.published]: row(ID.published, {}),
        [ID.ownDraft]: row(ID.ownDraft, {
            ownerId: TOURIST,
            publicationStatus: PublicationStatusEnum.DRAFT
        }),
        [ID.foreignDraft]: row(ID.foreignDraft, { publicationStatus: PublicationStatusEnum.DRAFT }),
        [ID.gone]: row(ID.gone, { deletedAt: new Date('2026-01-01') }),
        [ID.neverPublishedDeleted]: row(ID.neverPublishedDeleted, {
            publicationStatus: PublicationStatusEnum.DRAFT,
            deletedAt: new Date('2026-01-01')
        })
    };
}

/** A service read that applies the real policy with the actor it receives. */
function realPolicyRead(
    table: Record<string, Record<string, unknown>>,
    policy: (actor: never, entity: never) => void
) {
    return async (actor: unknown, id: string) => {
        const entity = table[id];
        if (!entity) {
            return { error: { code: ServiceErrorCode.NOT_FOUND, message: 'not found' } };
        }
        try {
            policy(actor as never, entity as never);
        } catch (error) {
            const e = error as ServiceError;
            return { error: { code: e.code, message: e.message } };
        }
        return { data: entity };
    };
}

function appFor(route: Hono<AppBindings>, userId: string, permissions: PermissionEnum[]) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', { id: userId, roles: [RoleEnum.USER], permissions, emailVerified: true });
        return next();
    });
    app.route('/case', route);
    return app;
}

const post = (app: Hono<AppBindings>, ids: readonly string[]) =>
    app.request('/case/compare', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            accept: 'application/json'
        },
        body: JSON.stringify({ ids })
    });

const staffPermissions = Object.values(PermissionEnum);
const touristPermissions: PermissionEnum[] = [];

describe.each([
    {
        label: 'venue',
        route: compareVenuesRoute,
        read: mocks.venueRead,
        policy: checkVenueCanViewEntity,
        base: { type: 'RESTAURANT', summary: 'A venue summary long enough' }
    },
    {
        label: 'experience',
        route: compareExperiencesRoute,
        read: mocks.experienceRead,
        policy: checkExperienceCanViewEntity,
        base: {
            type: 'EXCURSION',
            summary: 'An experience summary long enough',
            priceFrom: 100000,
            priceUnit: 'per_person',
            isPriceOnRequest: false,
            durationMinutes: 120
        }
    }
])('compare rows are public-only ($label)', ({ route, read, policy, base }) => {
    beforeEach(() => {
        vi.clearAllMocks();
        read.mockImplementation(realPolicyRead(rows(base), policy as never));
    });

    const idsOf = async (response: Response) =>
        ((await response.json()) as { data: { items: { id: string }[] } }).data.items.map(
            (item) => item.id
        );

    it('omits a nonexistent id, an own draft and a foreign draft', async () => {
        const response = await post(appFor(route, TOURIST, touristPermissions), [
            ID.published,
            ID.missing,
            ID.ownDraft,
            ID.foreignDraft
        ]);

        expect(response.status).toBe(200);
        expect(await idsOf(response)).toEqual([ID.published]);
    });

    it('does not let a staff VIEW_ALL permission widen the rows', async () => {
        const response = await post(appFor(route, STAFF, staffPermissions), [
            ID.published,
            ID.foreignDraft,
            ID.neverPublishedDeleted
        ]);

        expect(response.status).toBe(200);
        expect(await idsOf(response)).toEqual([ID.published]);
    });

    it('omits a published-then-deleted listing and still returns the rest', async () => {
        const response = await post(appFor(route, TOURIST, touristPermissions), [
            ID.gone,
            ID.published
        ]);

        expect(response.status).toBe(200);
        const text = JSON.stringify(await response.json());
        expect(text).not.toContain(ID.gone);
        expect(text).not.toContain('gone');
        expect(text).toContain(ID.published);
    });

    it('reads every row with the guest actor, never the authenticated one', async () => {
        await post(appFor(route, STAFF, staffPermissions), [ID.published, ID.foreignDraft]);

        const actors = read.mock.calls.map(([actor]) => actor as { id: string });
        expect(actors.length).toBe(2);
        expect(actors.every((actor) => actor.id !== STAFF)).toBe(true);
    });
});
