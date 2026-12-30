/**
 * HOS-3400 (A4b.8): a MANUAL offer nobody paid in its window closes on its own and leaves the
 * agreement offered (AC-12.10, AC-12.11, AC-5.2, AC-12.12).
 */
import {
    agreementLinks,
    agreements,
    agreementVersions,
    billingDeadlineVersions,
    eq,
    manualPayments,
    sql,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { type BillingDeadlineValues, PermissionEnum, VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { issueAgreementLink } from '../../../src/services/billing/agreement/agreement-link.service.js';
import { readOwnAgreements } from '../../../src/services/billing/agreement/read-own-agreements.service.js';
import { resolveAgreementLink } from '../../../src/services/billing/agreement/resolve-agreement-link.service.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { registerUnallocatedManualPayment } from '../../../src/services/billing/subscription/register-unallocated-manual-payment.service.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf } from './support/agreement-cancel-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import {
    cleanOffers,
    lineOf,
    offer,
    people,
    untouchedProvider
} from './support/agreement-offer-harness.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';

const deadlines = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;
const DAY_MS = 86_400_000;
const day = (n: number) => new Date(agreementFixtureNow.getTime() + n * DAY_MS);

beforeAll(async () => {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterEach(cleanOffers);
afterAll(closeServiceTestPool);

/** A MANUAL offer over two lines, and the sweep that looks at its customer alone. */
async function offeredManual() {
    const { userId, actor } = await people();
    const offered = await offer(
        actor,
        offerRequest({
            userId,
            paymentMethod: 'MANUAL',
            graceDays: null,
            lines: [await lineOf(V.VENUE), await lineOf(V.PARTNER)]
        })
    );
    const original = subscriptionModel.findExpiredAuthorizationWindows.bind(subscriptionModel);
    vi.spyOn(subscriptionModel, 'findExpiredAuthorizationWindows').mockImplementation(
        async (query) =>
            (await original({ ...query, limit: 10_000 })).filter(
                (row) => row.subscription.userId === userId
            )
    );
    const [payer] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(sql`${subscriptions.userId} = ${userId} AND ${subscriptions.class} = 'ACUERDO'`);
    if (!payer?.authorizationWindowEndsAt) throw new Error('No payer window');
    const beforeCancel = vi.fn(async () => 'SENT' as const);
    const sweep = (at: Date) =>
        expireAuthorizationWindows(100, {
            provider: untouchedProvider,
            clock: { now: () => at },
            beforeCancelNotice: { beforeCancel },
            touristVipInheritance: { inherits: async () => false }
        });
    return {
        ...offered,
        userId,
        actor,
        payerId: payer.id,
        windowEndsAt: payer.authorizationWindowEndsAt,
        beforeCancel,
        sweep
    };
}
type Offered = Awaited<ReturnType<typeof offeredManual>>;

async function stateOf(o: Offered) {
    const db = getServiceTestDb();
    const rows = await db.select().from(subscriptions).where(eq(subscriptions.userId, o.userId));
    const installments = await db
        .select()
        .from(manualPayments)
        .where(eq(manualPayments.subscriptionId, o.payerId));
    const [agreement] = await db.select().from(agreements).where(eq(agreements.id, o.agreementId));
    const [version] = await db
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, o.versionId));
    return {
        subscriptions: rows.map((row) => row.status).sort(),
        installments: installments.map((row) => row.status).sort(),
        agreement: agreement?.status,
        version: version?.status
    };
}
const OPEN = {
    subscriptions: Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION'),
    installments: ['AWAITING'],
    agreement: 'OFFERED',
    version: 'OFFERED'
};
const CLOSED = {
    subscriptions: Array.from({ length: 3 }, () => 'ABANDONED'),
    installments: ['DECLARED_UNPAID'],
    agreement: 'OFFERED',
    version: 'OFFERED'
};

const mailsOf = async (userId: string, template: string) => {
    const result = await getServiceTestDb().execute(
        sql`SELECT payload FROM email_outbox
            WHERE recipient_user_id = ${userId} AND template = ${template}`
    );
    return (result.rows as { payload: Record<string, unknown> }[]).map((row) => row.payload);
};
const registrar = (actorId: string) => ({
    id: actorId,
    roles: [],
    permissions: [
        PermissionEnum.BILLING_MANAGE_AGREEMENTS,
        PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
    ]
});

