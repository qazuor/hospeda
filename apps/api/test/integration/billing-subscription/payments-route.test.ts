/** HOS-2929: the admin read of a subscription's payments, for principal and complement alike. */
import { entityRefModel } from '@repo/db';
import { type EntityRef, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { AuditEventType } from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    CHARGED_AT,
    DAY_MS,
    OPTION_AMOUNT,
    retireRevocationRouteRows,
    routeClock,
    routeFake,
    seedComplement,
    seedCreditedPayment,
    seedPrincipal,
    seedRevocable,
    seedUser
} from './revocation-route-fixtures';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: audit
}));

const clock = routeClock();
const fake = routeFake(clock);
let app: ReturnType<typeof initApp>;
let readerId: string;

const pathOf = (subscriptionId: string) =>
    `/api/v1/admin/billing-subscription/${subscriptionId}/payments`;
const inspectionActor = () =>
    actorHeaders({
        id: readerId,
        role: 'ADMIN',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
        ]
    });
const expectNoRead = () =>
    expect(audit).not.toHaveBeenCalledWith(
        expect.objectContaining({ auditEvent: AuditEventType.BILLING_READ })
    );
const read = (subscriptionId: string, headers = inspectionActor()) =>
    app.request(pathOf(subscriptionId), { method: 'GET', headers });

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
});
beforeEach(async () => {
    audit.mockClear();
    readerId = await seedUser('payments-reader');
});
afterEach(async () => retireRevocationRouteRows());
afterAll(async () => {
    await retireRevocationRouteRows();
    await testDb.teardown();
});

