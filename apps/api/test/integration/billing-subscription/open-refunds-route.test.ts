/** Exact subscription scoping and ordering of open RF1 requests (AC:1711:10). */
import { and, entityRefModel, eq, getDb, idempotencyKeys, refunds } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    CHARGED_AT,
    DAY_MS,
    NOW,
    OPTION_AMOUNT,
    REVOKER_PERMISSIONS,
    retireRevocationRouteRows,
    routeClock,
    routeFake,
    seedCreditedPayment,
    seedManualPayment,
    seedOneTimeOrphan,
    seedPrincipal,
    seedRevocable,
    seedUser
} from './revocation-route-fixtures';

const clock = routeClock();
const fake = routeFake(clock);
let app: ReturnType<typeof initApp>;
let readerId: string;
let revokerId: string;

const pathOf = (subscriptionId: string) =>
    `/api/v1/admin/billing-subscription/${subscriptionId}/open-refunds`;
const read = (subscriptionId: string) =>
    app.request(pathOf(subscriptionId), {
        method: 'GET',
        headers: actorHeaders({
            id: readerId,
            role: 'ADMIN',
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
            ]
        })
    });
const revoke = (subscriptionId: string, paymentId: string) =>
    app.request(`/api/v1/admin/billing-subscription/${subscriptionId}/revocation`, {
        method: 'POST',
        headers: actorHeaders({
            id: revokerId,
            role: 'SUPER_ADMIN',
            permissions: REVOKER_PERMISSIONS
        }),
        body: JSON.stringify({ expectedPaymentId: paymentId })
    });

async function seedRefund(input: {
    readonly paymentId?: string;
    readonly manualPaymentId?: string;
    readonly status: 'REQUESTED' | 'CONFIRMED' | 'FAILED';
    readonly createdAt?: Date;
}) {
    const [row] = await getDb()
        .insert(refunds)
        .values({
            paymentId: input.paymentId ?? null,
            manualPaymentId: input.manualPaymentId ?? null,
            amount: OPTION_AMOUNT,
            reason: 'REVOCATION',
            status: input.status,
            createdAt: input.createdAt
        })
        .returning({ id: refunds.id });
    if (!row) throw new Error('Expected refund row');
    return row.id;
}

/** The reference that names the payment of a listed refund. */
const paymentRef = ({ source, id }: { source: 'PAYMENT' | 'MANUAL_PAYMENT'; id: string }) =>
    expect.objectContaining({
        type: source === 'PAYMENT' ? 'payment' : 'manualPayment',
        id,
        status: 'ok',
        context: expect.arrayContaining([expect.objectContaining({ kind: 'person' })])
    });

async function expectedItem(
    refundId: string,
    payment: { source: 'PAYMENT' | 'MANUAL_PAYMENT'; id: string }
) {
    const [row] = await getDb()
        .select({ amount: refunds.amount, reason: refunds.reason, createdAt: refunds.createdAt })
        .from(refunds)
        .where(eq(refunds.id, refundId));
    if (!row) throw new Error('Expected persisted refund');
    return {
        refundId,
        refundAmount: row.amount,
        reason: row.reason,
        status: 'REQUESTED',
        providerRejection: null,
        requestedAt: row.createdAt.toISOString(),
        payment: { ...payment, ref: paymentRef(payment) },
        providerRefundWindow:
            payment.source === 'PAYMENT'
                ? {
                      open: true,
                      closesAt: new Date(CHARGED_AT.getTime() + 180 * DAY_MS).toISOString()
                  }
                : null
    };
}

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
});
beforeEach(async () => {
    clock.set(NOW);
    readerId = await seedUser('open-refunds-reader');
    revokerId = await seedUser('open-refunds-revoker');
});
afterEach(async () => retireRevocationRouteRows());
afterAll(async () => {
    await retireRevocationRouteRows();
    await testDb.teardown();
});

