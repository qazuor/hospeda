/**
 * HOS-2926 (spec §5.1, AC-1 to AC-14) — `reply_review`: two steps, exact text,
 * public reply.
 *
 * The reply service is spied on its prototype; the token store runs for real
 * against an in-memory Redis fake (GETDEL single use); the listing-access step,
 * the reviewer-name reader and the cache eviction are mocked at their module
 * boundary (their own suites cover them).
 *
 * @module test/mcp/tools/review/reply-review
 */

import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import {
    AccommodationReviewReplyService,
    type Actor,
    ExperienceReviewReplyService,
    ServiceError,
    VenueReviewReplyService
} from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authorize, reviewerNames, invalidate, redisHolder } = vi.hoisted(() => ({
    authorize: vi.fn(),
    reviewerNames: vi.fn(),
    invalidate: vi.fn(),
    redisHolder: { redis: undefined as unknown }
}));

vi.mock('../../../../src/mcp/tools/review/review-reply-access', () => ({
    authorizeReviewReply: authorize
}));
vi.mock('../../../../src/mcp/tools/review/reviewer-names', () => ({
    readReviewerDisplayNames: reviewerNames
}));
vi.mock('../../../../src/middlewares/cache', () => ({
    invalidateCacheByPathPrefix: invalidate
}));
vi.mock('../../../../src/utils/redis', () => ({
    getRedisClient: vi.fn(async () => redisHolder.redis)
}));

import { replyReviewTool } from '../../../../src/mcp/tools/review/reply-review';
import { REPLY_REVIEW_REASON_MESSAGES } from '../../../../src/mcp/tools/review/reply-review-refusals';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import type { ToolContext } from '../../../../src/mcp/tools/tool-definition';
import { ACCOMMODATION_CACHE_INVALIDATION_PREFIXES } from '../../../../src/middlewares/accommodation-cache-invalidation';

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const OTHER_ID = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const REVIEW_ID = 'e1111111-1111-4111-8111-111111111111';
const OTHER_REVIEW_ID = 'e2222222-2222-4222-8222-222222222222';
const REVIEWER_ID = 'd1111111-1111-4111-8111-111111111111';
const CLIENT = 'https://claude.ai/oauth/mcp-client-metadata';
const TEXT = 'Hola Lucía, gracias por contarnos. Lamentamos la demora.';
const context = { channel: 'mcp', clientId: CLIENT } as const;

const actorFor = (id: string) =>
    ({ id, roles: ['HOST'], permissions: [], emailVerified: true }) as unknown as Actor;

const PREPARED = {
    accommodationName: 'Cabañas del Río',
    review: {
        id: REVIEW_ID,
        reviewerId: REVIEWER_ID,
        title: null,
        content: 'Tardaron mucho en el check in',
        averageRating: 2,
        createdAt: new Date('2026-12-03T13:15:00.000Z')
    }
};

function makeFakeRedis() {
    const data = new Map<string, string>();
    return {
        set: vi.fn(async (key: string, value: string) => {
            data.set(key, value);
            return 'OK';
        }),
        getdel: vi.fn(async (key: string) => {
            const value = data.get(key) ?? null;
            data.delete(key);
            return value;
        }),
        get: vi.fn(async (key: string) => data.get(key) ?? null)
    };
}

const base = { vertical: 'accommodation', listingId: ACC_ID, reviewId: REVIEW_ID, text: TEXT };

const run = (
    input: Record<string, unknown>,
    actor: Actor = actorFor(OWNER_ID),
    ctx: ToolContext = context
) => runTool({ definition: replyReviewTool, actor, input, context: ctx });

/** Runs step 1 and returns its token. */
async function previewToken(input: Record<string, unknown> = base): Promise<string> {
    const outcome = await run(input);
    if (!outcome.ok) throw new Error(`preview failed: ${outcome.failure.message}`);
    return (outcome.data as { confirmationToken: string }).confirmationToken;
}

