/**
 * HOS-3748 / AC-F7a-9.7: each manual payment change says in the panel's register who did what
 * to which subscription and which fields were sent, and never the proof itself.
 */
import { and, auditLogEntries, coveredPeriods, eq, getDb } from '@repo/db';
import { AuditEventType } from '@repo/logger';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    clock,
    fake,
    NOW,
    PERIOD_START,
    retireManualRouteNotices,
    seedManualRoute
} from './manual-payment-route-fixtures';

let app: ReturnType<typeof initApp>;
const PROOF = 'proof-of-transfer-3748';

type Seeded = Awaited<ReturnType<typeof seedManualRoute>>;

/** The four changes: what each one needs seeded, its path and the action it records. */
const CHANGES = [
    {
        action: 'register-manual-payment',
        seed: async () => seedManualRoute(),
        path: ({ installment }: Seeded) => `/${installment.id}/register`,
        pattern: '/:manualPaymentId/register',
        takesProof: true
    },
    {
        action: 'register-late-manual-payment',
        seed: async () =>
            seedManualRoute({ status: 'SUSPENDED', installmentStatus: 'DECLARED_UNPAID' }),
        path: ({ installment }: Seeded) => `/${installment.id}/register-late`,
        pattern: '/:manualPaymentId/register-late',
        takesProof: true
    },
    {
        action: 'register-unallocated-manual-payment',
        seed: async () => {
            const seeded = await seedManualRoute({
                status: 'ACTIVE',
                installmentStatus: 'REGISTERED'
            });
            await getDb().insert(coveredPeriods).values({
                subscriptionId: seeded.subscription.id,
                manualPaymentId: seeded.installment.id,
                periodStart: PERIOD_START,
                creditedAt: NOW
            });
            return seeded;
        },
        path: () => '/unallocated',
        pattern: '/unallocated',
        takesProof: true
    },
    {
        action: 'declare-manual-unpaid',
        seed: async () => seedManualRoute({ status: 'GRACE_PERIOD', prior: true }),
        path: ({ installment }: Seeded) => `/${installment.id}/declare-unpaid`,
        pattern: '/:manualPaymentId/declare-unpaid',
        takesProof: false
    }
] as const;

const post = async ({
    seeded,
    path,
    body
}: {
    readonly seeded: Seeded;
    readonly path: string;
    readonly body?: Record<string, unknown>;
}) =>
    app.request(
        `/api/v1/admin/billing-subscription/${seeded.subscription.id}/manual-payments${path}`,
        {
            method: 'POST',
            headers: actorHeaders(seeded.admin.id, [
                PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
                PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID
            ]),
            ...(body ? { body: JSON.stringify(body) } : {})
        }
    );

/** The rows the panel's register keeps of one subscription, the intent first. */
const registerOf = async (subscriptionId: string) => {
    const rows = await getDb()
        .select()
        .from(auditLogEntries)
        .where(
            and(
                eq(auditLogEntries.eventType, AuditEventType.ADMIN_MUTATION),
                eq(auditLogEntries.targetId, subscriptionId)
            )
        );
    return rows.sort((a, b) => Number(a.intentId !== null) - Number(b.intentId !== null));
};

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
    injectPaymentProvider({ provider: fake });
});
afterAll(async () => {
    await retireManualRouteNotices();
    await testDb.teardown();
});
afterEach(retireManualRouteNotices);

describe('HOS-3748 manual payments in the panel register', () => {
    it.each(CHANGES)('$action: actor, subscription, action, result and field names', async ({
        action,
        seed,
        path,
        pattern,
        takesProof
    }) => {
        const seeded = await seed();

        const response = await post({
            seeded,
            path: path(seeded),
            ...(takesProof ? { body: { proofRef: PROOF } } : {})
        });

        expect(response.status).toBe(200);
        const rows = await registerOf(seeded.subscription.id);
        const change = {
            actorId: seeded.admin.id,
            entity: 'subscription',
            action,
            targetId: seeded.subscription.id,
            changedFields: takesProof ? ['proofRef'] : [],
            path: `/api/v1/admin/billing-subscription/:subscriptionId/manual-payments${pattern}`
        };
        expect(rows).toMatchObject([
            { ...change, statusCode: null },
            { ...change, statusCode: 200, intentId: rows[0]?.id }
        ]);
        expect(JSON.stringify(rows)).not.toContain(PROOF);
    });

    it.each(
        CHANGES.filter(({ takesProof }) => takesProof)
    )('$action: no field when no proof was sent', async ({ seed, path }) => {
        const seeded = await seed();

        expect((await post({ seeded, path: path(seeded), body: {} })).status).toBe(200);

        const rows = await registerOf(seeded.subscription.id);
        expect(rows.map((row) => row.changedFields)).toEqual([[], []]);
    });

    it('a refused change keeps its status code, and not the proof', async () => {
        const seeded = await seedManualRoute({
            status: 'ACTIVE',
            installmentStatus: 'DECLARED_UNPAID'
        });

        const response = await post({
            seeded,
            path: `/${seeded.installment.id}/register`,
            body: { proofRef: PROOF }
        });

        expect(response.status).toBeGreaterThanOrEqual(400);
        const rows = await registerOf(seeded.subscription.id);
        expect(rows.map((row) => row.statusCode)).toEqual([null, response.status]);
        expect(rows[1]).toMatchObject({ action: 'register-manual-payment' });
        expect(JSON.stringify(rows)).not.toContain(PROOF);
    });
});
