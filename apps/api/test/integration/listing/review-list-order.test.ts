/**
 * HOS-4156 (AC-F2-1.6): the admin lists of venue and experience reviews are ordered by
 * age before they are paginated, over the real HTTP stack and a real PostgreSQL.
 *
 * Several reviews share one `createdAt`: without a tie-break the same row could show up
 * on two pages while another is never shown.
 */
import { experienceReviews, getDb, venueReviews } from '@repo/db';
import {
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const app = initApp();

const MODERATOR_PERMISSIONS = [
    PermissionEnum.ACCESS_API_PUBLIC,
    PermissionEnum.ACCESS_API_PRIVATE,
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.MANAGE_CONTENT,
    PermissionEnum.VENUE_VIEW_ALL,
    PermissionEnum.VENUE_MODERATE_REVIEW,
    PermissionEnum.EXPERIENCE_VIEW_ALL,
    PermissionEnum.EXPERIENCE_MODERATE_REVIEW
];

const OLDEST = new Date('2026-12-01T10:00:00.000Z');
const TIED = new Date('2026-12-02T10:00:00.000Z');
const NEWEST = new Date('2026-12-03T10:00:00.000Z');

const OLDEST_ID = '10000000-0000-4000-8000-000000000001';
const NEWEST_ID = '90000000-0000-4000-8000-000000000001';
const TIED_IDS = [
    '80000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000002',
    '80000000-0000-4000-8000-000000000003',
    '80000000-0000-4000-8000-000000000004'
] as const;

/** Already decided, in the middle of the queue by age: the `status` filter leaves it out. */
const APPROVED_ID = '80000000-0000-4000-8000-000000000000';

/**
 * Six pending reviews (plus the approved one) in an insertion order that is neither the ascending nor the descending
 * one. The tied ids are inserted from the highest to the lowest.
 */
const REVIEWS = [
    { id: NEWEST_ID, createdAt: NEWEST },
    { id: TIED_IDS[3], createdAt: TIED },
    { id: TIED_IDS[2], createdAt: TIED },
    { id: OLDEST_ID, createdAt: OLDEST },
    { id: TIED_IDS[1], createdAt: TIED },
    { id: APPROVED_ID, createdAt: TIED },
    { id: TIED_IDS[0], createdAt: TIED }
] as const;

const OLDEST_FIRST = [OLDEST_ID, ...TIED_IDS, NEWEST_ID];
const NEWEST_FIRST = [NEWEST_ID, ...TIED_IDS, OLDEST_ID];

interface ListBody {
    readonly data?: {
        readonly items?: ReadonlyArray<{ readonly id: string; readonly reviewerName?: string }>;
        readonly pagination?: { readonly total?: number };
    };
    readonly error?: { readonly code?: string };
}

const CASES = [
    { vertical: VerticalEnum.VENUE, base: '/api/v1/admin/venues/reviews/' },
    { vertical: VerticalEnum.EXPERIENCE, base: '/api/v1/admin/experiences/reviews/' }
] as const;

describe.each(CASES)('$vertical admin review list order (HOS-4156)', ({ vertical, base }) => {
    let moderatorId: string;

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        moderatorId = (await createOwner()).id;
        const listingId = await createVerticalListing({
            vertical,
            ownerId: (await createOwner()).id,
            destinationId: await createVerticalDestination(),
            status: PublicationStatusEnum.PUBLISHED
        });
        for (const review of REVIEWS) {
            const common = {
                ...review,
                userId: (await createOwner()).id,
                title: 'A review title',
                content: 'A review body long enough for the response schema.',
                averageRating: 4.5,
                overallRating: 4,
                moderationState:
                    review.id === APPROVED_ID
                        ? ModerationStatusEnum.APPROVED
                        : ModerationStatusEnum.PENDING
            };
            if (vertical === VerticalEnum.VENUE) {
                await getDb()
                    .insert(venueReviews)
                    .values({ ...common, venueId: listingId, rating: { food: 5, service: 4 } });
            } else {
                await getDb()
                    .insert(experienceReviews)
                    .values({
                        ...common,
                        experienceId: listingId,
                        rating: { guide: 5, organization: 4, safety: 5, value: 4 }
                    });
            }
        }
    });
    afterAll(async () => testDb.teardown());

    it('includes the registered author name on the moderation list', async () => {
        const result = await list('page=1&pageSize=1');
        expect(result.status).toBe(200);
        expect(result.items).toEqual([expect.objectContaining({ reviewerName: 'Matrix owner' })]);
    });

    async function list(query: string) {
        const res = await app.request(`${base}?${query}`, {
            headers: actorHeaders({
                id: moderatorId,
                role: RoleEnum.ADMIN,
                permissions: MODERATOR_PERMISSIONS
            })
        });
        const body = (await res.json()) as ListBody;
        return {
            status: res.status,
            ids: (body.data?.items ?? []).map((item) => item.id),
            items: body.data?.items,
            total: body.data?.pagination?.total,
            code: body.error?.code
        };
    }

    it.each([
        ['createdAt:asc', OLDEST_FIRST],
        ['createdAt:desc', NEWEST_FIRST]
    ])('%s: two pages of the pending queue in order, with no review repeated or lost', async (sort, expected) => {
        const first = await list(`status=PENDING&sort=${sort}&page=1&pageSize=3`);
        const second = await list(`status=PENDING&sort=${sort}&page=2&pageSize=3`);

        expect([first.status, second.status]).toEqual([200, 200]);
        expect(first.ids).toHaveLength(3);
        expect([...first.ids, ...second.ids]).toEqual(expected);
        expect(first.total).toBe(expected.length);
    });

    it('without sort still lists every review, as before', async () => {
        const all = await list('page=1&pageSize=20');

        expect(all.status).toBe(200);
        expect([...all.ids].sort()).toEqual([...OLDEST_FIRST, APPROVED_ID].sort());
        // Experiences already answered newest first by default; venues promise no order.
        if (vertical === VerticalEnum.EXPERIENCE) {
            expect(all.ids[0]).toBe(NEWEST_ID);
            expect(all.ids.at(-1)).toBe(OLDEST_ID);
        }
    });

    it('rejects a sort outside the two documented ones with 400', async () => {
        const res = await list('sort=title:asc');

        expect(res.status).toBe(400);
        expect(res.code).toBe('VALIDATION_ERROR');
    });
});
