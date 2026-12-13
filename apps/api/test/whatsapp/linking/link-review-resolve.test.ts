/**
 * HOS-2939 `resolveLinkReview`: AC-13, AC-15, AC-17, AC-18, AC-19, AC-20, AC-22.
 * Models are in-memory fakes; the transaction runner just calls through, and
 * records the `tx` each model call received so the lock can be asserted.
 */

import { describe, expect, it, vi } from 'vitest';
import { buildLinkReviewRejectedNotice, WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    type ResolveLinkReviewDeps,
    resolveLinkReview
} from '../../../src/whatsapp/linking/link-review-resolve';

const NOW = new Date('2026-12-09T12:00:00Z');
const PHONE = '+5493442123456';
const TX = { tx: true } as never;
const CONTACT = 'https://hospeda.test/es/contacto/';

type Status = 'PENDING' | 'REVOKED' | 'REJECTED' | 'SUPERSEDED';

const setup = (
    input: {
        readonly status?: Status | null;
        readonly activeLink?: { id: string; userId: string } | null;
        readonly revokeWins?: boolean;
        readonly latestInbound?: boolean;
        readonly sendOk?: boolean;
        readonly requesterUserId?: string | null;
        readonly targetLinkId?: string | null;
    } = {}
) => {
    const request =
        input.status === null
            ? null
            : {
                  id: 'r-1',
                  phoneE164: PHONE,
                  status: input.status ?? 'PENDING',
                  requesterUserId:
                      input.requesterUserId === undefined ? 'u-req' : input.requesterUserId,
                  targetLinkId: input.targetLinkId === undefined ? 'link-now' : input.targetLinkId
              };
    const activeLink =
        input.activeLink === undefined ? { id: 'link-now', userId: 'u-old' } : input.activeLink;
    const findByIdForUpdate = vi.fn(async () => request as never);
    const resolve = vi.fn(async () => ({}) as never);
    const markRequesterNotified = vi.fn(async () => true);
    const findActiveByPhone = vi.fn(async () => activeLink as never);
    const revokeById = vi.fn(async () =>
        input.revokeWins === false ? null : ({ id: 'link-now' } as never)
    );
    const findLatestByPhone = vi.fn(async () =>
        input.latestInbound === false ? null : ({ id: 'in-last' } as never)
    );
    const sendNotice = vi.fn(async (_args: Parameters<ResolveLinkReviewDeps['sendNotice']>[0]) => ({
        ok: input.sendOk ?? true
    }));
    const notifyEmails = vi.fn(async () => ({ sent: 0 }));
    const audit = vi.fn();
    const runInTransaction = vi.fn(async (fn: (tx: never) => Promise<unknown>) => fn(TX)) as never;
    const deps: ResolveLinkReviewDeps = {
        runInTransaction,
        reviews: { findByIdForUpdate, resolve, markRequesterNotified },
        links: { findActiveByPhone, revokeById },
        inbound: { findLatestByPhone },
        sendNotice,
        notifyEmails,
        audit,
        contactUrl: () => CONTACT
    };
    return {
        deps,
        findByIdForUpdate,
        resolve,
        markRequesterNotified,
        findActiveByPhone,
        revokeById,
        sendNotice,
        notifyEmails,
        audit
    };
};

const revoke = {
    requestId: 'r-1',
    action: 'revoke',
    actorId: 'admin-1',
    reason: 'Verified ownership by phone',
    now: NOW
} as const;
const reject = { ...revoke, action: 'reject' } as const;

