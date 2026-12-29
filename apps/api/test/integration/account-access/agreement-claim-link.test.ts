/**
 * HOS-3371 (A3.31: AC-18.5, AC-18.4): the claim link of an unclaimed customer leaves once when
 * their agreement is activated, from the post-commit work or from the next daily run.
 */
import {
    accountClaimInvites,
    accountClaimModel,
    agreements,
    emailOutbox,
    eq,
    getDb,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../../../packages/service-core/src/services/billing/agreement/activate-agreement-payer';
import { claimAgreementAuthorization } from '../../../../../packages/service-core/src/services/billing/agreement/claim-agreement-authorization';
import { offered } from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { buildMercadoPagoNoticePorts } from '../../../src/routes/webhooks/mercadopago-ports';
import { resendClaimLink } from '../../../src/services/account-claim/client-account.service';
import { sweepUnclaimedAccounts } from '../../../src/services/account-claim/unclaimed-account-sweep';
import { sendClaimLinkAfterActivation } from '../../../src/services/agreement-offer/send-claim-link-after-activation';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';

const now = new Date('2026-12-26T12:00:00Z');
const clock = { now: () => new Date(now) };
const DAY = 86_400_000;
const nextDay = new Date(now.getTime() + DAY);

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock });
    injectPaymentProvider({
        provider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
    });
});
// Settles whatever an earlier test left owed, so each count is about its own accounts.
beforeEach(async () => {
    await sweepUnclaimedAccounts({ now, dryRun: false });
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
    injectClock({ clock: systemClock });
    await testDb.teardown();
});

const ports = () => ({
    provider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() }),
    clock,
    beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
    afterAgreementActivatedForCustomer: sendClaimLinkAfterActivation
});

/** A customer with a pending payer; unclaimed (one day old) unless said otherwise. */
async function pendingCustomer(options: { readonly unclaimed?: boolean } = {}) {
    const offer = await getDb().transaction((tx) => offered(tx));
    if (options.unclaimed ?? true)
        await getDb()
            .update(users)
            .set({ provisionedAt: new Date(now.getTime() - DAY), emailVerified: false })
            .where(eq(users.id, offer.userId));
    const claim = await claimAgreementAuthorization({
        agreementId: offer.agreementId,
        versionId: offer.versionId,
        actorUserId: offer.userId,
        payerEmail: 'payer@example.test',
        confirmedDeclinedIds: [],
        now
    });
    return { ...offer, payerId: claim.payer.id };
}

/** Activates and returns the post-commit work, not yet run. */
async function activate(customer: { readonly payerId: string }) {
    const result = await activateAgreementPayer({ subscriptionId: customer.payerId, now }, ports());
    if (!result.activated) throw new Error('Fixture did not activate');
    return result.afterCommit;
}

const mailsOf = async (userId: string) =>
    (
        await getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId))
    ).filter(({ template }) => template === 'account.claim-invite');
const invitesOf = (userId: string) =>
    getDb().select().from(accountClaimInvites).where(eq(accountClaimInvites.userId, userId));
const change = (userId: string, values: Partial<typeof users.$inferInsert>) =>
    getDb().update(users).set(values).where(eq(users.id, userId));

