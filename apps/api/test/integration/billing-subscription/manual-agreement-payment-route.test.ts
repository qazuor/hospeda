/**
 * HOS-3405 / HOS-3408: the admin register route over a MANUAL agreement. The service is covered
 * in service-core; this file covers the ports the route wires, which no service test reaches.
 */
import {
    agreements,
    agreementVersions,
    emailOutbox,
    eq,
    getDb,
    manualPaymentModel,
    subscriptions,
    users,
    venues
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { seedVenue } from '../../../../../packages/service-core/test/integration/services/helpers';
import { initApp } from '../../../src/app';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
import * as paymentProvider from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, seedManualRoute } from './manual-payment-route-fixtures';

vi.mock('../../../src/utils/payment-provider', async (original) => {
    const actual = await original<typeof paymentProvider>();
    return { ...actual, getPaymentProvider: vi.fn(actual.getPaymentProvider) };
});

/** March 6: the first transfer of the offered agreement arrives. */
const FIRST_PAID = new Date('2027-03-06T18:30:00.000Z');
/** April 1, 00:00 in Argentina: the next installment. */
const NEXT_DUE = new Date('2027-04-01T03:00:00.000Z');

let now = FIRST_PAID;
const clock = { now: () => now };
const fake = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
    paymentProvider.injectPaymentProvider({ provider: fake });
});
afterAll(async () => {
    injectClock({ clock: systemClock });
    await testDb.teardown();
});

const register = (input: {
    readonly adminId: string;
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
}) =>
    app.request(
        `/api/v1/admin/billing-subscription/${input.subscriptionId}/manual-payments/${input.manualPaymentId}/register`,
        {
            method: 'POST',
            headers: actorHeaders(input.adminId, [
                PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
                PermissionEnum.BILLING_MANAGE_AGREEMENTS
            ]),
            body: JSON.stringify({})
        }
    );

/** An offered MANUAL agreement of an unclaimed customer, with its first installment open. */
async function offeredAgreement() {
    const db = getDb();
    const agreement = await db.transaction((tx) =>
        seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            state: 'PENDING',
            lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
        })
    );
    await db
        .update(users)
        .set({ provisionedAt: new Date('2027-03-01T12:00:00.000Z'), emailVerified: false })
        .where(eq(users.id, agreement.userId));
    const adminId = crypto.randomUUID();
    await db.insert(users).values({ id: adminId, slug: adminId, email: `${adminId}@example.test` });
    const installment = await db.transaction((tx) =>
        manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: agreement.payerId,
            periodStart: new Date('2027-03-01T15:00:00.000Z'),
            tx
        })
    );
    return { ...agreement, adminId, manualPaymentId: installment.id };
}

/** The four subscription rows, the version and the agreement of a seeded case. */
async function statusesOf(f: Awaited<ReturnType<typeof offeredAgreement>>) {
    const db = getDb();
    const rows = await db.select().from(subscriptions).where(eq(subscriptions.userId, f.userId));
    const [version] = await db
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, f.versionId));
    const [agreement] = await db.select().from(agreements).where(eq(agreements.id, f.agreementId));
    return {
        subscriptions: rows.map((row) => row.status),
        version: version?.status,
        agreement: agreement?.status
    };
}

const claimMailsOf = async (userId: string) =>
    (
        await getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId))
    ).filter(({ template }) => template === 'account.claim-invite');

describe('admin register route over a MANUAL agreement', () => {
    it('activates it with the post-commit work, then records the next installment', async () => {
        now = FIRST_PAID;
        const f = await offeredAgreement();

        const preview = await app.request(
            `/api/v1/admin/billing-subscription/${f.payerId}/manual-payments/${f.manualPaymentId}/register`,
            {
                headers: actorHeaders(f.adminId, [
                    PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
                    PermissionEnum.BILLING_MANAGE_AGREEMENTS
                ])
            }
        );
        expect(preview.status).toBe(200);
        expect(await preview.json()).toMatchObject({
            data: {
                periodStart: FIRST_PAID.toISOString(),
                nextChargeAt: NEXT_DUE.toISOString(),
                agreement: {
                    periodEnd: NEXT_DUE.toISOString(),
                    lines: expect.arrayContaining([
                        expect.objectContaining({ vertical: 'partner' }),
                        expect.objectContaining({ vertical: 'venue' })
                    ])
                }
            }
        });

        const first = await register({
            adminId: f.adminId,
            subscriptionId: f.payerId,
            manualPaymentId: f.manualPaymentId
        });

        expect(first.status).toBe(200);
        expect(await first.json()).toMatchObject({
            data: { effect: 'S29', nextChargeAt: NEXT_DUE.toISOString() }
        });
        expect(await statusesOf(f)).toEqual({
            subscriptions: ['ACTIVE', 'ACTIVE', 'ACTIVE'],
            version: 'ACTIVE',
            agreement: 'ACTIVE'
        });
        expect(await claimMailsOf(f.userId)).toHaveLength(1);

        now = new Date('2027-04-02T15:00:00.000Z');
        const next = await getDb().transaction((tx) =>
            manualPaymentModel.insertAwaitingInstallment({
                subscriptionId: f.payerId,
                periodStart: NEXT_DUE,
                tx
            })
        );
        const second = await register({
            adminId: f.adminId,
            subscriptionId: f.payerId,
            manualPaymentId: next.id
        });

        expect(second.status).toBe(200);
        expect(await second.json()).toMatchObject({
            data: { effect: 'NONE', nextChargeAt: '2027-05-01T03:00:00.000Z' }
        });
    });

    it('answers 409 with the payer for one of its children', async () => {
        now = FIRST_PAID;
        const f = await offeredAgreement();

        const response = await register({
            adminId: f.adminId,
            subscriptionId: f.childIds[0] ?? '',
            manualPaymentId: f.manualPaymentId
        });

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
            error: {
                reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                details: { payerSubscriptionId: f.payerId }
            }
        });
    });

    it('registers a PRINCIPAL installment without asking for the payment provider', async () => {
        now = FIRST_PAID;
        const seeded = await seedManualRoute({ status: 'ACTIVE' });
        vi.mocked(paymentProvider.getPaymentProvider).mockImplementation(() => {
            throw new Error('Payment provider has not been injected');
        });

        const response = await register({
            adminId: seeded.admin.id,
            subscriptionId: seeded.subscription.id,
            manualPaymentId: seeded.installment.id
        });

        expect(response.status).toBe(200);
    });
});

