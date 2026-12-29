/**
 * Who owns a receipt (HOS-2566), against the real tables: a receipt carries no
 * owner column, so ownership is resolved through the payment, manual payment
 * or add-on instance it was issued for. A stranger's read is the same `null` as a missing id.
 */

import {
    agreements,
    agreementVersionLines,
    agreementVersions,
    coveredPeriods,
    domainEvent,
    eq,
    getDb,
    inArray,
    payments,
    plans,
    planVersions,
    receiptAccessTokens,
    receipts,
    refunds,
    subscriptions
} from '@repo/db';
import { PermissionEnum, type ReceiptSnapshot } from '@repo/schemas';
import { hashReceiptAccessToken } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { buildReceiptContent } from '../../../src/services/payment-receipt/receipt-content';
import {
    EMPTY_RECEIPT_DETAILS,
    readReceiptDetails
} from '../../../src/services/payment-receipt/receipt-details-read';
import {
    listOwnReceipts,
    readOwnReceipt
} from '../../../src/services/payment-receipt/receipt-read';
import { readReceiptByAccessToken } from '../../../src/services/payment-receipt/receipt-token-read';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    CHARGED_AT,
    NOW,
    retireRevocationRouteRows,
    routeClock,
    routeFake,
    seedManualPayment,
    seedOneTimeOrphan,
    seedPrincipal,
    seedRevocable,
    seedUser
} from './revocation-route-fixtures';

const clock = routeClock(NOW);
const fake = routeFake(clock);
const issued: string[] = [];
const periods: string[] = [];
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
});
afterEach(async () => {
    // Covered periods reference the payments the shared retire helper deletes.
    if (periods.length > 0) {
        await getDb()
            .delete(coveredPeriods)
            .where(inArray(coveredPeriods.id, periods.splice(0)));
    }
    // Receipts reference the payments the shared retire helper deletes.
    if (issued.length > 0) {
        await getDb()
            .delete(receipts)
            .where(inArray(receipts.id, issued.splice(0)));
    }
    await retireRevocationRouteRows();
});
afterAll(async () => {
    await testDb.teardown();
});

async function issue(input: {
    paymentId?: string;
    manualPaymentId?: string;
    dataSnapshot?: ReceiptSnapshot | null;
}): Promise<string> {
    const [row] = await getDb()
        .insert(receipts)
        .values({
            paymentId: input.paymentId ?? null,
            manualPaymentId: input.manualPaymentId ?? null,
            // `receipt_number` is unique across the table: stay clear of real numbering.
            receiptNumber: 900_000_000 + Math.floor(Math.random() * 99_000_000),
            payerName: 'Owner',
            payerEmail: 'owner@example.test',
            dataSnapshot: input.dataSnapshot ?? null
        })
        .returning({ id: receipts.id });
    if (!row) throw new Error('Expected receipt');
    issued.push(row.id);
    return row.id;
}

describe('receipt ownership (HOS-2566)', () => {
    it('reads the receipt of an automatic payment for its owner only', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issue({ paymentId });
        const stranger = await seedUser('stranger');

        const own = await readOwnReceipt({ receiptId, userId: ownerId });
        const foreign = await readOwnReceipt({ receiptId, userId: stranger });

        expect(own?.id).toBe(receiptId);
        expect(own?.amountMinor).toEqual(expect.any(Number));
        expect(own?.concept.kind).toBe('PLAN');
        expect(foreign).toBeNull();
    });

    it('reads the receipt of a manual payment for its owner only, with no amount', async () => {
        const ownerId = await seedUser('manual-owner');
        const subscriptionId = await seedPrincipal({ ownerId, paymentMethod: 'MANUAL' });
        const manualPaymentId = await seedManualPayment({ subscriptionId, registeredBy: ownerId });
        const receiptId = await issue({ manualPaymentId });
        const stranger = await seedUser('stranger');

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.amountMinor).toBeNull();
        expect(await readOwnReceipt({ receiptId, userId: stranger })).toBeNull();
    });

    it('reads the receipt of an add-on payment through the instance owner, never another account', async () => {
        const ownerId = await seedUser('addon-owner');
        const principalId = await seedPrincipal({ ownerId });
        const { paymentId } = await seedOneTimeOrphan({ ownerId, principalId });
        const receiptId = await issue({ paymentId });
        const stranger = await seedUser('stranger');

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.concept.kind).toBe('ADDON');
        expect(own?.amountMinor).toBe(5000);
        expect(await readOwnReceipt({ receiptId, userId: stranger })).toBeNull();
    });

    it("lists only the caller's receipts", async () => {
        const first = await seedRevocable();
        const second = await seedRevocable();
        await issue({ paymentId: first.paymentId });
        await issue({ paymentId: second.paymentId });

        const mine = await listOwnReceipts({ userId: first.ownerId });

        expect(mine).toHaveLength(1);
        expect(await listOwnReceipts({ userId: await seedUser('nobody') })).toHaveLength(0);
    });

    it('serves the PDF over the real route to the owner and 404s the stranger', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issue({ paymentId });
        const stranger = await seedUser('stranger');
        const path = `/api/v1/protected/billing-subscription/receipts/${receiptId}/pdf`;
        const as = (id: string) =>
            app.request(path, {
                headers: actorHeaders({
                    id,
                    role: 'USER',
                    permissions: [PermissionEnum.BILLING_VIEW_OWN]
                })
            });

        const own = await as(ownerId);

        expect(own.status).toBe(200);
        expect(own.headers.get('Content-Type')).toBe('application/pdf');
        const bytes = new Uint8Array(await own.arrayBuffer());
        expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
        expect((await as(stranger)).status).toBe(404);
    });
});