describe('after the activation', () => {
    it('sends one link, in the variant of an active agreement', async () => {
        const customer = await pendingCustomer();
        const afterCommit = await activate(customer);
        expect(await mailsOf(customer.userId)).toEqual([]);
        await afterCommit();
        await afterCommit();
        const sent = await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        const mails = await mailsOf(customer.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({ agreementActive: true, reminder: false });
        expect(await invitesOf(customer.userId)).toHaveLength(1);
        expect(sent.activationLinksSent).toBe(0);
    });

    it.each(['claimed', 'ordinary'] as const)('sends nothing to a %s account', async (kind) => {
        const customer = await pendingCustomer({ unclaimed: kind === 'claimed' });
        if (kind === 'claimed') await change(customer.userId, { claimedAt: now });
        await (await activate(customer))();
        await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(await mailsOf(customer.userId)).toEqual([]);
        expect(await invitesOf(customer.userId)).toEqual([]);
    });

    it('a failing send does not undo nor fail the activation', async () => {
        const customer = await pendingCustomer();
        const result = await activateAgreementPayer(
            { subscriptionId: customer.payerId, now },
            {
                ...ports(),
                afterAgreementActivatedForCustomer: async () => {
                    throw new Error('mail down');
                }
            }
        );
        if (!result.activated) throw new Error('Fixture did not activate');
        await expect(result.afterCommit()).resolves.toEqual({ touristVipCancelled: 0 });
    });

    it('is wired where the provider notices activate', () => {
        expect(buildMercadoPagoNoticePorts().afterAgreementActivatedForCustomer).toBe(
            sendClaimLinkAfterActivation
        );
    });
});

describe('the daily run', () => {
    it('sends what a stopped process never sent, once, to an account one day old', async () => {
        const customer = await pendingCustomer();
        await activate(customer);

        const dry = await sweepUnclaimedAccounts({ now: nextDay, dryRun: true });
        expect(dry.activationLinksSent).toBe(1);
        expect(await mailsOf(customer.userId)).toEqual([]);

        const aborted = await sweepUnclaimedAccounts({
            now: nextDay,
            dryRun: false,
            signal: AbortSignal.abort()
        });
        expect(aborted.activationLinksSent).toBe(0);
        expect(await mailsOf(customer.userId)).toEqual([]);

        const first = await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        const second = await sweepUnclaimedAccounts({
            now: new Date(nextDay.getTime() + DAY),
            dryRun: false
        });
        expect([first.activationLinksSent, second.activationLinksSent]).toEqual([1, 0]);
        expect(await mailsOf(customer.userId)).toHaveLength(1);
    });

    it('owes nothing before the agreement is active', async () => {
        const customer = await pendingCustomer();
        const run = await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(run.activationLinksSent).toBe(0);
        expect(await resendClaimLink({ userId: customer.userId, now, onlyFirst: true })).toBe(
            false
        );
        expect(await mailsOf(customer.userId)).toEqual([]);
    });

    it.each([
        ['deleted', { deletedAt: now }],
        ['blocked', { banned: true }],
        ['claimed', { claimedAt: now }]
    ] as const)('sends nothing to an account %s after the activation', async (_, values) => {
        const customer = await pendingCustomer();
        const afterCommit = await activate(customer);
        await change(customer.userId, values);
        await afterCommit();
        await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(await mailsOf(customer.userId)).toEqual([]);
        expect(await invitesOf(customer.userId)).toEqual([]);
    });

    it('an expired link already left; a link to an old email did not', async () => {
        const customer = await pendingCustomer();
        await (await activate(customer))();
        await getDb()
            .update(accountClaimInvites)
            .set({ expiresAt: now })
            .where(eq(accountClaimInvites.userId, customer.userId));
        await sendClaimLinkAfterActivation({ userId: customer.userId });
        expect(await mailsOf(customer.userId)).toHaveLength(1);
        await change(customer.userId, { email: `new-${customer.userId}@example.test` });
        await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(await mailsOf(customer.userId)).toHaveLength(2);
    });

    it('reads no more than its limit', async () => {
        const first = await pendingCustomer();
        const second = await pendingCustomer();
        await activate(first);
        await activate(second);
        expect(
            await accountClaimModel.listUnclaimedWithActiveAgreementAndNoInvite({ limit: 1 })
        ).toHaveLength(1);
    });

    it('one failing account does not stop the rest, and no email is logged', async () => {
        const first = await pendingCustomer();
        const second = await pendingCustomer();
        await activate(first);
        await activate(second);
        const read = accountClaimModel.needsActivationLink;
        const spy = vi
            .spyOn(accountClaimModel, 'needsActivationLink')
            .mockImplementation(async (input, tx) => {
                if (input.userId === first.userId) throw new Error('secret@example.test');
                return read(input, tx);
            });
        const logged = vi.spyOn(apiLogger, 'error');
        const run = await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(spy).toHaveBeenCalled();
        expect(run).toMatchObject({ activationLinksSent: 1, failed: 1 });
        expect(await mailsOf(second.userId)).toHaveLength(1);
        expect(JSON.stringify(logged.mock.calls)).not.toContain('@');
    });
});

describe('AC-18.5 once, with real connections', () => {
    it('several senders at once queue one mail', async () => {
        const customer = await pendingCustomer();
        await activate(customer);
        await Promise.all(
            Array.from({ length: 4 }, () =>
                sendClaimLinkAfterActivation({ userId: customer.userId })
            )
        );
        expect(await mailsOf(customer.userId)).toHaveLength(1);
        expect(await invitesOf(customer.userId)).toHaveLength(1);
    });

    it('the activation and a run that started before it sent queue one mail', async () => {
        const customer = await pendingCustomer();
        const afterCommit = await activate(customer);
        const list = accountClaimModel.listUnclaimedWithActiveAgreementAndNoInvite;
        vi.spyOn(
            accountClaimModel,
            'listUnclaimedWithActiveAgreementAndNoInvite'
        ).mockImplementationOnce(async (input) => {
            const owed = await list(input);
            await afterCommit();
            return owed;
        });
        // Past the quiet time of an automatic resend: only "never twice" can stop it.
        const run = await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(run.activationLinksSent).toBe(0);
        expect(await mailsOf(customer.userId)).toHaveLength(1);
    });

    it('an ended agreement owes nothing', async () => {
        const customer = await pendingCustomer();
        await activate(customer);
        await getDb()
            .update(agreements)
            .set({ status: 'ENDED', endedAt: now, endReason: 'STAFF_CANCELLED' })
            .where(eq(agreements.id, customer.agreementId));
        const run = await sweepUnclaimedAccounts({ now: nextDay, dryRun: false });
        expect(run.activationLinksSent).toBe(0);
    });
});
