/**
 * HOS-2926 (spec §5.3, AC-16, AC-21..AC-23) — `reply_review` end to end on the
 * WhatsApp channel: the preview runs step 1 and stores its token, and the
 * Enviar tap runs step 2 with that token, never the model.
 *
 * The real tool, the real preview builder, the real confirmation resolver and
 * the real token store (against an in-memory Redis fake). Only the reply
 * service (spied on its prototype), the listing-access step, the reviewer-name
 * reader and the cache eviction are stubbed, as in `reply-review.test.ts`.
 *
 * @module test/mcp/tools/review/reply-review.whatsapp
 */

import { ModerationStatusEnum } from '@repo/schemas';
import { AccommodationReviewReplyService, type Actor } from '@repo/service-core';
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
vi.mock('../../../../src/middlewares/cache', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    invalidateCacheByPathPrefix: invalidate
}));
vi.mock('../../../../src/utils/redis', () => ({
    getRedisClient: vi.fn(async () => redisHolder.redis)
}));

import { replyReviewTool } from '../../../../src/mcp/tools/review/reply-review';
import { buildWhatsAppToolContext } from '../../../../src/whatsapp/agent/channel-context';
import { resolveButtonReply } from '../../../../src/whatsapp/agent/confirmation-resolver';
import { toButtonIds } from '../../../../src/whatsapp/agent/pending-action-store';
import { buildWritePreview } from '../../../../src/whatsapp/agent/write-preview';
import { WHATSAPP_COPY } from '../../../../src/whatsapp/copy';
import {
    fakePending,
    NOW,
    PENDING_ID,
    type Row
} from '../../../whatsapp/agent/confirmation-resolver.fixtures';

const OWNER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const REVIEW_ID = 'e1111111-1111-4111-8111-111111111111';
const REVIEWER_ID = 'd1111111-1111-4111-8111-111111111111';
const TEXT = 'Hola Lucía, gracias por contarnos.\n\nLamentamos la demora.';
const WHATSAPP = buildWhatsAppToolContext({ locale: 'es' });