const post = (input: {
    readonly adminId: string;
    readonly path: string;
    readonly withoutAgreementPermission?: boolean;
}) =>
    app.request(`/api/v1/admin/billing-subscription/${input.path}`, {
        method: 'POST',
        headers: actorHeaders(input.adminId, [
            PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
            ...(input.withoutAgreementPermission ? [] : [PermissionEnum.BILLING_MANAGE_AGREEMENTS])
        ]),
        body: JSON.stringify({})
    });

/** An offered agreement taken to SUSPENDED with its installment declared unpaid. */
async function suspendedAgreement() {
    const f = await offeredAgreement();
    const db = getDb();
    await register({
        adminId: f.adminId,
        subscriptionId: f.payerId,
        manualPaymentId: f.manualPaymentId
    });
    const next = await db.transaction((tx) =>
        manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: f.payerId,
            periodStart: NEXT_DUE,
            tx
        })
    );
    await db.transaction((tx) =>
        manualPaymentModel.closeAwaitingForSubscription({
            subscriptionId: f.payerId,
            now: NEXT_DUE,
            tx
        })
    );
    for (const id of [f.payerId, ...f.childIds])
        await db.update(subscriptions).set({ status: 'SUSPENDED' }).where(eq(subscriptions.id, id));
    return { ...f, unpaidId: next.id };
}

describe('admin late and unallocated routes over a MANUAL agreement', () => {
    it('brings every line back and publishes their coverage without a provider', async () => {
        now = FIRST_PAID;
        const f = await suspendedAgreement();
        // A venue billing took down that does not pass the publish completeness check.
        const { venueId } = await seedVenue(getDb(), {
            publicationStatus: PublicationStatusEnum.UNPUBLISHED_BY_BILLING
        });
        await getDb().update(venues).set({ ownerId: f.userId }).where(eq(venues.id, venueId));
        now = new Date('2027-04-12T15:00:00.000Z');
        vi.mocked(paymentProvider.getPaymentProvider).mockImplementation(() => {
            throw new Error('Payment provider has not been injected');
        });
        const verticals: string[] = [];
        const unsubscribe = getCoverageNotices().onCoverageChanged(async (event) => {
            if (event.userId === f.userId) verticals.push(event.vertical);
        });

        const preview = await app.request(
            `/api/v1/admin/billing-subscription/${f.payerId}/manual-payments/${f.unpaidId}/register-late`,
            {
                headers: actorHeaders(f.adminId, [
                    PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
                    PermissionEnum.BILLING_MANAGE_AGREEMENTS
                ])
            }
        );
        expect(preview.status).toBe(200);
        expect(await preview.json()).toMatchObject({
            data: {
                reimputedPeriodStart: now.toISOString(),
                nextChargeAt: '2027-05-01T03:00:00.000Z',
                lines: expect.arrayContaining([
                    expect.objectContaining({ vertical: 'partner' }),
                    expect.objectContaining({
                        vertical: 'venue',
                        returns: expect.objectContaining({
                            listings: [
                                expect.objectContaining({ id: venueId, outcome: 'INCOMPLETE' })
                            ]
                        })
                    })
                ])
            }
        });

        const response = await post({
            adminId: f.adminId,
            path: `${f.payerId}/manual-payments/${f.unpaidId}/register-late`
        });
        if (typeof unsubscribe === 'function') unsubscribe();

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
            data: { effect: 'S7', nextChargeAt: '2027-05-01T03:00:00.000Z' }
        });
        expect(verticals.sort()).toEqual(['partner', 'venue']);
        expect((await statusesOf(f)).subscriptions).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
    });

    it.each([
        'unallocated',
        'register-late'
    ] as const)('%s answers 409 with the payer for a child and 403 without the agreement permission', async (act) => {
        now = FIRST_PAID;
        const f = await offeredAgreement();
        const path = (id: string) =>
            act === 'unallocated'
                ? `${id}/manual-payments/unallocated`
                : `${id}/manual-payments/${f.manualPaymentId}/register-late`;

        const child = await post({ adminId: f.adminId, path: path(f.childIds[0] ?? '') });
        const forbidden = await post({
            adminId: f.adminId,
            path: path(f.payerId),
            withoutAgreementPermission: true
        });

        expect(child.status).toBe(409);
        expect(await child.json()).toMatchObject({
            error: {
                reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                details: { payerSubscriptionId: f.payerId }
            }
        });
        expect(forbidden.status).toBe(403);
        expect(await forbidden.json()).toMatchObject({
            error: { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' }
        });
    });
});