describe('AC-12.10 the window of a MANUAL offer', () => {
    it('is left alone on day 6 and one second before its end', async () => {
        const o = await offeredManual();

        expect(o.windowEndsAt).toEqual(day(7));
        expect(await o.sweep(day(6))).toMatchObject({ abandoned: 0, failed: 0 });
        expect(await o.sweep(new Date(o.windowEndsAt.getTime() - 1000))).toMatchObject({
            abandoned: 0,
            failed: 0
        });
        expect(await stateOf(o)).toEqual(OPEN);
    });

    it.each([
        ['at the very instant', 0],
        ['on day 8', DAY_MS]
    ])('closes payer, children and installment %s, once and with no call', async (_name, after) => {
        const o = await offeredManual();
        const at = new Date(o.windowEndsAt.getTime() + after);

        const first = await o.sweep(at);
        const second = await o.sweep(at);

        expect(first).toMatchObject({ abandoned: 1, activated: 0, cancelCalls: 0, failed: 0 });
        expect(second).toMatchObject({ abandoned: 0, failed: 0 });
        expect(await stateOf(o)).toEqual(CLOSED);
        expect(o.beforeCancel).not.toHaveBeenCalled();
        const notices = await mailsOf(o.userId, 'billing.signup-incomplete');
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatchObject({
            paymentMethod: 'MANUAL',
            agreement: { tradeName: 'Costa Group' }
        });
        expect(notices[0]).not.toHaveProperty('vertical');
        // A manual payer had no provider call, so no cancellation is left decided.
        expect(await decisionsOf({ payerId: o.payerId, reason: 'S3' })).toEqual([]);
    });

    it('leaves no amount due in My account, and the link answers EXPIRED', async () => {
        const o = await offeredManual();
        const { url } = await issueAgreementLink({
            actor: o.actor,
            agreementId: o.agreementId,
            now: agreementFixtureNow,
            siteUrl: 'https://example.test'
        });
        const token = url.split('#t=')[1] ?? '';

        await o.sweep(o.windowEndsAt);

        const mine = await readOwnAgreements({ userId: o.userId, now: o.windowEndsAt });
        expect(mine.agreements).toHaveLength(1);
        expect(mine.agreements[0]).toMatchObject({
            openInstallment: null,
            howToPay: null,
            authorize: null,
            payer: null
        });
        await expect(resolveAgreementLink({ token, now: o.windowEndsAt })).rejects.toMatchObject({
            code: 'GONE',
            details: { cause: 'EXPIRED' }
        });
        const [link] = await getServiceTestDb()
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.agreementVersionId, o.versionId));
        expect(link?.revokedAt).toBeNull();
    });

    it('takes the agreement before the payer', async () => {
        const o = await offeredManual();
        let racing: Promise<unknown> = Promise.resolve();

        await getServiceTestDb().transaction(async (tx) => {
            await tx.execute(sql`SELECT id FROM agreement WHERE id = ${o.agreementId} FOR UPDATE`);
            racing = o.sweep(o.windowEndsAt);
            await waitForBlockedBackends(1);
            // The sweep waits for the agreement: the payer row must still be free.
            await getServiceTestDb().transaction((other) =>
                other.execute(
                    sql`SELECT id FROM subscription WHERE id = ${o.payerId} FOR UPDATE NOWAIT`
                )
            );
        });

        expect(await racing).toMatchObject({ abandoned: 1, failed: 0 });
    });
});

describe('AC-12.12 the transfer that arrives around the expiry', () => {
    const register = (o: Offered) =>
        registerUnallocatedManualPayment(
            { actor: registrar(o.actor.id), subscriptionId: o.payerId, proofRef: 'bank-1' },
            { clock: { now: () => o.windowEndsAt } }
        );

    it('one that meets the sweep waits for it, then records and activates nothing', async () => {
        const o = await offeredManual();
        await expect(register(o)).rejects.toMatchObject({
            reason: 'MANUAL_PAYMENT_OPEN_INSTALLMENT'
        });
        let racing: Promise<unknown> = Promise.resolve();
        let transfer: ReturnType<typeof register> | undefined;

        // Both queue on the agreement, the sweep first: the transfer reads what it left.
        await getServiceTestDb().transaction(async (tx) => {
            await tx.execute(sql`SELECT id FROM agreement WHERE id = ${o.agreementId} FOR UPDATE`);
            racing = o.sweep(o.windowEndsAt);
            await waitForBlockedBackends(1);
            transfer = register(o);
            await waitForBlockedBackends(2);
        });
        await racing;
        const late = await transfer;
        if (!late) throw new Error('No transfer');

        expect(late.mark).toBe('COBRO_POSTERIOR_A_LA_BAJA');
        expect(await stateOf(o)).toEqual({
            ...CLOSED,
            installments: ['DECLARED_UNPAID', 'REGISTERED']
        });
    });
});