const owner = {
    id: OWNER_ID,
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

const ARGS = { vertical: 'accommodation', listingId: ACC_ID, reviewId: REVIEW_ID, text: TEXT };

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

/** Builds the preview and stores it as the pending action a tap resolves. */
async function preparePending(): Promise<{ rows: Row[]; parts: readonly string[] }> {
    const preview = await buildWritePreview({
        definition: replyReviewTool,
        actor: owner,
        input: ARGS,
        context: WHATSAPP
    });
    if (!preview.ok) throw new Error(`preview refused: ${preview.failure.message}`);
    const rows: Row[] = [
        {
            id: PENDING_ID,
            userId: OWNER_ID,
            toolName: 'reply_review',
            input: { ...ARGS },
            previewText: preview.previewText,
            confirmationToken: preview.confirmationToken,
            expiresAt: new Date(NOW.getTime() + 10 * 60_000),
            resolvedAt: null,
            resolution: null
        }
    ];
    return { rows, parts: preview.previewParts };
}

const tap = (rows: Row[], kind: 'send' | 'cancel') =>
    resolveButtonReply({
        actor: owner,
        buttonId: toButtonIds({ id: PENDING_ID })[kind],
        now: NOW,
        deps: { pending: fakePending(rows), definitions: [replyReviewTool] }
    });

describe('reply_review on whatsapp (HOS-2926)', () => {
    let prepare: ReturnType<typeof vi.spyOn>;
    let respond: ReturnType<typeof vi.spyOn>;

    const respondWith = (moderationState: ModerationStatusEnum) =>
        respond.mockResolvedValue({
            data: {
                reply: {
                    id: 'reply-1',
                    moderationState,
                    createdAt: new Date('2026-12-09T10:00:00.000Z')
                }
            }
        } as never);

    beforeEach(() => {
        redisHolder.redis = makeFakeRedis();
        authorize.mockResolvedValue(undefined);
        reviewerNames.mockResolvedValue(new Map([[REVIEWER_ID, 'Lucía Pérez']]));
        prepare = vi
            .spyOn(AccommodationReviewReplyService.prototype, 'prepareReply')
            .mockResolvedValue({
                data: {
                    accommodationName: 'Cabañas del Río',
                    review: {
                        id: REVIEW_ID,
                        reviewerId: REVIEWER_ID,
                        title: null,
                        content: 'Tardaron mucho en el check in',
                        averageRating: 2,
                        createdAt: new Date('2026-12-03T13:15:00.000Z')
                    }
                }
            } as never);
        respond = vi.spyOn(AccommodationReviewReplyService.prototype, 'respond');
        respondWith(ModerationStatusEnum.APPROVED);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        authorize.mockReset();
        reviewerNames.mockReset();
        invalidate.mockReset();
    });

    it('previews in three messages with a token and writes nothing (AC-16)', async () => {
        // Act
        const { rows, parts } = await preparePending();

        // Assert
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(respond).not.toHaveBeenCalled();
        expect(rows[0]?.confirmationToken).toEqual(expect.any(String));
        expect(parts).toHaveLength(3);
        expect(parts[0]).toContain('Respuesta pública a una reseña de "Cabañas del Río".');
        expect(parts[0]).toContain('Reseña de Lucía, 2 estrellas, del 03/12/2026 10:15');
        expect(parts[1]).toBe(TEXT);
        expect(parts[2]).toBe(WHATSAPP_COPY.confirmReviewReplyQuestion);
    });

    it('publishes the exact text on Enviar and says it is published (AC-21)', async () => {
        // Arrange
        const { rows } = await preparePending();

        // Act
        const result = await tap(rows, 'send');

        // Assert
        expect(result.outcome).toBe('sent');
        expect(result.text).toBe(WHATSAPP_COPY.reviewReplyPublished);
        expect(respond).toHaveBeenCalledTimes(1);
        expect(respond.mock.calls[0]?.[0]).toMatchObject({
            accommodationId: ACC_ID,
            reviewId: REVIEW_ID,
            content: TEXT
        });
    });

    it('says the reply is under review when the filter held it (AC-22)', async () => {
        // Arrange
        respondWith(ModerationStatusEnum.PENDING);
        const { rows } = await preparePending();

        // Act
        const result = await tap(rows, 'send');

        // Assert
        expect(result.outcome).toBe('sent');
        expect(result.text).toBe(WHATSAPP_COPY.reviewReplyHeld);
        expect(result.text).not.toBe(WHATSAPP_COPY.actionSent);
    });

    it('writes nothing on Cancelar, nor on a second tap after it (AC-23)', async () => {
        // Arrange
        const { rows } = await preparePending();

        // Act
        const cancelled = await tap(rows, 'cancel');
        const late = await tap(rows, 'send');

        // Assert
        expect(cancelled.outcome).toBe('cancelled');
        expect(late.outcome).toBe('expired');
        expect(respond).not.toHaveBeenCalled();
    });

    it('writes once on a double Enviar tap (AC-23)', async () => {
        // Arrange
        const { rows } = await preparePending();

        // Act
        const first = await tap(rows, 'send');
        const second = await tap(rows, 'send');

        // Assert
        expect(first.outcome).toBe('sent');
        expect(second.outcome).toBe('expired');
        expect(respond).toHaveBeenCalledTimes(1);
    });

    it('preview A, preview B: Enviar on A publishes nothing, Enviar on B publishes B', async () => {
        // Arrange: two previews of the same review, both still stored as pending
        const first = await preparePending();
        const textB = 'Gracias por tu reseña, Lucía.';
        const previewB = await buildWritePreview({
            definition: replyReviewTool,
            actor: owner,
            input: { ...ARGS, text: textB },
            context: WHATSAPP
        });
        if (!previewB.ok) throw new Error('preview B refused');
        const ID_B = '6a1f9b63-5b63-4d74-8e68-6c2f4c9f3b22';
        const rows: Row[] = [
            ...first.rows,
            {
                ...(first.rows[0] as Row),
                id: ID_B,
                input: { ...ARGS, text: textB },
                previewText: previewB.previewText,
                confirmationToken: previewB.confirmationToken
            }
        ];
        const tapId = (id: string) =>
            resolveButtonReply({
                actor: owner,
                buttonId: toButtonIds({ id }).send,
                now: NOW,
                deps: { pending: fakePending(rows), definitions: [replyReviewTool] }
            });

        // Act
        const tapA = await tapId(PENDING_ID);

        // Assert: the old token was revoked by preview B
        expect(tapA.outcome).toBe('expired');
        expect(respond).not.toHaveBeenCalled();

        // Act
        const tapB = await tapId(ID_B);

        // Assert
        expect(tapB.outcome).toBe('sent');
        expect(respond).toHaveBeenCalledTimes(1);
        expect(respond.mock.calls[0]?.[0]).toMatchObject({ content: textB });
    });

    it('answers "venció" when the stored token was already spent, and writes nothing', async () => {
        // Arrange: the token is consumed by a step 2 that ran elsewhere
        const { rows } = await preparePending();
        redisHolder.redis = makeFakeRedis();

        // Act
        const result = await tap(rows, 'send');

        // Assert
        expect(result.outcome).toBe('expired');
        expect(result.text).toBe(WHATSAPP_COPY.expiredAction);
        expect(respond).not.toHaveBeenCalled();
    });
});
