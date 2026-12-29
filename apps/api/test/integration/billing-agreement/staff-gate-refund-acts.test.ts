/**
 * HOS-3593 (HOS-2211 D25, AC-10.3): the staff acts on the money of an agreement payer (confirm,
 * decline, retry, settle the remainder, settle outside, record an external charge). Each one runs
 * three times over the same committed money: on an ordinary subscription, on the payer without
 * `BILLING_MANAGE_AGREEMENTS` (403, nothing written) and on the payer with it (same result as the
 * ordinary one). Committed rows because the provider claim opens connections of its own.
 */
import {
    agreements,
    agreementVersions,
    eq,
    getDb,
    idempotencyKeys,
    inArray,
    manualPayments,
    payments,
    providerLinks,
    refundCalls,
    refunds,
    subscriptions
} from '@repo/db';
import { type PaymentProvider, PaymentProviderError } from '@repo/payments';
import type { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { confirmRefund } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import {
    baselineFake,
    cleanupConfirmRefundRows,
    confirmClock,
    confirmFake,
    confirmRows,
    seedConfirmRefund
} from '../billing-refund/confirm-refund-fixtures';
import {
    chargeClock,
    chargeFake,
    cleanupExternalChargeRows,
    paymentsForCharge,
    seedUnrecordedApprovedCharge,
    seedUnrecordedRejectedCharge
} from '../billing-refund/settle-external-charge-fixtures';
import {
    actorHeaders,
    seedManualPayment,
    seedUser,
    spyingProvider
} from '../billing-subscription/revocation-route-fixtures';
import { FORBIDDEN } from './staff-gate-fixtures';

const BASE = '/api/v1/admin/billing-refunds';
type App = ReturnType<typeof initApp>;
let refundApp: App;
let chargeApp: App;
const committed: Awaited<ReturnType<typeof seedAgreement>>[] = [];

/** One act over money already committed, ready to be requested. */
interface Act {
    readonly app: App;
    readonly path: string;
    readonly body: Readonly<Record<string, unknown>>;
    readonly permission: PermissionEnum;
    readonly adminId: string;
    readonly fake: FakePaymentProvider;
    /** Hangs the money from an agreement payer of the same customer. */
    readonly moveToPayer: () => Promise<void>;
    /** Everything the act could write. */
    readonly state: () => Promise<unknown>;
    /** The provider reads the act needs to know whose money it is. */
    readonly readsBeforeGate: readonly string[];
    /** The body of a successful act. */
    readonly result: Readonly<Record<string, unknown>>;
    /** The row the act leaves behind. */
    readonly written: () => Promise<unknown>;
    readonly expectedRow: Readonly<Record<string, unknown>>;
}

/** Commits an active agreement of the customer and returns its payer. */
async function commitPayer(userId: string, paymentMethod: 'CARD' | 'MANUAL' = 'CARD') {
    const agreement = await getDb().transaction((tx) =>
        seedAgreement({ tx, userId, paymentMethod })
    );
    committed.push(agreement);
    return agreement.payerId;
}

/** What every act over a seeded refund shares. */
function refundAct(seeded: Awaited<ReturnType<typeof seedConfirmRefund>>) {
    const state = async () => ({
        ...(await confirmRows(seeded.refundId)),
        refunds: await getDb()
            .select()
            .from(refunds)
            .where(eq(refunds.paymentId, seeded.paymentId))
            .orderBy(refunds.id),
        payment: await getDb().select().from(payments).where(eq(payments.id, seeded.paymentId))
    });
    return {
        app: refundApp,
        adminId: seeded.adminId,
        fake: confirmFake,
        readsBeforeGate: [],
        state,
        written: async () => (await confirmRows(seeded.refundId)).refund,
        moveToPayer: async () => {
            const payerId = await commitPayer(seeded.ownerId);
            await getDb()
                .update(payments)
                .set({ subscriptionId: payerId })
                .where(eq(payments.id, seeded.paymentId));
        }
    };
}

async function confirmAct(): Promise<Act> {
    const seeded = await seedConfirmRefund();
    return {
        ...refundAct(seeded),
        path: `${BASE}/${seeded.refundId}/confirm`,
        body: { confirmed: true },
        permission: PermissionEnum.BILLING_REFUND,
        result: { refundId: seeded.refundId, status: 'CONFIRMED', outcome: 'SENT' },
        expectedRow: { status: 'CONFIRMED', confirmedBy: seeded.adminId }
    };
}

async function declineAct(): Promise<Act> {
    const seeded = await seedConfirmRefund();
    return {
        ...refundAct(seeded),
        path: `${BASE}/${seeded.refundId}/decline`,
        body: { declined: true },
        permission: PermissionEnum.BILLING_REFUND,
        result: { refundId: seeded.refundId, status: 'FAILED' },
        expectedRow: { status: 'FAILED' }
    };
}

/** The fake behind a proxy that loses the answer of its first `refund`, after it landed. */
function losingFirstAnswer(): PaymentProvider {
    let lost = false;
    return new Proxy(confirmFake as PaymentProvider, {
        get(target, property) {
            const value = Reflect.get(target, property, target) as unknown;
            if (typeof value !== 'function') return value;
            return async (...args: unknown[]) => {
                const answer = await (value as (...input: unknown[]) => unknown).apply(
                    target,
                    args
                );
                if (property === 'refund' && !lost) {
                    lost = true;
                    throw new PaymentProviderError({
                        code: 'UNAVAILABLE',
                        capability: 'refund',
                        message: 'lost response'
                    });
                }
                return answer;
            };
        }
    });
}

async function retryAct(): Promise<Act> {
    const seeded = await seedConfirmRefund();
    const confirmed = await confirmRefund(
        {
            actor: {
                id: seeded.adminId,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.BILLING_REFUND]
            },
            refundId: seeded.refundId
        },
        { clock: confirmClock, provider: losingFirstAnswer() }
    );
    expect(confirmed.outcome).toBe('AWAITING_PROVIDER_ANSWER');
    return {
        ...refundAct(seeded),
        path: `${BASE}/${seeded.refundId}/retry-provider-calls`,
        body: { confirmed: true },
        permission: PermissionEnum.BILLING_REFUND,
        result: { refundId: seeded.refundId, status: 'EXECUTED', execution: 'EXECUTED' },
        expectedRow: { status: 'EXECUTED' }
    };
}