describe('receipt details for the document (HOS-2682)', () => {
    it('reads the account, plan, cycle, price and payment of an automatic payment', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receipt = await readOwnReceipt({
            receiptId: await issue({ paymentId }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(details).toMatchObject({
            accountName: 'B5.5 owner',
            vertical: 'accommodation',
            productName: 'B5.5 route',
            cycle: 'monthly',
            method: 'OTHER',
            paidAt: CHARGED_AT,
            promoCodes: [],
            planTrusted: true
        });
        expect(details.accountEmail).toMatch(/@example\.test$/);
    });

    it('reads a manual payment as manual, with its own id as reference and its period', async () => {
        const ownerId = await seedUser('manual-details');
        const subscriptionId = await seedPrincipal({ ownerId, paymentMethod: 'MANUAL' });
        const manualPaymentId = await seedManualPayment({ subscriptionId, registeredBy: ownerId });
        const receipt = await readOwnReceipt({
            receiptId: await issue({ manualPaymentId }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(details.method).toBe('MANUAL');
        expect(details.operationId).toBe(manualPaymentId);
        expect(details.paidAt).toEqual(CHARGED_AT);
        expect(details.periodStart).toEqual(new Date('2026-10-01T03:00:00.000Z'));
        expect(details.periodEnd).toEqual(new Date('2026-11-01T03:00:00.000Z'));
    });

    it('reads an add-on payment through its product, with no plan vertical', async () => {
        const ownerId = await seedUser('addon-details');
        const principalId = await seedPrincipal({ ownerId });
        const { paymentId } = await seedOneTimeOrphan({ ownerId, principalId });
        const receipt = await readOwnReceipt({
            receiptId: await issue({ paymentId }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(details).toMatchObject({
            accountName: 'B5.5 addon-details',
            vertical: null,
            productName: 'B5.6 route',
            cycle: null
        });
    });

    it('names a Mercado Pago payment as stored, and prints its open period over a released one', async () => {
        const { ownerId, subscriptionId, paymentId } = await seedRevocable();
        await getDb()
            .update(payments)
            .set({ provider: 'MERCADO_PAGO' })
            .where(eq(payments.id, paymentId));
        const rows = await getDb()
            .insert(coveredPeriods)
            .values([
                {
                    subscriptionId,
                    paymentId,
                    periodStart: new Date('2026-09-01T03:00:00.000Z'),
                    creditedAt: new Date('2026-09-01T03:00:00.000Z'),
                    releasedAt: new Date('2026-09-02T03:00:00.000Z')
                },
                {
                    subscriptionId,
                    paymentId,
                    periodStart: new Date('2026-10-01T03:00:00.000Z'),
                    creditedAt: new Date('2026-08-01T03:00:00.000Z')
                }
            ])
            .returning({ id: coveredPeriods.id });
        periods.push(...rows.map((row) => row.id));
        const receipt = await readOwnReceipt({
            receiptId: await issue({ paymentId }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(details.method).toBe('MERCADOPAGO');
        // The open row wins although the released one was credited later.
        expect(details.periodStart).toEqual(new Date('2026-10-01T03:00:00.000Z'));
        expect(details.periodEnd).toEqual(new Date('2026-11-01T03:00:00.000Z'));
        expect(details.cycle).toBe('monthly');
    });

    it('prints no plan or cycle once a scheduled change applied after the payment', async () => {
        const { ownerId, subscriptionId, paymentId } = await seedRevocable();
        // domain_event is append-only: the row stays, scoped to this fresh subscription.
        await getDb()
            .insert(domainEvent)
            .values({
                eventType: 'subscription.scheduled_change_applied',
                entityType: 'subscription',
                entityId: subscriptionId,
                actorType: 'job',
                correlationId: subscriptionId,
                occurredAt: new Date(CHARGED_AT.getTime() + 60_000)
            });
        const receipt = await readOwnReceipt({
            receiptId: await issue({ paymentId }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(details).toMatchObject({ planTrusted: false, productName: null, cycle: null });
    });
});

describe('receipt of an agreement with no frozen lines (HOS-3411)', () => {
    /** A manual agreement payer with one registered installment, covering from March 20. */
    async function seedAgreementPayment() {
        const db = getDb();
        const ownerId = await seedUser('agreement-owner');
        const [agreementId, versionId, originPlanId, planId, planVersionId] = Array.from(
            { length: 5 },
            () => crypto.randomUUID()
        ) as [string, string, string, string, string];
        await db.insert(agreements).values({
            id: agreementId,
            customerUserId: ownerId,
            tradeName: 'Costa Verde',
            status: 'ACTIVE',
            createdBy: ownerId
        });
        await db.insert(agreementVersions).values({
            id: versionId,
            agreementId,
            versionNumber: 1,
            paymentMethod: 'MANUAL',
            amountMinor: 900_000,
            cycle: 'monthly',
            graceDays: null,
            changeKind: 'INITIAL',
            status: 'ACTIVE',
            activatedAt: new Date('2026-03-20T15:00:00.000Z'),
            createdBy: ownerId
        });
        const plan = { vertical: 'venue' as const, slug: originPlanId, name: 'Origin' };
        await db.insert(plans).values({ ...plan, id: originPlanId });
        await db.insert(plans).values({
            ...plan,
            id: planId,
            slug: planId,
            name: 'Salón a medida',
            visibility: 'PRIVATE',
            originPlanId
        });
        await db.insert(planVersions).values({
            id: planVersionId,
            planId,
            vertical: 'venue',
            visibility: 'PRIVATE',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            allowsPause: false
        });
        await db
            .insert(agreementVersionLines)
            .values({ agreementVersionId: versionId, vertical: 'venue', planVersionId });
        const [payer] = await db
            .insert(subscriptions)
            .values({
                userId: ownerId,
                class: 'ACUERDO',
                agreementVersionId: versionId,
                paymentMethod: 'MANUAL',
                status: 'ACTIVE'
            })
            .returning({ id: subscriptions.id });
        if (!payer) throw new Error('Expected payer');
        const manualPaymentId = await seedManualPayment({
            subscriptionId: payer.id,
            registeredBy: ownerId
        });
        const [period] = await db
            .insert(coveredPeriods)
            .values({
                subscriptionId: payer.id,
                manualPaymentId,
                periodStart: new Date('2026-03-20T15:00:00.000Z'),
                creditedAt: new Date('2026-03-20T15:00:00.000Z')
            })
            .returning({ id: coveredPeriods.id });
        if (!period) throw new Error('Expected period');
        periods.push(period.id);
        return { ownerId, manualPaymentId };
    }

    it('names the agreement and the lines of its version, and ends on the 1st', async () => {
        const { ownerId, manualPaymentId } = await seedAgreementPayment();
        const receipt = await readOwnReceipt({
            receiptId: await issue({ manualPaymentId }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(details).toMatchObject({
            cycle: 'monthly',
            method: 'MANUAL',
            // March 20 is past the 15th: the first period runs to May 1, not April 20.
            periodEnd: new Date('2026-05-01T03:00:00.000Z'),
            agreement: {
                tradeName: 'Costa Verde',
                lines: [{ vertical: 'venue', planName: 'Salón a medida', complements: [] }]
            }
        });
        const { line } = buildReceiptContent({ receipt, details });
        expect(line).toMatchObject({
            title: 'Suscripción · Costa Verde',
            subtitle: 'Ciclo mensual',
            included: ['Comer y salir: Salón a medida'],
            period: '20/03/2026 al 30/04/2026'
        });
    });

    it('does not read the lines again when the receipt froze them', async () => {
        const { ownerId, manualPaymentId } = await seedAgreementPayment();
        const receipt = await readOwnReceipt({
            receiptId: await issue({
                manualPaymentId,
                dataSnapshot: {
                    schemaVersion: 1,
                    amounts: null,
                    plan: null,
                    vertical: null,
                    cycle: 'monthly',
                    period: null,
                    agreement: {
                        tradeName: 'Nombre de entonces',
                        lines: [{ vertical: 'venue', planName: 'Plan viejo', complements: [] }]
                    }
                }
            }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const details = await readReceiptDetails({ receipt });

        expect(Object.keys(details)).not.toContain('agreement');
        expect(buildReceiptContent({ receipt, details }).line.title).toBe(
            'Suscripción · Nombre de entonces'
        );
    });
});

describe('receipt data snapshot (HOS-2687)', () => {
    const frozen: ReceiptSnapshot = {
        schemaVersion: 1,
        amounts: {
            currency: 'ARS',
            subtotalMinor: 3000000,
            discounts: [],
            totalMinor: 3000000,
            totalSource: 'INSTALLMENT_PRICE'
        },
        plan: {
            planVersionId: '33333333-3333-4333-8333-333333333333',
            slug: 'frozen-plan',
            name: 'Congelado'
        },
        vertical: 'accommodation',
        cycle: 'monthly',
        period: { start: '2026-10-01T03:00:00.000Z', end: '2026-11-01T03:00:00.000Z' }
    };

    it('reads a manual receipt amount from its snapshot, and none without one', async () => {
        const ownerId = await seedUser('snapshot-manual-owner');
        const subscriptionId = await seedPrincipal({ ownerId, paymentMethod: 'MANUAL' });
        const withSnapshot = await seedManualPayment({ subscriptionId, registeredBy: ownerId });

        const own = await readOwnReceipt({
            receiptId: await issue({ manualPaymentId: withSnapshot, dataSnapshot: frozen }),
            userId: ownerId
        });

        expect(own).toMatchObject({ amountMinor: 3000000, currency: 'ARS', snapshot: frozen });
    });

    it('AC-2: keeps printing the frozen plan after a scheduled change applied', async () => {
        const { ownerId, subscriptionId, paymentId } = await seedRevocable();
        await getDb()
            .insert(domainEvent)
            .values({
                eventType: 'subscription.scheduled_change_applied',
                entityType: 'subscription',
                entityId: subscriptionId,
                actorType: 'job',
                correlationId: subscriptionId,
                occurredAt: new Date(CHARGED_AT.getTime() + 60_000)
            });
        const receipt = await readOwnReceipt({
            receiptId: await issue({ paymentId, dataSnapshot: { ...frozen, amounts: null } }),
            userId: ownerId
        });
        if (!receipt) throw new Error('Expected own receipt');

        const content = buildReceiptContent({
            receipt,
            details: await readReceiptDetails({ receipt })
        });

        expect(content.line.subtitle).toBe('Plan Congelado · Ciclo mensual');
        expect(content.line.period).toBe('01/10/2026 al 31/10/2026');
        expect(content.breakdown).toBeNull();
    });

    it('AC-4: treats a stored snapshot that breaks its schema as no snapshot', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issue({ paymentId });
        await getDb()
            .update(receipts)
            .set({ dataSnapshot: { schemaVersion: 99 } as unknown as ReceiptSnapshot })
            .where(eq(receipts.id, receiptId));

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.snapshot).toBeNull();
    });
});

describe('refund state of a receipt (HOS-3027)', () => {
    const T1 = new Date('2026-12-01T15:00:00.000Z');
    const T2 = new Date('2026-12-05T18:30:00.000Z');
    const T3 = new Date('2026-12-09T09:00:00.000Z');

    async function refund(input: {
        readonly paymentId?: string;
        readonly manualPaymentId?: string;
        readonly amount: number;
        readonly status: 'REQUESTED' | 'CONFIRMED' | 'EXECUTED' | 'FAILED';
        readonly executedAt?: Date;
    }): Promise<void> {
        const executed = input.status === 'EXECUTED';
        await getDb()
            .insert(refunds)
            .values({
                paymentId: input.paymentId ?? null,
                manualPaymentId: input.manualPaymentId ?? null,
                amount: input.amount,
                reason: 'hos-3027-test',
                status: input.status,
                executedVia: executed ? 'EXTERNAL' : null,
                externalChannel: executed ? 'BANK_TRANSFER' : null,
                executedAt: executed ? (input.executedAt ?? T1) : null
            });
    }

    async function manualReceipt(label: string) {
        const ownerId = await seedUser(label);
        const subscriptionId = await seedPrincipal({ ownerId, paymentMethod: 'MANUAL' });
        const manualPaymentId = await seedManualPayment({ subscriptionId, registeredBy: ownerId });
        const receiptId = await issue({ manualPaymentId });
        return { ownerId, manualPaymentId, receiptId };
    }

    it('sums the executed refunds of a manual receipt and takes the latest execution date', async () => {
        const { ownerId, manualPaymentId, receiptId } = await manualReceipt('refund-manual');
        await refund({ manualPaymentId, amount: 100_000, status: 'EXECUTED', executedAt: T1 });
        await refund({ manualPaymentId, amount: 200_000, status: 'EXECUTED', executedAt: T2 });

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.refund?.refundedAmountMinor).toBe(300_000);
        expect(own?.refund?.refundedAt?.toISOString()).toBe(T2.toISOString());
    });

    it('ignores refunds that were requested, confirmed or failed but never executed', async () => {
        const { ownerId, manualPaymentId, receiptId } = await manualReceipt('refund-pending');
        await refund({ manualPaymentId, amount: 100_000, status: 'EXECUTED', executedAt: T1 });
        await refund({ manualPaymentId, amount: 999_000, status: 'REQUESTED' });
        await refund({ manualPaymentId, amount: 888_000, status: 'CONFIRMED' });
        await refund({ manualPaymentId, amount: 777_000, status: 'FAILED' });

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.refund).toEqual({ refundedAmountMinor: 100_000, refundedAt: T1 });
    });

    it('shows no refund when only non-executed refunds exist', async () => {
        const { ownerId, manualPaymentId, receiptId } = await manualReceipt('refund-none');
        await refund({ manualPaymentId, amount: 50_000, status: 'REQUESTED' });
        await refund({ manualPaymentId, amount: 60_000, status: 'FAILED' });

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.refund).toBeNull();
    });

    it('does not leak the refund of another payment into this receipt or this list', async () => {
        const mine = await manualReceipt('refund-mine');
        const other = await manualReceipt('refund-other');
        await refund({
            manualPaymentId: other.manualPaymentId,
            amount: 400_000,
            status: 'EXECUTED',
            executedAt: T3
        });

        const own = await readOwnReceipt({ receiptId: mine.receiptId, userId: mine.ownerId });
        const list = await listOwnReceipts({ userId: mine.ownerId });
        const theirs = await readOwnReceipt({ receiptId: other.receiptId, userId: other.ownerId });

        expect(own?.refund).toBeNull();
        expect(list.map((r) => r.refund)).toEqual([null]);
        expect(theirs?.refund?.refundedAmountMinor).toBe(400_000);
    });

    it('takes the amount of an automatic payment from payment.refunded_amount and the date from its executed refund', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issue({ paymentId });
        const [paid] = await getDb()
            .select({ amount: payments.amount })
            .from(payments)
            .where(eq(payments.id, paymentId));
        if (!paid) throw new Error('Expected payment');
        await getDb()
            .update(payments)
            .set({ refundedAmount: paid.amount, status: 'REFUNDED' })
            .where(eq(payments.id, paymentId));
        await refund({ paymentId, amount: paid.amount, status: 'EXECUTED', executedAt: T2 });

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.refund).toEqual({ refundedAmountMinor: paid.amount, refundedAt: T2 });
        expect(own?.amountMinor).toBe(paid.amount);
    });

    it('shows no refund on an automatic payment that was never refunded', async () => {
        const { ownerId, paymentId } = await seedRevocable();
        const receiptId = await issue({ paymentId });

        const own = await readOwnReceipt({ receiptId, userId: ownerId });

        expect(own?.refund).toBeNull();
    });

    it('reaches the receipt opened by its emailed token and its PDF', async () => {
        const { ownerId, manualPaymentId, receiptId } = await manualReceipt('refund-token');
        await refund({ manualPaymentId, amount: 120_000, status: 'EXECUTED', executedAt: T2 });
        const token = `hos3027-${crypto.randomUUID()}`;
        await getDb()
            .insert(receiptAccessTokens)
            .values({
                receiptId,
                userId: ownerId,
                tokenHash: hashReceiptAccessToken({ token }).hash,
                expiresAt: new Date(Date.now() + 60_000)
            });

        const opened = await readReceiptByAccessToken({ receiptId, token });
        const content = opened
            ? buildReceiptContent({ receipt: opened, details: EMPTY_RECEIPT_DETAILS })
            : null;

        expect(opened?.refund?.refundedAmountMinor).toBe(120_000);
        expect(content?.refund?.title).toBe('Con devolución');
        expect(content?.refund?.rows.map((row) => row.label)).toContain('Importe devuelto');
    });
});