describe('resolveLinkReview', () => {
    it('AC-13: revokes the CURRENT active link and resolves the request, all inside the locked transaction', async () => {
        // Arrange
        const ctx = setup();

        // Act
        const result = await resolveLinkReview(revoke, ctx.deps);

        // Assert
        expect(result).toEqual({ status: 'resolved', id: 'r-1', outcome: 'REVOKED' });
        expect(ctx.findByIdForUpdate).toHaveBeenCalledWith({ id: 'r-1', tx: TX });
        expect(ctx.findActiveByPhone).toHaveBeenCalledWith({ phoneE164: PHONE, tx: TX });
        expect(ctx.revokeById).toHaveBeenCalledWith({
            linkId: 'link-now',
            revokedBy: 'admin-1',
            reason: revoke.reason,
            now: NOW,
            tx: TX
        });
        expect(ctx.revokeById).not.toHaveBeenCalledWith(
            expect.objectContaining({ linkId: 'link-STALE' })
        );
        expect(ctx.resolve).toHaveBeenCalledWith({
            id: 'r-1',
            status: 'REVOKED',
            resolvedBy: 'admin-1',
            reason: revoke.reason,
            now: NOW,
            tx: TX
        });
    });

    it.each([
        ['a different link of the same number', 'link-OLD'],
        ['no recorded target', null]
    ])('supersedes instead of revoking when the active link is %s', async (_name, targetLinkId) => {
        const ctx = setup({ targetLinkId });
        const result = await resolveLinkReview(revoke, ctx.deps);
        expect(result).toEqual({ status: 'not_pending', current: 'SUPERSEDED' });
        expect(ctx.revokeById).not.toHaveBeenCalled();
        expect(ctx.resolve).toHaveBeenCalledWith(expect.objectContaining({ status: 'SUPERSEDED' }));
        expect(ctx.audit).not.toHaveBeenCalled();
    });

    it('reject: resolves REJECTED and revokes nothing', async () => {
        const ctx = setup();
        const result = await resolveLinkReview(reject, ctx.deps);
        expect(result).toEqual({ status: 'resolved', id: 'r-1', outcome: 'REJECTED' });
        expect(ctx.revokeById).not.toHaveBeenCalled();
        expect(ctx.resolve).toHaveBeenCalledWith(expect.objectContaining({ status: 'REJECTED' }));
    });

    it.each([
        'REVOKED',
        'REJECTED',
        'SUPERSEDED'
    ] as const)('AC-15: a request already %s is refused and nothing is revoked', async (status) => {
        const ctx = setup({ status });
        const result = await resolveLinkReview(revoke, ctx.deps);
        expect(result).toEqual({ status: 'not_pending', current: status });
        expect(ctx.revokeById).not.toHaveBeenCalled();
        expect(ctx.resolve).not.toHaveBeenCalled();
        expect(ctx.sendNotice).not.toHaveBeenCalled();
        expect(ctx.audit).not.toHaveBeenCalled();
    });

    it('AC-16: an unknown id is not_found', async () => {
        const ctx = setup({ status: null });
        expect(await resolveLinkReview(revoke, ctx.deps)).toEqual({ status: 'not_found' });
    });

    it('AC-17: when the owner already unlinked, the request becomes SUPERSEDED and nothing else happens', async () => {
        const ctx = setup({ activeLink: null });
        const result = await resolveLinkReview(revoke, ctx.deps);
        expect(result).toEqual({ status: 'not_pending', current: 'SUPERSEDED' });
        expect(ctx.resolve).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'SUPERSEDED', resolvedBy: null, reason: null })
        );
        expect(ctx.revokeById).not.toHaveBeenCalled();
        expect(ctx.notifyEmails).not.toHaveBeenCalled();
    });

    it('AC-17: an owner unlink that wins the race against the revoke also supersedes', async () => {
        const ctx = setup({ revokeWins: false });
        const result = await resolveLinkReview(revoke, ctx.deps);
        expect(result).toEqual({ status: 'not_pending', current: 'SUPERSEDED' });
        expect(ctx.resolve).not.toHaveBeenCalledWith(
            expect.objectContaining({ status: 'REVOKED' })
        );
    });

    it('AC-18: audits ids only, never the number', async () => {
        const ctx = setup();
        await resolveLinkReview(revoke, ctx.deps);
        expect(ctx.audit).toHaveBeenCalledWith(
            expect.objectContaining({
                actorId: 'admin-1',
                resourceId: 'r-1',
                linkId: 'link-now',
                outcome: 'REVOKED'
            })
        );
        expect(JSON.stringify(ctx.audit.mock.calls)).not.toContain(PHONE);
        expect(JSON.stringify(ctx.audit.mock.calls)).not.toContain('3442123456');
    });

    it('AC-19: inside the window, sends «ya podés vincular» anchored on the latest inbound and marks it delivered', async () => {
        const ctx = setup();
        await resolveLinkReview(revoke, ctx.deps);
        expect(ctx.sendNotice).toHaveBeenCalledWith({
            toE164: PHONE,
            inboundId: 'in-last',
            kind: 'link_review_resolved',
            text: WHATSAPP_COPY.linkReviewApproved
        });
        expect(ctx.markRequesterNotified).toHaveBeenCalledWith({ id: 'r-1', now: NOW });
    });

    it('AC-20: when the send is refused (window closed), the notice stays owed and the emails still go', async () => {
        const ctx = setup({ sendOk: false });
        await resolveLinkReview(revoke, ctx.deps);
        expect(ctx.markRequesterNotified).not.toHaveBeenCalled();
        expect(ctx.notifyEmails).toHaveBeenCalledWith({
            requestId: 'r-1',
            status: 'REVOKED',
            revokedAccountUserId: 'u-old',
            requesterUserId: 'u-req'
        });
    });

    it('AC-22: the rejection notice gives no reason', async () => {
        const ctx = setup();
        await resolveLinkReview(reject, ctx.deps);
        const sent = ctx.sendNotice.mock.calls[0]?.[0];
        expect(sent?.text).toBe(buildLinkReviewRejectedNotice({ contactUrl: CONTACT }));
        expect(sent?.text).not.toContain(reject.reason);
        expect(ctx.notifyEmails).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'REJECTED', revokedAccountUserId: null })
        );
    });

    it('a failing WhatsApp notice never fails the resolution', async () => {
        const ctx = setup();
        ctx.sendNotice.mockRejectedValueOnce(new Error('graph down'));
        await expect(resolveLinkReview(revoke, ctx.deps)).resolves.toMatchObject({
            status: 'resolved'
        });
        expect(ctx.notifyEmails).toHaveBeenCalled();
    });
});