describe('HOS-2929 subscription payments route', () => {
    it('lists a principal payment with its shape, newest first, and audits the read', async () => {
        const seeded = await seedRevocable();
        const newerAt = new Date(CHARGED_AT.getTime() + 30 * DAY_MS);
        const newer = await seedCreditedPayment({
            subscriptionId: seeded.subscriptionId,
            factAt: newerAt
        });
        const response = await read(seeded.subscriptionId);
        expect(response.status).toBe(200);
        const paymentRef = (id: string) =>
            expect.objectContaining({ type: 'payment', id, status: 'ok' });
        expect((await response.json()).data).toEqual({
            subscription: expect.objectContaining({
                type: 'subscription',
                id: seeded.subscriptionId,
                name: 'B5.5 owner · B5.5 route'
            }),
            items: [
                {
                    id: newer,
                    amount: OPTION_AMOUNT,
                    currency: 'ARS',
                    status: 'SUCCEEDED',
                    factAt: newerAt.toISOString(),
                    refundedAmount: 0,
                    settleable: true,
                    ref: paymentRef(newer)
                },
                {
                    id: seeded.paymentId,
                    amount: OPTION_AMOUNT,
                    currency: 'ARS',
                    status: 'SUCCEEDED',
                    factAt: CHARGED_AT.toISOString(),
                    refundedAmount: 0,
                    settleable: true,
                    ref: paymentRef(seeded.paymentId)
                }
            ]
        });
        expect(audit).toHaveBeenCalledWith(
            expect.objectContaining({
                auditEvent: AuditEventType.BILLING_READ,
                actorId: readerId,
                resourceType: 'subscription',
                resourceId: seeded.subscriptionId
            })
        );
    });

    it('lists the payments of a complement subscription', async () => {
        const ownerId = await seedUser('complement-owner');
        const complementId = await seedComplement({ ownerId });
        const paymentId = await seedCreditedPayment({ subscriptionId: complementId });
        const response = await read(complementId);
        expect(response.status).toBe(200);
        const { items } = (await response.json()).data;
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({ id: paymentId, settleable: true });
    });

    it('marks only SUCCEEDED and PARTIALLY_REFUNDED payments as settleable, and keeps other subscriptions out', async () => {
        const ownerId = await seedUser('mixed-owner');
        const subscriptionId = await seedPrincipal({ ownerId });
        const partial = await seedCreditedPayment({
            subscriptionId,
            status: 'PARTIALLY_REFUNDED',
            refundedAmount: 2500
        });
        const refunded = await seedCreditedPayment({
            subscriptionId,
            status: 'REFUNDED',
            refundedAmount: OPTION_AMOUNT
        });
        const failed = await seedCreditedPayment({ subscriptionId, status: 'FAILED' });
        const other = await seedRevocable();
        const response = await read(subscriptionId);
        expect(response.status).toBe(200);
        const { items } = (await response.json()).data as {
            items: { id: string; settleable: boolean; refundedAmount: number }[];
        };
        expect(items.map((item) => item.id).sort()).toEqual([partial, refunded, failed].sort());
        expect(items.find((item) => item.id === partial)).toMatchObject({
            settleable: true,
            refundedAmount: 2500
        });
        expect(items.find((item) => item.id === refunded)?.settleable).toBe(false);
        expect(items.find((item) => item.id === failed)?.settleable).toBe(false);
        expect(items.some((item) => item.id === other.paymentId)).toBe(false);
    });

    it('returns an empty list for a subscription without payments', async () => {
        const ownerId = await seedUser('empty-owner');
        const subscriptionId = await seedPrincipal({ ownerId });
        const response = await read(subscriptionId);
        expect(response.status).toBe(200);
        const { subscription, items } = (await response.json()).data;
        expect(items).toEqual([]);
        expect(subscription).toMatchObject({ id: subscriptionId, status: 'ok' });
    });

    it('names the payments with one query, however many there are, and says amount, date and payer', async () => {
        const seeded = await seedRevocable();
        const newerAt = new Date(CHARGED_AT.getTime() + 30 * DAY_MS);
        await seedCreditedPayment({ subscriptionId: seeded.subscriptionId, factAt: newerAt });
        const find = vi.spyOn(entityRefModel, 'findPayments');
        try {
            const { items } = (await (await read(seeded.subscriptionId)).json()).data as {
                items: { ref: EntityRef }[];
            };
            expect(find).toHaveBeenCalledTimes(1);
            expect(items.map(({ ref }) => ref.name)).toEqual(
                [newerAt, CHARGED_AT].map((at) => ({
                    kind: 'payment',
                    amountMinor: OPTION_AMOUNT,
                    currency: 'ARS',
                    paidAt: at.toISOString()
                }))
            );
            expect(items[0]?.ref.context).toContainEqual({
                kind: 'person',
                name: 'B5.5 owner',
                deleted: false
            });
        } finally {
            find.mockRestore();
        }
    });

    it('fails when the names cannot be read, instead of answering payments without them', async () => {
        const seeded = await seedRevocable();
        const find = vi
            .spyOn(entityRefModel, 'findPayments')
            .mockRejectedValue(new Error('names unavailable'));
        try {
            expect((await read(seeded.subscriptionId)).status).toBe(500);
        } finally {
            find.mockRestore();
        }
    });

    it('returns 401 without a session, before auditing', async () => {
        const seeded = await seedRevocable();
        const response = await read(seeded.subscriptionId, actorHeaders());
        expect(response.status).toBe(401);
        expectNoRead();
    });

    it('returns 403 without inspection permission even with settlement permission', async () => {
        const seeded = await seedRevocable();
        const headers = actorHeaders({
            id: readerId,
            role: 'ADMIN',
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.BILLING_SETTLE_EXTERNAL]
        });
        const response = await read(seeded.subscriptionId, headers);
        expect(response.status).toBe(403);
        expectNoRead();
    });

    it('returns 400 for a malformed subscription id', async () => {
        const response = await read('not-a-uuid');
        expect(response.status).toBe(400);
        expectNoRead();
    });

    it('returns 404 NOT_FOUND for an unknown subscription, before auditing', async () => {
        const response = await read(crypto.randomUUID());
        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe('NOT_FOUND');
        expectNoRead();
    });
});