/** Refunds at the fake; its first partial refund of a charge is refused (lie M13), so twice. */
async function refundAtFake(chargeId: string, amountMinor: number): Promise<string> {
    const request = () =>
        confirmFake.refund({
            chargeId,
            amount: { amountMinor, currency: 'ARS' },
            reference: `refund-${crypto.randomUUID()}`
        });
    try {
        return (await request()).refundId;
    } catch (error) {
        if (
            !(error instanceof PaymentProviderError) ||
            error.refundRefusal !== 'AMOUNT_NOT_ACCEPTED'
        )
            throw error;
        return (await request()).refundId;
    }
}

async function remainderAct(): Promise<Act> {
    const seeded = await seedConfirmRefund(10000, 6000);
    const db = getDb();
    await db
        .update(refunds)
        .set({ status: 'CONFIRMED', confirmedBy: seeded.adminId })
        .where(eq(refunds.id, seeded.refundId));
    const accepted = await refundAtFake(seeded.chargeId, 4000);
    for (const [index, call] of [
        { amount: 4000, providerRefundId: accepted, outcome: 'ACCEPTED' },
        { amount: 2000, providerRefundId: null, outcome: 'REJECTED' }
    ].entries()) {
        const key = `refund:${seeded.refundId}:${index + 1}`;
        await db.insert(idempotencyKeys).values({
            key,
            operation: 'REFUND_CREATE',
            subjectId: seeded.refundId,
            result: { outcome: call.outcome },
            completedAt: confirmClock.now()
        });
        await db.insert(refundCalls).values({
            refundId: seeded.refundId,
            idempotencyKey: key,
            amount: call.amount,
            providerRefundId: call.providerRefundId
        });
    }
    const reference = await refundAtFake(seeded.chargeId, 2000);
    return {
        ...refundAct(seeded),
        path: `${BASE}/${seeded.refundId}/settle-remainder`,
        body: { amount: 2000, reference },
        permission: PermissionEnum.BILLING_SETTLE_EXTERNAL,
        result: {
            refundId: seeded.refundId,
            status: 'EXECUTED',
            acceptedAmount: 4000,
            remainderAmount: 2000,
            paymentOutcome: 'P4'
        },
        expectedRow: { status: 'EXECUTED', executedVia: 'EXTERNAL', externalRef: reference }
    };
}