describe('reply_review', () => {
    let prepare: ReturnType<typeof vi.spyOn>;
    let respond: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        redisHolder.redis = makeFakeRedis();
        authorize.mockResolvedValue(undefined);
        reviewerNames.mockResolvedValue(new Map([[REVIEWER_ID, 'Lucía']]));
        prepare = vi
            .spyOn(AccommodationReviewReplyService.prototype, 'prepareReply')
            .mockResolvedValue({ data: PREPARED } as never);
        respond = vi.spyOn(AccommodationReviewReplyService.prototype, 'respond').mockResolvedValue({
            data: {
                reply: {
                    id: 'reply-1',
                    moderationState: ModerationStatusEnum.APPROVED,
                    createdAt: new Date('2026-12-09T10:00:00.000Z')
                }
            }
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        authorize.mockReset();
        reviewerNames.mockReset();
        invalidate.mockReset();
    });

    it('is a non-destructive, non-idempotent open-world write with a review audit target', () => {
        // Assert
        expect(replyReviewTool.isWrite).toBe(true);
        expect(replyReviewTool.hints).toEqual({
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: true
        });
        expect(replyReviewTool.requiredPermissions).toBeUndefined();
        expect(replyReviewTool.auditTarget?.({ input: { ...base } as never })).toEqual({
            type: 'accommodation_review',
            id: REVIEW_ID
        });
    });

    describe('step 1', () => {
        it('previews the exact text with a token and writes nothing (AC-1)', async () => {
            // Act
            const outcome = await run(base);

            // Assert
            expect(outcome.ok).toBe(true);
            const data = outcome.ok ? (outcome.data as unknown as Record<string, unknown>) : {};
            expect(data.status).toBe('confirmation_required');
            expect(data.text).toBe(TEXT);
            expect(data.accommodationName).toBe('Cabañas del Río');
            expect(data.rating).toBe(2);
            expect(data.reviewCreatedAt).toBe('2026-12-03T13:15:00.000Z');
            expect(typeof data.confirmationToken).toBe('string');
            expect(data.expiresInSeconds).toBe(600);
            expect(respond).not.toHaveBeenCalled();
        });

        it('wraps the reviewer name and the review excerpt as untrusted data', async () => {
            // Act
            const outcome = await run(base);

            // Assert
            const data = outcome.ok ? (outcome.data as unknown as Record<string, string>) : {};
            expect(data.reviewerName).toContain('<untrusted_data source="review_author">');
            expect(data.reviewExcerpt).toContain('<untrusted_data source="review">');
            expect(data.reviewExcerpt).toContain('Tardaron mucho en el check in');
        });

        it.each([
            [
                'an empty body',
                { content: '', title: 'Demora en el check in' },
                'Demora en el check in'
            ],
            [
                'a blank body',
                { content: '   ', title: 'Demora en el check in' },
                'Demora en el check in'
            ],
            ['neither body nor title', { content: null, title: null }, null]
        ])('uses the review title as the excerpt for %s', async (_label, review, expected) => {
            // Arrange
            prepare.mockResolvedValue({
                data: { ...PREPARED, review: { ...PREPARED.review, ...review } }
            } as never);

            // Act
            const outcome = await run(base);

            // Assert
            const data = outcome.ok ? (outcome.data as unknown as Record<string, unknown>) : {};
            if (expected === null) {
                expect(data.reviewExcerpt).toBeNull();
            } else {
                expect(data.reviewExcerpt).toContain(expected);
            }
        });

        it('refuses a review already replied and issues no token (AC-2)', async () => {
            // Arrange
            prepare.mockResolvedValue({
                error: { code: ServiceErrorCode.ALREADY_EXISTS, message: 'exists' }
            } as never);
            const redis = redisHolder.redis as ReturnType<typeof makeFakeRedis>;

            // Act
            const outcome = await run(base);

            // Assert
            expect(outcome.ok).toBe(false);
            expect(!outcome.ok && outcome.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.REVIEW_ALREADY_REPLIED
            );
            expect(!outcome.ok && JSON.stringify(outcome.failure)).toContain('resenas-recibidas');
            expect(redis.set).not.toHaveBeenCalled();
        });

        it('answers ONE uniform not-found for a hidden review and for a foreign listing (AC-3)', async () => {
            // Arrange
            prepare.mockResolvedValueOnce({
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'Review not found' }
            } as never);
            const hidden = await run(base);
            authorize.mockResolvedValueOnce({ error: { code: 'NOT_FOUND', message: 'x' } });

            // Act
            const foreign = await run(base);

            // Assert
            expect(hidden.ok || foreign.ok).toBe(false);
            const strip = (o: typeof hidden) => (o.ok ? null : o.failure);
            expect(strip(hidden)).toEqual(strip(foreign));
            expect(JSON.stringify(strip(hidden))).not.toContain(REVIEW_ID);
            expect(JSON.stringify(strip(hidden))).not.toContain(ACC_ID);
        });

        it('refuses a plan without respond_reviews with the plans link and no token (AC-4)', async () => {
            // Arrange
            authorize.mockRejectedValue(
                new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'respond_reviews required')
            );
            const redis = redisHolder.redis as ReturnType<typeof makeFakeRedis>;

            // Act
            const outcome = await run(base);

            // Assert
            expect(outcome.ok).toBe(false);
            expect(!outcome.ok && outcome.failure.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
            expect(!outcome.ok && JSON.stringify(outcome.failure)).toContain('planes');
            expect(redis.set).not.toHaveBeenCalled();
            expect(prepare).not.toHaveBeenCalled();
        });

        it.each([
            ['empty', ''],
            ['whitespace only', '   '],
            ['1001 characters', 'a'.repeat(1001)]
        ])('rejects a %s text as a validation error (AC-6)', async (_name, text) => {
            // Act
            const outcome = await run({ ...base, text });

            // Assert
            expect(outcome.ok).toBe(false);
            expect(!outcome.ok && outcome.failure.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(prepare).not.toHaveBeenCalled();
        });

        it('fails closed when Redis is down: nothing issued (AC-7)', async () => {
            // Arrange
            redisHolder.redis = undefined;

            // Act
            const outcome = await run(base);

            // Assert
            expect(outcome.ok).toBe(false);
            expect(!outcome.ok && outcome.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.CONFIRMATION_UNAVAILABLE
            );
        });
    });

    describe('step 2', () => {
        it('writes exactly the previewed text once and reports a published reply (AC-8, AC-11)', async () => {
            // Arrange
            const token = await previewToken();

            // Act
            const outcome = await run({ ...base, confirmationToken: token });

            // Assert
            expect(outcome.ok).toBe(true);
            expect(respond).toHaveBeenCalledTimes(1);
            expect(respond.mock.calls[0]?.[0]).toMatchObject({
                accommodationId: ACC_ID,
                reviewId: REVIEW_ID,
                content: TEXT
            });
            expect(outcome.ok && outcome.data).toMatchObject({
                status: 'sent',
                replyId: 'reply-1',
                moderationState: 'APPROVED',
                published: true
            });
        });

        it('reports a reply held by the filter as not published (AC-11)', async () => {
            // Arrange
            respond.mockResolvedValue({
                data: {
                    reply: {
                        id: 'reply-2',
                        moderationState: ModerationStatusEnum.PENDING,
                        createdAt: new Date()
                    }
                }
            } as never);
            const token = await previewToken();

            // Act
            const outcome = await run({ ...base, confirmationToken: token });

            // Assert
            expect(outcome.ok && outcome.data).toMatchObject({
                moderationState: 'PENDING',
                published: false
            });
        });

        it('evicts the public accommodation cache after writing (AC-13)', async () => {
            // Arrange
            const token = await previewToken();

            // Act
            await run({ ...base, confirmationToken: token });

            // Assert
            expect(invalidate.mock.calls.map((call) => call[0].pathPrefix)).toEqual([
                ...ACCOMMODATION_CACHE_INVALIDATION_PREFIXES
            ]);
        });

        it('refuses the same token a second time without a second write (AC-9)', async () => {
            // Arrange
            const token = await previewToken();
            await run({ ...base, confirmationToken: token });

            // Act
            const again = await run({ ...base, confirmationToken: token });

            // Assert
            expect(!again.ok && again.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.CONFIRMATION_INVALID
            );
            expect(respond).toHaveBeenCalledTimes(1);
        });

        it.each([
            ['one character of text', { text: `${TEXT}!` }, OWNER_ID, CLIENT],
            ['the review', { reviewId: OTHER_REVIEW_ID }, OWNER_ID, CLIENT],
            [
                'the listing',
                { listingId: 'a2222222-2222-4222-8222-222222222222' },
                OWNER_ID,
                CLIENT
            ],
            ['the user', {}, OTHER_ID, CLIENT],
            ['the OAuth client', {}, OWNER_ID, 'other-client']
        ])('refuses a token when %s changed and writes nothing (AC-10)', async (_n, change, user, client) => {
            // Arrange
            const token = await previewToken();

            // Act
            const outcome = await run(
                { ...base, ...change, confirmationToken: token },
                actorFor(user),
                { channel: 'mcp', clientId: client }
            );

            // Assert
            expect(!outcome.ok && outcome.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.CONFIRMATION_INVALID
            );
            expect(respond).not.toHaveBeenCalled();
        });

        it('turns the race loser of two confirmed sends into REVIEW_ALREADY_REPLIED (AC-12)', async () => {
            // Arrange: two live previews need two clients, since a newer preview
            // on the same client revokes the older one
            const otherClient = { channel: 'mcp', clientId: 'other-client' } as const;
            const first = await previewToken();
            const secondPreview = await run(base, actorFor(OWNER_ID), otherClient);
            if (!secondPreview.ok) throw new Error('preview failed');
            const second = (secondPreview.data as unknown as { confirmationToken: string })
                .confirmationToken;
            respond.mockResolvedValueOnce({
                data: {
                    reply: {
                        id: 'reply-1',
                        moderationState: ModerationStatusEnum.APPROVED,
                        createdAt: new Date()
                    }
                }
            } as never);
            respond.mockResolvedValueOnce({
                error: { code: ServiceErrorCode.ALREADY_EXISTS, message: 'exists' }
            } as never);

            // Act
            const [a, b] = await Promise.all([
                run({ ...base, confirmationToken: first }),
                run({ ...base, confirmationToken: second }, actorFor(OWNER_ID), otherClient)
            ]);

            // Assert
            const outcomes = [a, b];
            expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
            const loser = outcomes.find((o) => !o.ok);
            expect(loser && !loser.ok && loser.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.REVIEW_ALREADY_REPLIED
            );
        });

        it('revokes the token of an earlier preview: preview A, preview B, confirm A publishes nothing, confirm B publishes B', async () => {
            // Arrange
            const textB = 'Gracias por tu reseña, Lucía.';
            const tokenA = await previewToken();
            const tokenB = await previewToken({ ...base, text: textB });

            // Act
            const confirmA = await run({ ...base, confirmationToken: tokenA });

            // Assert: A is refused and nothing is written
            expect(!confirmA.ok && confirmA.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.CONFIRMATION_INVALID
            );
            expect(respond).not.toHaveBeenCalled();

            // Act
            const confirmB = await run({ ...base, text: textB, confirmationToken: tokenB });

            // Assert: B publishes exactly B
            expect(confirmB.ok).toBe(true);
            expect(respond).toHaveBeenCalledTimes(1);
            expect(respond.mock.calls[0]?.[0]).toMatchObject({ content: textB });
        });

        it('refuses step 2 when the plan lost respond_reviews after the preview (AC-14)', async () => {
            // Arrange
            const token = await previewToken();
            authorize.mockRejectedValue(
                new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'respond_reviews required')
            );

            // Act
            const outcome = await run({ ...base, confirmationToken: token });

            // Assert
            expect(outcome.ok).toBe(false);
            expect(respond).not.toHaveBeenCalled();
        });

        it('fails closed when Redis is down at send time', async () => {
            // Arrange
            const token = await previewToken();
            redisHolder.redis = undefined;

            // Act
            const outcome = await run({ ...base, confirmationToken: token });

            // Assert
            expect(!outcome.ok && outcome.failure.message).toBe(
                REPLY_REVIEW_REASON_MESSAGES.CONFIRMATION_UNAVAILABLE
            );
            expect(respond).not.toHaveBeenCalled();
        });
    });
});