describe('TEST:1711:10 AC:1711:10 subscription open-refunds contents', () => {
    it('TEST:1711:10 AC:1711:10 lists the real S36 RF1, excluding other states and one-time add-on refunds', async () => {
        const seeded = await seedRevocable();
        const addon = await seedOneTimeOrphan({
            ownerId: seeded.ownerId,
            principalId: seeded.subscriptionId
        });
        const acted = await revoke(seeded.subscriptionId, seeded.paymentId);
        expect(acted.status).toBe(200);
        const result = await acted.json();
        const refundId = result.data.refundId as string;
        const [created] = await getDb()
            .select({ createdAt: refunds.createdAt })
            .from(refunds)
            .where(eq(refunds.id, refundId));
        if (!created) throw new Error('Expected S36 refund');

        await seedRefund({ paymentId: seeded.paymentId, status: 'CONFIRMED' });
        await seedRefund({ paymentId: seeded.paymentId, status: 'FAILED' });
        const addonRows = await getDb()
            .select({ id: refunds.id, status: refunds.status })
            .from(refunds)
            .where(and(eq(refunds.paymentId, addon.paymentId), eq(refunds.status, 'REQUESTED')));
        expect(addonRows.some(({ status }) => status === 'REQUESTED')).toBe(true);

        const response = await read(seeded.subscriptionId);
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            items: [
                {
                    refundId,
                    refundAmount: OPTION_AMOUNT,
                    reason: 'REVOCATION',
                    status: 'REQUESTED',
                    providerRejection: null,
                    requestedAt: created.createdAt.toISOString(),
                    payment: {
                        source: 'PAYMENT',
                        id: seeded.paymentId,
                        ref: paymentRef({ source: 'PAYMENT', id: seeded.paymentId })
                    },
                    providerRefundWindow: {
                        open: true,
                        closesAt: new Date(CHARGED_AT.getTime() + 180 * DAY_MS).toISOString()
                    }
                }
            ]
        });
    });

    it('lists a provider-rejected FAILED refund until action 14 settles it', async () => {
        const seeded = await seedRevocable();
        const refundId = await seedRefund({ paymentId: seeded.paymentId, status: 'FAILED' });
        const rejectedAt = new Date('2026-10-05T11:30:00.000Z');
        await getDb()
            .insert(idempotencyKeys)
            .values({
                key: `refund:${refundId}:1`,
                operation: 'REFUND_CREATE',
                subjectId: refundId,
                result: {
                    outcome: 'REJECTED',
                    code: 'REJECTED',
                    message: 'Mercado Pago request failed (401)',
                    cause: { httpStatus: 401, message: 'Unauthorized use of live credentials' }
                },
                completedAt: rejectedAt
            });

        try {
            const response = await read(seeded.subscriptionId);
            expect(response.status).toBe(200);
            expect((await response.json()).data.items).toContainEqual(
                expect.objectContaining({
                    refundId,
                    status: 'FAILED',
                    providerRejection: {
                        code: 'REJECTED',
                        message: 'Mercado Pago request failed (401)',
                        detail: 'HTTP 401 · Unauthorized use of live credentials',
                        rejectedAt: rejectedAt.toISOString()
                    }
                })
            );

            const settlePart = (amount: number, reference: string) =>
                app.request('/api/v1/admin/billing-refunds/external', {
                    method: 'POST',
                    headers: actorHeaders({
                        id: revokerId,
                        role: 'SUPER_ADMIN',
                        permissions: [
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.BILLING_SETTLE_EXTERNAL
                        ]
                    }),
                    body: JSON.stringify({
                        paymentId: seeded.paymentId,
                        refundId,
                        amount,
                        channel: 'PROVIDER_PANEL',
                        reference,
                        reason: 'OUT_OF_FLOW_REFUND'
                    })
                });
            const partial = await settlePart(5000, `panel-${crypto.randomUUID()}`);
            expect(partial.status).toBe(200);
            await expect((await read(seeded.subscriptionId)).json()).resolves.toMatchObject({
                data: { items: [expect.objectContaining({ refundId, status: 'FAILED' })] }
            });
            const settled = await settlePart(5000, `panel-${crypto.randomUUID()}`);
            expect(settled.status).toBe(200);
            expect((await settled.json()).data).toMatchObject({
                status: 'EXECUTED',
                closedRequestedRefund: false
            });
            const after = await read(seeded.subscriptionId);
            expect(after.status).toBe(200);
            expect((await after.json()).data.items).toEqual([]);
        } finally {
            await getDb().delete(idempotencyKeys).where(eq(idempotencyKeys.subjectId, refundId));
        }
    });

    it('lists a FAILED refund whose legacy rejection key recorded no message (HOS-2893)', async () => {
        const seeded = await seedRevocable();
        const refundId = await seedRefund({ paymentId: seeded.paymentId, status: 'FAILED' });
        const rejectedAt = new Date('2026-10-05T11:30:00.000Z');
        await getDb()
            .insert(idempotencyKeys)
            .values({
                key: `refund:${refundId}:1`,
                operation: 'REFUND_CREATE',
                subjectId: refundId,
                result: { code: 'REJECTED', outcome: 'REJECTED' },
                completedAt: rejectedAt
            });

        try {
            const response = await read(seeded.subscriptionId);
            expect(response.status).toBe(200);
            expect((await response.json()).data.items).toContainEqual(
                expect.objectContaining({
                    refundId,
                    status: 'FAILED',
                    providerRejection: {
                        code: 'REJECTED',
                        message: null,
                        detail: null,
                        rejectedAt: rejectedAt.toISOString()
                    }
                })
            );
        } finally {
            await getDb().delete(idempotencyKeys).where(eq(idempotencyKeys.subjectId, refundId));
        }
    });

    it('TEST:1711:10 AC:1711:10 lists a requested manual-payment refund', async () => {
        const ownerId = await seedUser('manual-owner');
        const registrarId = await seedUser('manual-registrar');
        const subscriptionId = await seedPrincipal({ ownerId, paymentMethod: 'MANUAL' });
        const manualPaymentId = await seedManualPayment({
            subscriptionId,
            registeredBy: registrarId
        });
        const refundId = await seedRefund({ manualPaymentId, status: 'REQUESTED' });
        const response = await read(subscriptionId);
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            items: [await expectedItem(refundId, { source: 'MANUAL_PAYMENT', id: manualPaymentId })]
        });
    });

    it('TEST:1711:10 AC:1711:10 isolates requested refunds to each subscription and returns them in created order', async () => {
        const first = await seedRevocable();
        const second = await seedRevocable();
        const older = new Date('2026-10-01T10:00:00.000Z');
        const newer = new Date('2026-10-02T10:00:00.000Z');
        const firstLater = await seedRefund({
            paymentId: first.paymentId,
            status: 'REQUESTED',
            createdAt: newer
        });
        const firstEarlier = await seedRefund({
            paymentId: first.paymentId,
            status: 'REQUESTED',
            createdAt: older
        });
        const secondOnly = await seedRefund({ paymentId: second.paymentId, status: 'REQUESTED' });

        const firstResponse = await read(first.subscriptionId);
        expect(firstResponse.status).toBe(200);
        expect((await firstResponse.json()).data).toEqual({
            items: [
                await expectedItem(firstEarlier, { source: 'PAYMENT', id: first.paymentId }),
                await expectedItem(firstLater, { source: 'PAYMENT', id: first.paymentId })
            ]
        });
        const secondResponse = await read(second.subscriptionId);
        expect(secondResponse.status).toBe(200);
        expect((await secondResponse.json()).data).toEqual({
            items: [await expectedItem(secondOnly, { source: 'PAYMENT', id: second.paymentId })]
        });
    });

    it('names every payment with one query, and fails when the names cannot be read', async () => {
        const seeded = await seedRevocable();
        const other = await seedCreditedPayment({ subscriptionId: seeded.subscriptionId });
        await seedRefund({ paymentId: seeded.paymentId, status: 'REQUESTED' });
        await seedRefund({ paymentId: other, status: 'REQUESTED' });
        const find = vi.spyOn(entityRefModel, 'findPayments');
        try {
            const response = await read(seeded.subscriptionId);
            expect((await response.json()).data.items).toHaveLength(2);
            expect(find).toHaveBeenCalledTimes(1);

            find.mockRejectedValue(new Error('names unavailable'));
            expect((await read(seeded.subscriptionId)).status).toBe(500);
        } finally {
            find.mockRestore();
        }
    });

    it('AC:B6:7 reports a closed provider window for a payment from 181 days ago', async () => {
        const factAt = new Date(NOW.getTime() - 181 * DAY_MS);
        const seeded = await seedRevocable({ factAt });
        const refundId = await seedRefund({ paymentId: seeded.paymentId, status: 'REQUESTED' });

        const response = await read(seeded.subscriptionId);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            items: [
                {
                    ...(await expectedItem(refundId, { source: 'PAYMENT', id: seeded.paymentId })),
                    providerRefundWindow: {
                        open: false,
                        closesAt: new Date(factAt.getTime() + 180 * DAY_MS).toISOString()
                    }
                }
            ]
        });
    });

    describe('HOS-3025 a successor living on its predecessor credit', () => {
        /** Premium succeeds Pro, which succeeds Basic. Only Basic and Pro hold a payment. */
        async function seedChain(input: { readonly proPays: boolean }) {
            const ownerId = await seedUser('chain-owner');
            const premium = await seedPrincipal({ ownerId });
            const pro = await seedPrincipal({
                ownerId,
                status: 'CANCELLED',
                succeededById: premium
            });
            const basic = await seedPrincipal({
                ownerId,
                status: 'CANCELLED',
                succeededById: pro
            });
            const basicPaymentId = await seedCreditedPayment({ subscriptionId: basic });
            const proPaymentId = input.proPays
                ? await seedCreditedPayment({ subscriptionId: pro })
                : null;
            return { ownerId, premium, pro, basic, basicPaymentId, proPaymentId };
        }

        it('shows a revoked successor the revocation refund of its predecessor payment', async () => {
            const seeded = await seedChain({ proPays: false });
            const acted = await revoke(seeded.premium, seeded.basicPaymentId);
            expect(acted.status).toBe(200);
            const refundId = (await acted.json()).data.refundId as string;

            const response = await read(seeded.premium);

            expect(response.status).toBe(200);
            expect((await response.json()).data.items).toEqual([
                await expectedItem(refundId, { source: 'PAYMENT', id: seeded.basicPaymentId })
            ]);
        });

        it('does not show a refund of a FARTHER predecessor than the payment owner', async () => {
            const seeded = await seedChain({ proPays: true });
            const farther = await seedRefund({
                paymentId: seeded.basicPaymentId,
                status: 'REQUESTED'
            });
            const owned = await seedRefund({
                paymentId: seeded.proPaymentId as string,
                status: 'REQUESTED'
            });

            const response = await read(seeded.premium);

            const ids = (await response.json()).data.items.map(
                (item: { refundId: string }) => item.refundId
            );
            expect(ids).toEqual([owned]);
            expect(ids).not.toContain(farther);
        });

        it('does not show a refund of an unrelated subscription', async () => {
            const seeded = await seedChain({ proPays: false });
            const unrelated = await seedRevocable();
            await seedRefund({ paymentId: unrelated.paymentId, status: 'REQUESTED' });
            const own = await seedRefund({ paymentId: seeded.basicPaymentId, status: 'REQUESTED' });

            const response = await read(seeded.premium);

            expect(
                (await response.json()).data.items.map(
                    (item: { refundId: string }) => item.refundId
                )
            ).toEqual([own]);
        });

        it('shows a requested manual-payment refund of the predecessor', async () => {
            const ownerId = await seedUser('chain-manual-owner');
            const registrarId = await seedUser('chain-manual-registrar');
            const successor = await seedPrincipal({ ownerId, paymentMethod: 'MANUAL' });
            const predecessor = await seedPrincipal({
                ownerId,
                paymentMethod: 'MANUAL',
                status: 'CANCELLED',
                succeededById: successor
            });
            const manualPaymentId = await seedManualPayment({
                subscriptionId: predecessor,
                registeredBy: registrarId
            });
            const refundId = await seedRefund({ manualPaymentId, status: 'REQUESTED' });

            const response = await read(successor);

            expect((await response.json()).data.items).toEqual([
                await expectedItem(refundId, { source: 'MANUAL_PAYMENT', id: manualPaymentId })
            ]);
        });

        it('shows a provider-rejected FAILED refund of the predecessor payment', async () => {
            const seeded = await seedChain({ proPays: false });
            const refundId = await seedRefund({
                paymentId: seeded.basicPaymentId,
                status: 'FAILED'
            });
            const rejectedAt = new Date('2026-10-05T11:30:00.000Z');
            await getDb()
                .insert(idempotencyKeys)
                .values({
                    key: `refund:${refundId}:1`,
                    operation: 'REFUND_CREATE',
                    subjectId: refundId,
                    result: { code: 'REJECTED', outcome: 'REJECTED' },
                    completedAt: rejectedAt
                });
            try {
                const response = await read(seeded.premium);
                expect((await response.json()).data.items).toEqual([
                    expect.objectContaining({ refundId, status: 'FAILED' })
                ]);
            } finally {
                await getDb()
                    .delete(idempotencyKeys)
                    .where(eq(idempotencyKeys.subjectId, refundId));
            }
        });
    });
});