async function externalRefundAct(): Promise<Act> {
    const seeded = await seedConfirmRefund();
    const reference = `TRX-${crypto.randomUUID()}`;
    return {
        ...refundAct(seeded),
        path: `${BASE}/external`,
        body: {
            paymentId: seeded.paymentId,
            refundId: seeded.refundId,
            amount: 10000,
            channel: 'BANK_TRANSFER',
            reference,
            reason: 'OUT_OF_FLOW_REFUND'
        },
        permission: PermissionEnum.BILLING_SETTLE_EXTERNAL,
        result: {
            refundId: seeded.refundId,
            status: 'EXECUTED',
            closedRequestedRefund: true,
            paymentOutcome: 'P3'
        },
        expectedRow: {
            status: 'EXECUTED',
            executedVia: 'EXTERNAL',
            externalChannel: 'BANK_TRANSFER',
            externalRef: reference,
            settledBy: seeded.adminId
        }
    };
}

type SeededCharge = Awaited<ReturnType<typeof seedUnrecordedApprovedCharge>>;

/** Hangs the authorization of a seeded charge from an agreement payer of the same customer. */
async function moveChargeToPayer(seeded: SeededCharge): Promise<void> {
    const payerId = await commitPayer(seeded.ownerId);
    await getDb()
        .update(providerLinks)
        .set({ subscriptionId: payerId })
        .where(eq(providerLinks.providerId, seeded.authorizationId));
}

async function externalChargeAct(): Promise<Act> {
    const seeded = await seedUnrecordedApprovedCharge();
    return {
        app: chargeApp,
        adminId: await seedUser('charge-admin'),
        fake: chargeFake,
        path: `${BASE}/external-charge`,
        body: { chargeId: seeded.chargeId },
        permission: PermissionEnum.BILLING_SETTLE_EXTERNAL,
        // The charge has no row of ours yet: only the provider knows whose it is.
        readsBeforeGate: ['readCharge'],
        moveToPayer: () => moveChargeToPayer(seeded),
        state: () => paymentsForCharge(seeded.chargeId),
        result: { paymentStatus: 'SUCCEEDED', coverage: 'WRITTEN', reception: 'P1' },
        written: async () => (await paymentsForCharge(seeded.chargeId))[0],
        expectedRow: { status: 'SUCCEEDED', providerFactId: seeded.chargeId, amount: 10000 }
    };
}

/** Requests the act and reports the answer and every provider capability it touched. */
async function request(
    act: Pick<Act, 'app' | 'path' | 'body' | 'permission' | 'adminId' | 'fake'>,
    input: { readonly agreements: boolean }
) {
    const { provider, calls } = spyingProvider(act.fake);
    injectPaymentProvider({ provider });
    const response = await act.app.request(act.path, {
        method: 'POST',
        headers: actorHeaders({
            id: act.adminId,
            role: 'ADMIN',
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                act.permission,
                ...(input.agreements ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
            ]
        }),
        body: JSON.stringify(act.body)
    });
    const json = await response.json();
    return {
        status: response.status,
        data: json.data as Record<string, unknown> | undefined,
        error: json.error as Record<string, unknown> | undefined,
        refusal: {
            status: response.status,
            code: json.error?.code as string | undefined,
            reason: json.error?.reason as string | undefined
        },
        calls
    };
}

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    validateApiEnv();
    refundApp = initApp({ clock: confirmClock, paymentProvider: confirmFake });
    chargeApp = initApp({ clock: chargeClock, paymentProvider: chargeFake });
});
afterEach(() => {
    injectPaymentProvider({ provider: baselineFake });
});
afterAll(async () => {
    const db = getDb();
    await cleanupConfirmRefundRows();
    await cleanupExternalChargeRows();
    for (const agreement of committed.splice(0)) {
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(inArray(subscriptions.id, [agreement.payerId, ...agreement.childIds]));
        await db
            .update(agreementVersions)
            .set({ status: 'ENDED', closedAt: new Date() })
            .where(eq(agreementVersions.id, agreement.versionId));
        await db
            .update(agreements)
            .set({ status: 'ENDED', endedAt: new Date(), endReason: 'STAFF_CANCELLED' })
            .where(eq(agreements.id, agreement.agreementId));
    }
    await testDb.teardown();
    vi.unstubAllEnvs();
});

