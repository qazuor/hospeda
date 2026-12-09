/**
 * HOS-2939 spec 6.2 / 6.5 (AC-5 to AC-9, D-6): the "Pedir revisión" tap.
 * Models are an in-memory fake that keeps rows like the table does (one open
 * request per number); the context store is the real one on its in-process
 * fallback.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => undefined) }));

import {
    LINK_REVIEW_REJECTION_COOLDOWN_MS,
    LINK_REVIEW_WINDOW_MS,
    type RequestLinkReviewDeps,
    requestLinkReview
} from '../../../src/whatsapp/linking/link-review';
import {
    createLinkReviewContext,
    resetLinkReviewContextMemory
} from '../../../src/whatsapp/linking/link-review-context';

const NOW = new Date('2026-12-09T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const PHONE = '+5493442123456';
const OTHER_PHONE = '+5493442999999';

interface FakeRow {
    id: string;
    phoneE164: string;
    status: 'PENDING' | 'REVOKED' | 'REJECTED' | 'SUPERSEDED';
    requestedAt: Date;
    resolvedAt: Date | null;
    requesterUserId: string | null;
    targetLinkId: string | null;
    requestedInboundId: string | null;
}

const setup = (input: { readonly linked?: boolean; readonly rows?: FakeRow[] } = {}) => {
    const rows: FakeRow[] = [...(input.rows ?? [])];
    const linked = input.linked ?? true;
    const pendingCodes = new Map<string, string>();
    const deps: RequestLinkReviewDeps = {
        links: {
            findActiveByPhone: vi.fn(async ({ phoneE164 }) =>
                linked && phoneE164 === PHONE
                    ? ({ id: 'link-old', userId: 'u-old' } as never)
                    : null
            )
        },
        reviews: {
            findPendingByPhone: vi.fn(
                async ({ phoneE164 }) =>
                    (rows.find((r) => r.phoneE164 === phoneE164 && r.status === 'PENDING') ??
                        null) as never
            ),
            countRequestedSince: vi.fn(
                async ({ phoneE164, since }) =>
                    rows.filter((r) => r.phoneE164 === phoneE164 && r.requestedAt >= since).length
            ),
            findLastRejectedSince: vi.fn(
                async ({ phoneE164, since }) =>
                    (rows.find(
                        (r) =>
                            r.phoneE164 === phoneE164 &&
                            r.status === 'REJECTED' &&
                            r.resolvedAt !== null &&
                            r.resolvedAt >= since
                    ) ?? null) as never
            ),
            createPending: vi.fn(async (args) => {
                if (rows.some((r) => r.phoneE164 === args.phoneE164 && r.status === 'PENDING')) {
                    return null;
                }
                const row: FakeRow = {
                    id: `req-${rows.length + 1}`,
                    phoneE164: args.phoneE164,
                    status: 'PENDING',
                    requestedAt: args.now,
                    resolvedAt: null,
                    requesterUserId: args.requesterUserId,
                    targetLinkId: args.targetLinkId,
                    requestedInboundId: args.requestedInboundId
                };
                rows.push(row);
                return row as never;
            })
        },
        codes: {
            findPendingByHash: vi.fn(async ({ codeHash }) => pendingCodes.get(codeHash) ?? null)
        },
        context: createLinkReviewContext({ now: () => NOW })
    };
    return { deps, rows, pendingCodes };
};

const resolvedRow = (overrides: Partial<FakeRow>): FakeRow => ({
    id: `old-${Math.random()}`,
    phoneE164: PHONE,
    status: 'REVOKED',
    requestedAt: new Date(NOW.getTime() - 10 * DAY),
    resolvedAt: new Date(NOW.getTime() - 9 * DAY),
    requesterUserId: null,
    targetLinkId: null,
    requestedInboundId: null,
    ...overrides
});

describe('requestLinkReview', () => {
    afterEach(() => resetLinkReviewContextMemory());

    it('AC-5: creates ONE pending request for the still-linked sender, pointing at its link', async () => {
        // Arrange
        const { deps, rows } = setup();

        // Act
        const result = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-1', now: NOW },
            deps
        );

        // Assert
        expect(result).toEqual({ outcome: 'created', requestId: 'req-1' });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            phoneE164: PHONE,
            status: 'PENDING',
            targetLinkId: 'link-old',
            requestedInboundId: 'in-1',
            requesterUserId: null
        });
    });

    it('AC-6: a second tap creates nothing more (the key is the number, not a user)', async () => {
        // Arrange
        const { deps, rows } = setup();
        await requestLinkReview({ phoneE164: PHONE, inboundId: 'in-1', now: NOW }, deps);

        // Act
        const second = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-2', now: NOW },
            deps
        );

        // Assert
        expect(second).toEqual({ outcome: 'already_pending', requestId: null });
        expect(rows).toHaveLength(1);
    });

    it('AC-6: a lost race on the unique index is absorbed as already pending', async () => {
        const { deps } = setup();
        vi.mocked(deps.reviews.createPending).mockResolvedValueOnce(null);
        const result = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-1', now: NOW },
            deps
        );
        expect(result.outcome).toBe('already_pending');
    });

    it('AC-7: revalidates on the server; a number that is free by now gets nothing created', async () => {
        // Arrange
        const { deps, rows } = setup({ linked: false });

        // Act
        const result = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-1', now: NOW },
            deps
        );

        // Assert
        expect(result).toEqual({ outcome: 'number_free', requestId: null });
        expect(rows).toHaveLength(0);
        expect(deps.reviews.createPending).not.toHaveBeenCalled();
    });

    it('AC-8: with 3 requests in the last 30 days, nothing is created', async () => {
        // Arrange
        const { deps, rows } = setup({
            rows: [
                resolvedRow({ requestedAt: new Date(NOW.getTime() - 25 * DAY) }),
                resolvedRow({ requestedAt: new Date(NOW.getTime() - 20 * DAY) }),
                resolvedRow({ requestedAt: new Date(NOW.getTime() - 15 * DAY) })
            ]
        });

        // Act
        const result = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-1', now: NOW },
            deps
        );

        // Assert
        expect(result.outcome).toBe('capped');
        expect(rows).toHaveLength(3);
    });

    it('AC-8: requests older than the window no longer count', async () => {
        const { deps } = setup({
            rows: [1, 2, 3].map((i) =>
                resolvedRow({
                    requestedAt: new Date(NOW.getTime() - LINK_REVIEW_WINDOW_MS - i * DAY)
                })
            )
        });
        const result = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-1', now: NOW },
            deps
        );
        expect(result.outcome).toBe('created');
    });

    it('AC-9: within 7 days of a rejection nothing is created; after that, it is', async () => {
        // Arrange
        const rejectedAt = new Date(NOW.getTime() - 3 * DAY);
        const rejected = resolvedRow({ status: 'REJECTED', resolvedAt: rejectedAt });
        const early = setup({ rows: [rejected] });
        const later = setup({ rows: [rejected] });

        // Act
        const blocked = await requestLinkReview(
            { phoneE164: PHONE, inboundId: 'in-1', now: NOW },
            early.deps
        );
        const allowed = await requestLinkReview(
            {
                phoneE164: PHONE,
                inboundId: 'in-2',
                now: new Date(rejectedAt.getTime() + LINK_REVIEW_REJECTION_COOLDOWN_MS + 1)
            },
            later.deps
        );

        // Assert
        expect(blocked.outcome).toBe('cooldown');
        expect(early.rows).toHaveLength(1);
        expect(allowed.outcome).toBe('created');
    });

    it('D-6: stores the requester read from the remembered, still pending code', async () => {
        // Arrange
        const { deps, rows, pendingCodes } = setup();
        pendingCodes.set('hash-1', 'u-requester');
        await deps.context.remember({ phoneE164: PHONE, codeHash: 'hash-1' });

        // Act
        await requestLinkReview({ phoneE164: PHONE, inboundId: 'in-1', now: NOW }, deps);

        // Assert
        expect(rows[0]?.requesterUserId).toBe('u-requester');
        expect(deps.codes.findPendingByHash).toHaveBeenCalledWith({ codeHash: 'hash-1', now: NOW });
    });

    it('D-6: leaves the requester null when the code expired or belongs to another number', async () => {
        // Arrange
        const { deps, rows } = setup();
        await deps.context.remember({ phoneE164: OTHER_PHONE, codeHash: 'hash-other' });
        await deps.context.remember({ phoneE164: PHONE, codeHash: 'hash-expired' });

        // Act
        await requestLinkReview({ phoneE164: PHONE, inboundId: 'in-1', now: NOW }, deps);

        // Assert
        expect(rows[0]?.requesterUserId).toBeNull();
    });
});
