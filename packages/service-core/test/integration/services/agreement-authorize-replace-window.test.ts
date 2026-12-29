/**
 * HOS-3357 (AC-3.17) — the window of the replaced attempt: a payer the pre-read never saw, and
 * a before-cancel notice that answers `NOT_YET_SENT` first, so the sweep cancels later.
 */

import { eq, providerLinks, subscriptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization';
import { handleLivePreapprovalOnClosedRow } from '../../../src/services/billing/notice/live-preapproval-on-closed-row';
import { runOurCancellationRetry } from '../../../src/services/billing/reconciliation/sweep/our-cancellation-retry';
import { agreementFixtureNow } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    resetSeededReconciliationInventory,
    trackSeededReconciliationRow,
    withSeededCancellationRetryInventory
} from './reconciliation-sweep-fixtures';
import { offered } from './support/agreement-dry-run-fixtures';
import { agreementClock } from './support/agreement-lifecycle-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());
beforeEach(resetSeededReconciliationInventory);

async function fixture() {
    const db = getServiceTestDb();
    const offer = await db.transaction((tx) =>
        offered(tx, { cycle: 'monthly', verticals: ['venue', 'partner'] })
    );
    const clock = agreementClock(agreementFixtureNow);
    const provider = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    const beforeCancel = vi.fn(
        async (_input: { kind: string }): Promise<'SENT' | 'NOT_YET_SENT'> => 'NOT_YET_SENT'
    );
    const ports = {
        provider,
        clock,
        siteUrl: 'https://example.test',
        beforeCancelNotice: { beforeCancel }
    };
    const input = {
        agreementId: offer.agreementId,
        versionId: offer.versionId,
        via: { kind: 'SESSION' as const, actorUserId: offer.userId },
        payerEmail: 'first@example.test'
    };
    const { payerSubscriptionId: oldId } = await authorizeAgreement(input, ports);
    const [link] = await db
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, oldId));
    if (!link) throw new Error('Missing provider link');
    const rows = () =>
        db.select().from(subscriptions).where(eq(subscriptions.userId, offer.userId));
    const status = async () =>
        (await provider.readAuthorization({ authorizationId: link.providerId })).snapshot.status;
    const retry = () => {
        trackSeededReconciliationRow(oldId);
        return withSeededCancellationRetryInventory(() =>
            runOurCancellationRetry({ correlationId: crypto.randomUUID(), pageSize: 10 }, ports)
        );
    };
    return {
        ...offer,
        clock,
        provider,
        ports,
        input,
        oldId,
        link,
        rows,
        status,
        retry,
        beforeCancel
    };
}

describe('agreement attempt replacement window', () => {
    it('AC-3.17 refuses a replaceable payer the pre-read never saw, writing nothing', async () => {
        const f = await fixture();
        const before = await f.rows();
        await expect(
            claimAgreementAuthorization({
                agreementId: f.agreementId,
                versionId: f.versionId,
                actorUserId: f.userId,
                payerEmail: 'second@example.test',
                confirmedDeclinedIds: [],
                attemptToReplace: null,
                now: f.clock.now()
            })
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(await f.rows()).toEqual(before);
    });

    it.each([
        false,
        true
    ])('AC-5.8 cancels once the deferred notice is sent, old link approved=%s', async (approved) => {
        const f = await fixture();
        const next = await authorizeAgreement(
            { ...f.input, payerEmail: 'second@example.test' },
            f.ports
        );
        expect(await f.status()).toBe('pending');
        if (approved) {
            await f.provider.approve({ authorizationId: f.link.providerId });
            expect(
                await activateAgreementPayer(
                    { subscriptionId: f.oldId, now: f.clock.now() },
                    f.ports
                )
            ).toMatchObject({ activated: false });
            expect(
                await handleLivePreapprovalOnClosedRow(
                    { subscriptionId: f.oldId, readAt: f.clock.now(), cancelledSeenAt: null },
                    f.ports
                )
            ).toMatchObject({ outcome: 'RETRIED', retry: { outcome: 'NOTICE_PENDING' } });
        }
        expect(await f.retry()).toMatchObject({ noticePending: 1, rowsFailed: 0 });
        expect(await f.status()).toBe(approved ? 'active' : 'pending');

        f.beforeCancel.mockResolvedValue('SENT');
        expect(await f.retry()).toMatchObject({ confirmed: 1, rowsFailed: 0 });
        expect(await f.status()).toBe('cancelled');
        const rows = await f.rows();
        expect(
            rows
                .filter((row) => row.id === f.oldId || row.payerSubscriptionId === f.oldId)
                .map(({ status }) => status)
        ).toEqual(['ABANDONED', 'ABANDONED', 'ABANDONED']);
        expect(rows.find(({ id }) => id === next.payerSubscriptionId)?.status).toBe(
            'PENDING_AUTHORIZATION'
        );
        expect(new Set(f.beforeCancel.mock.calls.map(([{ kind }]) => kind))).toEqual(
            new Set(['ATTEMPT_REPLACED'])
        );
    });
});