describe.each([
    ['confirm a refund', confirmAct],
    ['decline a refund', declineAct],
    ['retry the provider calls of a refund', retryAct],
    ['settle the remainder of a refund', remainderAct],
    ['settle a refund outside', externalRefundAct],
    ['record an external charge', externalChargeAct]
])('%s of an agreement payer (AC-10.3)', (_name, arrange) => {
    it('answers 403 without the agreements permission and writes nothing', async () => {
        const act = await arrange();
        await act.moveToPayer();
        const before = await act.state();

        const answer = await request(act, { agreements: false });

        expect(answer.refusal).toEqual(FORBIDDEN);
        expect(answer.error).not.toHaveProperty('details');
        expect(await act.state()).toEqual(before);
        expect(answer.calls).toEqual(act.readsBeforeGate);
    });

    it('does the act with both permissions', async () => {
        const act = await arrange();
        await act.moveToPayer();

        const answer = await request(act, { agreements: true });

        expect(answer.status, JSON.stringify(answer.error)).toBe(200);
        expect(answer.data).toMatchObject(act.result);
        expect(await act.written()).toMatchObject(act.expectedRow);
    });

    it('does not ask an ordinary subscription for the agreements permission', async () => {
        const act = await arrange();

        const answer = await request(act, { agreements: false });

        expect(answer.status, JSON.stringify(answer.error)).toBe(200);
        expect(answer.data).toMatchObject(act.result);
        expect(await act.written()).toMatchObject(act.expectedRow);
    });
});

describe('the 403 answers before any 409 or 422 (AC-10.3, error-contract)', () => {
    /** A refund of a manual payment, which the provider cannot return. */
    async function manualRefund() {
        const ownerId = await seedUser('manual-owner');
        const payerId = await commitPayer(ownerId, 'MANUAL');
        const manualPaymentId = await seedManualPayment({
            subscriptionId: payerId,
            registeredBy: ownerId
        });
        const [refund] = await getDb()
            .insert(refunds)
            .values({ manualPaymentId, amount: 1500, reason: 'REVOCATION', status: 'REQUESTED' })
            .returning();
        if (!refund) throw new Error('Expected refund');
        return {
            manualPaymentId,
            refund,
            act: {
                app: refundApp,
                path: `${BASE}/${refund.id}/confirm`,
                body: { confirmed: true },
                permission: PermissionEnum.BILLING_REFUND,
                adminId: await seedUser('manual-admin'),
                fake: confirmFake
            }
        };
    }
    const NOT_REFUNDABLE = {
        status: 409,
        code: 'ALREADY_EXISTS',
        reason: 'REFUND_SOURCE_NOT_PROVIDER_REFUNDABLE'
    };

    it('confirming the refund of a manual payment of the payer', async () => {
        const { act, refund } = await manualRefund();

        expect((await request(act, { agreements: false })).refusal).toEqual(FORBIDDEN);
        expect((await request(act, { agreements: true })).refusal).toEqual(NOT_REFUNDABLE);
        const [after] = await getDb().select().from(refunds).where(eq(refunds.id, refund.id));
        expect(after).toEqual(refund);
    });

    it('confirming the refund of an ordinary manual payment answers 409 as before', async () => {
        const { act, manualPaymentId } = await manualRefund();
        const ordinary = await seedConfirmRefund();
        await getDb()
            .update(manualPayments)
            .set({ subscriptionId: ordinary.subscriptionId })
            .where(eq(manualPayments.id, manualPaymentId));

        expect((await request(act, { agreements: false })).refusal).toEqual(NOT_REFUNDABLE);
    });

    it.each([
        [
            'a declined charge',
            seedUnrecordedRejectedCharge,
            async () => undefined,
            { status: 409, code: 'ALREADY_EXISTS', reason: 'CHARGE_NOT_APPROVED' }
        ],
        [
            'a charged back charge',
            seedUnrecordedApprovedCharge,
            async (chargeId: string) => void (await chargeFake.chargeBack({ chargeId })),
            { status: 422, code: 'VALIDATION_ERROR', reason: 'CHARGE_NOT_SETTLEABLE' }
        ]
    ])('recording %s of the payer', async (_name, seed, prepare, refusal) => {
        const seeded = await seed();
        await prepare(seeded.chargeId);
        const act = {
            app: chargeApp,
            path: `${BASE}/external-charge`,
            body: { chargeId: seeded.chargeId },
            permission: PermissionEnum.BILLING_SETTLE_EXTERNAL,
            adminId: await seedUser('charge-admin'),
            fake: chargeFake
        };

        // The ordinary subscription keeps its answer; the payer asks for the permission first.
        expect((await request(act, { agreements: false })).refusal).toEqual(refusal);
        await moveChargeToPayer(seeded);
        expect((await request(act, { agreements: false })).refusal).toEqual(FORBIDDEN);
        expect((await request(act, { agreements: true })).refusal).toEqual(refusal);
        expect(await paymentsForCharge(seeded.chargeId)).toEqual([]);
    });
});