describe('reply_review on venue and experience reviews (HOS-2707)', () => {
    const LISTING_ID = 'b1111111-1111-4111-8111-111111111111';
    const PREPARED_LISTING = {
        listingName: 'Parrilla Don Juan',
        review: PREPARED.review
    };
    const CASES = [
        {
            vertical: 'venue',
            Service: VenueReviewReplyService,
            prefix: '/api/v1/public/venues'
        },
        {
            vertical: 'experience',
            Service: ExperienceReviewReplyService,
            prefix: '/api/v1/public/experiences'
        }
    ] as const;

    beforeEach(() => {
        redisHolder.redis = makeFakeRedis();
        authorize.mockResolvedValue(undefined);
        reviewerNames.mockResolvedValue(new Map([[REVIEWER_ID, 'Lucía']]));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        authorize.mockReset();
        reviewerNames.mockReset();
        invalidate.mockReset();
    });

    it.each(
        CASES
    )('$vertical: previews through ITS service and authorises its own vertical', async ({
        vertical,
        Service
    }) => {
        const accommodation = vi.spyOn(AccommodationReviewReplyService.prototype, 'prepareReply');
        const prepare = vi
            .spyOn(Service.prototype, 'prepareReply')
            .mockResolvedValue({ data: PREPARED_LISTING } as never);

        const outcome = await run({ ...base, vertical, listingId: LISTING_ID });

        expect(outcome.ok).toBe(true);
        const data = outcome.ok ? (outcome.data as unknown as Record<string, unknown>) : {};
        expect(data.status).toBe('confirmation_required');
        expect(data.accommodationName).toBe('Parrilla Don Juan');
        expect(authorize).toHaveBeenCalledWith(
            expect.objectContaining({ vertical, listingId: LISTING_ID })
        );
        expect(prepare).toHaveBeenCalledWith(
            expect.objectContaining({ listingId: LISTING_ID, reviewId: REVIEW_ID })
        );
        expect(accommodation).not.toHaveBeenCalled();
    });

    it.each(
        CASES
    )('$vertical: sends only with the token, writes through ITS service and evicts its cache', async ({
        vertical,
        Service,
        prefix
    }) => {
        vi.spyOn(Service.prototype, 'prepareReply').mockResolvedValue({
            data: PREPARED_LISTING
        } as never);
        const respond = vi.spyOn(Service.prototype, 'respond').mockResolvedValue({
            data: {
                reply: {
                    id: 'reply-9',
                    moderationState: ModerationStatusEnum.APPROVED,
                    createdAt: new Date('2026-12-09T10:00:00.000Z')
                }
            }
        } as never);
        const accommodation = vi.spyOn(AccommodationReviewReplyService.prototype, 'respond');
        const input = { ...base, vertical, listingId: LISTING_ID };
        const token = await previewToken(input);

        const outcome = await run({ ...input, confirmationToken: token });

        expect(outcome.ok).toBe(true);
        expect(outcome.ok && (outcome.data as { status: string }).status).toBe('sent');
        expect(respond).toHaveBeenCalledWith(
            expect.objectContaining({ listingId: LISTING_ID, reviewId: REVIEW_ID, content: TEXT })
        );
        expect(accommodation).not.toHaveBeenCalled();
        expect(invalidate.mock.calls.map((call) => call[0].pathPrefix)).toEqual([prefix]);
    });

    it.each(CASES)('$vertical: audits the review under its own entity type', ({ vertical }) => {
        expect(replyReviewTool.auditTarget?.({ input: { ...base, vertical } as never })).toEqual({
            type: `${vertical}_review`,
            id: REVIEW_ID
        });
    });

    it.each(
        CASES
    )('$vertical: a refused review is the uniform not-found, with no link to the accommodation panel', async ({
        vertical,
        Service
    }) => {
        vi.spyOn(Service.prototype, 'prepareReply').mockResolvedValue({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                message: 'This review already has a reply'
            }
        } as never);

        const outcome = await run({ ...base, vertical, listingId: LISTING_ID });

        expect(outcome.ok).toBe(false);
        expect(!outcome.ok && outcome.failure.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(!outcome.ok && outcome.failure.action).toBeUndefined();
    });
});
