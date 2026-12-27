/**
 * HOS-3593 (HOS-2211 D25, AC-10.3): refunds of an agreement payer's payment and lifting marks on
 * an agreement payer or child also need `BILLING_MANAGE_AGREEMENTS`; listings are not gated.
 */
import { type DrizzleClient, eq, payments, reconciliationMarks, refunds, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../../src/app';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    routeClock,
    routeFake,
    spyingProvider
} from '../billing-subscription/revocation-route-fixtures';
import { withCompositionRollback } from '../billing-subscription/succession-wiring-fixtures';
import { FORBIDDEN } from './staff-gate-fixtures';

const REFUND_BASE = '/api/v1/admin/billing-refunds';
const MARK_BASE = '/api/v1/admin/billing-reconciliation/marks';
const STAFF_ID = '00000000-0000-4000-8000-000000000094';
const clock = routeClock();
const { provider, calls } = spyingProvider(routeFake(clock));

let app: ReturnType<typeof initApp>;

function headers(permission: PermissionEnum, agreements = false) {
    return actorHeaders({
        id: STAFF_ID,
        role: 'ADMIN',
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            permission,
            ...(agreements ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
        ]
    });
}

async function call(input: {
    readonly path: string;
    readonly method: 'GET' | 'POST';
    readonly permission: PermissionEnum;
    readonly agreements?: boolean;
    readonly body?: Readonly<Record<string, unknown>>;
}) {
    const response = await app.request(input.path, {
        method: input.method,
        headers: headers(input.permission, input.agreements),
        ...(input.body ? { body: JSON.stringify(input.body) } : {})
    });
    const json = await response.json();
    return {
        status: response.status,
        code: json.error?.code as string | undefined,
        reason: json.error?.reason as string | undefined,
        data: json.data as Record<string, unknown> | undefined,
        error: json.error as Record<string, unknown> | undefined
    };
}

async function seedPayerRefund(
    tx: DrizzleClient,
    payerId: string,
    refundId: string,
    paymentId: string
): Promise<void> {
    await tx.insert(payments).values({
        id: paymentId,
        subscriptionId: payerId,
        amount: 1500,
        currency: 'ARS',
        status: 'SUCCEEDED',
        provider: 'MERCADO_PAGO',
        providerFactId: crypto.randomUUID(),
        factAt: new Date('2026-01-01T00:00:00.000Z')
    });
    await tx.insert(refunds).values({
        id: refundId,
        paymentId,
        amount: 1500,
        reason: 'REVOCATION',
        status: 'REQUESTED'
    });
}

async function seedMark(tx: DrizzleClient, subscriptionId: string, markId: string): Promise<void> {
    await tx.insert(reconciliationMarks).values({
        id: markId,
        subscriptionId,
        reason: 'DIVERGENCIA_DE_MONTO',
        version: 1
    });
}

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock });
    injectPaymentProvider({ provider });
    app = initApp({ clock, paymentProvider: provider });
});
beforeEach(() => {
    calls.length = 0;
});
afterAll(async () => {
    await testDb.teardown();
    vi.unstubAllEnvs();
});

describe('agreement staff gate on refunds and marks (AC-10.3)', () => {
    it('refuses confirming a refund of the payer without the agreements permission', async () => {
        await withCompositionRollback(async (tx) => {
            const agreement = await seedAgreement({ tx });
            const refundId = crypto.randomUUID();
            const paymentId = crypto.randomUUID();
            await seedPayerRefund(tx, agreement.payerId, refundId, paymentId);

            const result = await call({
                path: `${REFUND_BASE}/${refundId}/confirm`,
                method: 'POST',
                permission: PermissionEnum.BILLING_REFUND,
                body: { confirmed: true }
            });

            expect({ status: result.status, code: result.code, reason: result.reason }).toEqual(
                FORBIDDEN
            );
            expect(result.error).not.toHaveProperty('details');
            expect(calls).toEqual([]);
        });
    });

    it('refuses lifting a mark on the payer and on a child without the permission', async () => {
        await withCompositionRollback(async (tx) => {
            const agreement = await seedAgreement({ tx });
            for (const id of [agreement.payerId, ...agreement.childIds]) {
                const markId = crypto.randomUUID();
                await seedMark(tx, id, markId);

                const result = await call({
                    path: `${MARK_BASE}/${markId}/lift`,
                    method: 'POST',
                    permission: PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK,
                    body: { expectedVersion: 1, resolveWithoutRefund: [] }
                });

                expect({
                    status: result.status,
                    code: result.code,
                    reason: result.reason
                }).toEqual(FORBIDDEN);
                expect(result.error).not.toHaveProperty('details');
                expect(calls).toEqual([]);
            }
        });
    });

    it('lifts a mark on the payer with both permissions', async () => {
        await withCompositionRollback(async (tx) => {
            await tx
                .insert(users)
                .values({ id: STAFF_ID, slug: 'gate-staff', email: 'gate-staff@example.test' })
                .onConflictDoNothing();
            const agreement = await seedAgreement({ tx });
            const markId = crypto.randomUUID();
            await seedMark(tx, agreement.payerId, markId);

            const lift = await call({
                path: `${MARK_BASE}/${markId}/lift`,
                method: 'POST',
                permission: PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK,
                agreements: true,
                body: { expectedVersion: 1, resolveWithoutRefund: [] }
            });

            expect(lift.status).toBe(200);
            expect(lift.data).toMatchObject({ markId, liftedBy: STAFF_ID, version: 2 });
            const [mark] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.id, markId));
            expect(mark).toMatchObject({ liftedBy: STAFF_ID, version: 2 });
        });
    });

    it('answers 404 for an unknown mark before the gate', async () => {
        const result = await call({
            path: `${MARK_BASE}/${crypto.randomUUID()}/lift`,
            method: 'POST',
            permission: PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK,
            body: { expectedVersion: 1, resolveWithoutRefund: [] }
        });
        expect(result.status).toBe(404);
    });

    it('does not gate the mark listing', async () => {
        const result = await call({
            path: MARK_BASE,
            method: 'GET',
            permission: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
        });
        expect(result.status).toBe(200);
    });

    it('does not gate the proposed refund listing', async () => {
        const result = await call({
            path: `${REFUND_BASE}/proposed`,
            method: 'GET',
            permission: PermissionEnum.BILLING_REFUND
        });
        expect(result.status).toBe(200);
    });
});
