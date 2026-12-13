/**
 * HOS-2939 D-2 / D-5: who gets which email when a link review is resolved, and
 * that a send failure never escapes.
 */

import { NotificationType } from '@repo/notifications';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import {
    type LinkReviewNoticeAccount,
    notifyLinkReviewOutcome
} from '../../src/lib/whatsapp-link-review-notifications';

const ACCOUNTS: Record<string, LinkReviewNoticeAccount> = {
    'u-old': { id: 'u-old', email: 'old@example.test', displayName: 'Old', deletedAt: null },
    'u-req': { id: 'u-req', email: 'req@example.test', displayName: 'Req', deletedAt: null },
    'u-gone': {
        id: 'u-gone',
        email: 'gone@example.test',
        displayName: 'Gone',
        deletedAt: new Date()
    }
};

const setup = (sendImpl?: () => Promise<unknown>) => {
    const send = vi.fn(
        async (_payload: unknown): Promise<unknown> => (sendImpl ? sendImpl() : { ok: true })
    );
    const deps = {
        findAccount: vi.fn(async ({ userId }: { userId: string }) => ACCOUNTS[userId] ?? null),
        send,
        siteUrl: () => 'https://hospeda.test'
    };
    return { deps, send };
};

describe('notifyLinkReviewOutcome', () => {
    it('REVOKED: informs the old account and tells the requester the number is free', async () => {
        // Arrange
        const { deps, send } = setup();

        // Act
        const result = await notifyLinkReviewOutcome(
            {
                requestId: 'r-1',
                status: 'REVOKED',
                revokedAccountUserId: 'u-old',
                requesterUserId: 'u-req'
            },
            deps
        );

        // Assert
        expect(result.sent).toBe(2);
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                type: NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW,
                recipientEmail: 'old@example.test',
                panelUrl: 'https://hospeda.test/es/mi-cuenta/asistentes-ia/',
                contactUrl: 'https://hospeda.test/es/contacto/'
            })
        );
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                type: NotificationType.WHATSAPP_LINK_REVIEW_APPROVED,
                recipientEmail: 'req@example.test'
            })
        );
    });

    it('D-2: the revocation email carries nothing about the requester', async () => {
        const { deps, send } = setup();
        await notifyLinkReviewOutcome(
            {
                requestId: 'r-1',
                status: 'REVOKED',
                revokedAccountUserId: 'u-old',
                requesterUserId: 'u-req'
            },
            deps
        );
        const oldPayload = send.mock.calls
            .map(([p]) => p as Record<string, unknown>)
            .find((p) => p.type === NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW);
        expect(JSON.stringify(oldPayload)).not.toContain('req');
        expect(Object.keys(oldPayload ?? {}).sort()).toEqual(
            ['contactUrl', 'panelUrl', 'recipientEmail', 'recipientName', 'type', 'userId'].sort()
        );
    });

    it('REJECTED: only the requester hears back, and the old account is never mailed', async () => {
        const { deps, send } = setup();
        await notifyLinkReviewOutcome(
            {
                requestId: 'r-1',
                status: 'REJECTED',
                revokedAccountUserId: 'u-old',
                requesterUserId: 'u-req'
            },
            deps
        );
        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ type: NotificationType.WHATSAPP_LINK_REVIEW_REJECTED })
        );
    });

    it('D-6: an unknown requester gets no email', async () => {
        const { deps, send } = setup();
        await notifyLinkReviewOutcome(
            {
                requestId: 'r-1',
                status: 'REJECTED',
                revokedAccountUserId: null,
                requesterUserId: null
            },
            deps
        );
        expect(send).not.toHaveBeenCalled();
    });

    it('skips deleted and missing accounts', async () => {
        const { deps, send } = setup();
        const result = await notifyLinkReviewOutcome(
            {
                requestId: 'r-1',
                status: 'REVOKED',
                revokedAccountUserId: 'u-gone',
                requesterUserId: 'u-missing'
            },
            deps
        );
        expect(result.sent).toBe(0);
        expect(send).not.toHaveBeenCalled();
    });

    it('never throws when the transport does, and still tries the second email', async () => {
        const { deps, send } = setup(async () => {
            throw new Error('smtp down');
        });
        await expect(
            notifyLinkReviewOutcome(
                {
                    requestId: 'r-1',
                    status: 'REVOKED',
                    revokedAccountUserId: 'u-old',
                    requesterUserId: 'u-req'
                },
                deps
            )
        ).resolves.toEqual({ sent: 0 });
        expect(send).toHaveBeenCalledTimes(2);
    });
});
