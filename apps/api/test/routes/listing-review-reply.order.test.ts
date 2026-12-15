/**
 * @fileoverview HTTP order of the owner reply writes (HOS-2707), both verticals,
 * POST and PATCH. The error contract puts existence and ownership (404) BEFORE a
 * plan gate (403):
 *
 * - guest                                          -> 401
 * - review foreign / missing / not public          -> 404, whatever the plan, same body
 * - own, answerable review, plan without the key   -> 403 ENTITLEMENT_REQUIRED
 * - own, answerable review, plan with the key      -> the service writes
 *
 * The plan and listing gates run through the real route factory and the real
 * `enforceUserGate`; only the listing-access ports and the reply service are faked.
 */
import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    protectedCreateExperienceReviewReplyRoute,
    protectedEditExperienceReviewReplyRoute
} from '../../src/routes/experience/protected/reviewReply';
import {
    protectedCreateVenueReviewReplyRoute,
    protectedEditVenueReviewReplyRoute
} from '../../src/routes/venue/protected/reviewReply';
import type { AppBindings } from '../../src/types';

const mocks = vi.hoisted(() => ({
    loadFacts: vi.fn(),
    coverage: vi.fn(),
    effectiveSet: vi.fn(),
    assertAnswerable: vi.fn(),
    respond: vi.fn(),
    editReply: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    class FakeReplyService {
        assertAnswerable = mocks.assertAnswerable;
        respond = mocks.respond;
        editReply = mocks.editReply;
    }
    return {
        ...(await importOriginal<Record<string, unknown>>()),
        VenueReviewReplyService: FakeReplyService,
        ExperienceReviewReplyService: FakeReplyService
    };
});
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: mocks.coverage },
        effectiveSet: mocks.effectiveSet
    })
}));

const OWNER = '11111111-1111-4111-8111-111111111111';
const GUEST = '00000000-0000-4000-8000-000000000000';
const LISTING = '33333333-3333-4333-8333-333333333333';
const REVIEW = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-01T00:00:00.000Z');

const CASES = [
    {
        vertical: VerticalEnum.VENUE,
        idParam: 'venueId',
        create: protectedCreateVenueReviewReplyRoute,
        edit: protectedEditVenueReviewReplyRoute
    },
    {
        vertical: VerticalEnum.EXPERIENCE,
        idParam: 'experienceId',
        create: protectedCreateExperienceReviewReplyRoute,
        edit: protectedEditExperienceReviewReplyRoute
    }
] as const;

const reply = {
    id: '55555555-5555-4555-8555-555555555555',
    reviewId: REVIEW,
    authorUserId: OWNER,
    content: 'Gracias!',
    moderationState: 'APPROVED',
    editedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    createdById: OWNER,
    updatedById: OWNER
};

/** Arranges the listing gate (owner, covered) and the plan: with or without the key. */
function arrange(vertical: VerticalEnum, entitled: boolean): void {
    mocks.effectiveSet.mockImplementation(async ({ userId }: { userId: string }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            // EDIT itself needs the vertical's edit key; the plan gate under test is respond_reviews.
            entries: [
                { key: `edit_${vertical.toLowerCase()}_info`, value: 1, strategy: 'MAX' as const },
                ...(entitled
                    ? [{ key: 'respond_reviews', value: 1, strategy: 'MAX' as const }]
                    : [])
            ]
        })
    );
    mocks.coverage.mockResolvedValue({
        covered: false,
        sources: [
            {
                type: 'BASE',
                reference: { kind: 'PLAN_VERSION', planVersionId: 'basic' },
                scope: 'VERTICAL',
                target: null,
                since: new Date('2025-01-01'),
                until: 'NEVER_EXPIRES',
                charged: null,
                floor: null
            }
        ]
    });
    mocks.loadFacts.mockResolvedValue({
        facts: {
            ownerId: OWNER,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            businessLines: vertical === VerticalEnum.VENUE ? ['food'] : ['standard']
        },
        ownerId: OWNER
    });
}

async function call(input: {
    readonly route: (typeof CASES)[number]['create'];
    readonly method: 'POST' | 'PATCH';
    readonly actorId: string;
}) {
    const app = new Hono<AppBindings>();
    app.use((ctx, next) => {
        ctx.set('actor', {
            id: input.actorId,
            roles: [RoleEnum.USER],
            permissions: [PermissionEnum.ACCESS_API_PUBLIC],
            emailVerified: true
        });
        return next();
    });
    app.route('/case', input.route);
    return app.request(`/case/${LISTING}/reviews/${REVIEW}/reply`, {
        method: input.method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'Gracias!' })
    });
}

const notFound = {
    error: { code: ServiceErrorCode.NOT_FOUND, message: 'Review not found' }
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertAnswerable.mockResolvedValue({ data: { answerable: true } });
    mocks.respond.mockResolvedValue({ data: { reply } });
    mocks.editReply.mockResolvedValue({ data: { reply } });
});

describe.each(CASES)('$vertical owner reply order', ({ vertical, create, edit }) => {
    const writes = [
        { method: 'POST', route: create, service: mocks.respond },
        { method: 'PATCH', route: edit, service: mocks.editReply }
    ] as const;

    describe.each(writes)('$method', ({ method, route, service }) => {
        it('answers 401 to a guest before anything else', async () => {
            arrange(vertical, true);
            const res = await call({ route, method, actorId: GUEST });
            expect(res.status).toBe(401);
            expect(mocks.assertAnswerable).not.toHaveBeenCalled();
        });

        it.each([
            ['without the plan key', false],
            ['with the plan key', true]
        ])('answers 404 for a foreign or missing review %s, with the same body', async (_n, entitled) => {
            arrange(vertical, entitled);
            mocks.assertAnswerable.mockResolvedValue(notFound);

            const res = await call({ route, method, actorId: OWNER });
            const body = (await res.json()) as { error: { code: string; details?: unknown } };

            expect(res.status).toBe(404);
            expect(body.error.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(JSON.stringify(body.error)).not.toContain('respond_reviews');
            expect(service).not.toHaveBeenCalled();
        });

        it('answers the SAME 404 body whether or not the plan sells the key', async () => {
            mocks.assertAnswerable.mockResolvedValue(notFound);
            arrange(vertical, false);
            const without = (await (await call({ route, method, actorId: OWNER })).json()) as {
                error: unknown;
            };
            arrange(vertical, true);
            const withKey = (await (await call({ route, method, actorId: OWNER })).json()) as {
                error: unknown;
            };
            expect(without.error).toEqual(withKey.error);
        });

        it('answers 403 ENTITLEMENT_REQUIRED for an own, answerable review without the key', async () => {
            arrange(vertical, false);

            const res = await call({ route, method, actorId: OWNER });
            const body = (await res.json()) as {
                error: { code: string; details?: { entitlementKey?: string } };
            };

            expect(res.status).toBe(403);
            expect(body.error.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
            expect(body.error.details?.entitlementKey).toBe('respond_reviews');
            expect(service).not.toHaveBeenCalled();
        });

        it('writes through the service for an own, answerable review with the key', async () => {
            arrange(vertical, true);

            const res = await call({ route, method, actorId: OWNER });

            expect(res.status).toBe(method === 'POST' ? 201 : 200);
            expect(service).toHaveBeenCalledWith(
                expect.objectContaining({ listingId: LISTING, reviewId: REVIEW })
            );
        });
    });
});
