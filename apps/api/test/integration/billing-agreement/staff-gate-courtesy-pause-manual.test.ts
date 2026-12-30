/**
 * HOS-3592 (HOS-2211 D25, AC-10.3): temporary courtesies, pauses and manual payments of an
 * agreement row, previews included, also need `BILLING_MANAGE_AGREEMENTS`.
 */
import { type DrizzleClient, manualPayments } from '@repo/db';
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
import { FORBIDDEN, makeOrdinary, snapshot } from './staff-gate-fixtures';

const BASE = '/api/v1/admin/billing-subscription';
const STAFF_ID = '00000000-0000-4000-8000-000000000094';
const clock = routeClock();
const { provider, calls } = spyingProvider(routeFake(clock));

interface Endpoint {
    readonly name: string;
    /** `{installment}` stands for an awaiting installment of the row. */
    readonly path: string;
    /** The permission the route already asked for before the gate. */
    readonly permission: PermissionEnum;
    /** Present on the writes. */
    readonly body?: Readonly<Record<string, unknown>>;
    /** What the act itself answers on a payer and on a child once the gate lets it through. */
    readonly own?: string;
    /** Present when a child answers something else than its payer. */
    readonly ownOnChild?: string;
}

const COURTESY = PermissionEnum.BILLING_GRANT_COMPLIMENTARY;
const PAUSE = PermissionEnum.BILLING_PAUSE_SUBSCRIPTION;
const REGISTER = PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT;
const DECLARE = PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID;
const INSTALLMENT = 'manual-payments/{installment}';

/** Every courtesy, pause and manual payment act on a subscription, with its preview. */
const ENDPOINTS: readonly Endpoint[] = [
    {
        name: 'courtesy grant preview',
        path: 'courtesy/grant-preview?months=1',
        permission: COURTESY
    },
    {
        name: 'courtesy grant',
        path: 'courtesy/grant',
        permission: COURTESY,
        body: { expectedStatus: 'ACTIVE', months: 1, reason: 'gate', confirmed: true },
        own: 'AGREEMENT_COURTESY_NOT_AVAILABLE'
    },
    {
        name: 'courtesy revoke preview',
        path: 'courtesy/revoke-preview',
        permission: COURTESY
    },
    {
        // Stale on an ACTIVE row: the gate has to answer before the state refusal.
        name: 'courtesy revoke',
        path: 'courtesy/revoke',
        permission: COURTESY,
        body: { expectedStatus: 'PAUSED', confirmed: true },
        own: 'ADMINISTRATIVE_ACTION_STATE_CHANGED'
    },
    { name: 'pause preview', path: 'pause-preview', permission: PAUSE },
    {
        name: 'pause',
        path: 'pause',
        permission: PAUSE,
        body: { months: 1, expectedStatus: 'ACTIVE', confirmed: true },
        own: 'AGREEMENT_PAUSE_NOT_AVAILABLE'
    },
    {
        name: 'resume',
        path: 'resume',
        permission: PAUSE,
        body: { expectedStatus: 'PAUSED', confirmed: true },
        own: 'ADMINISTRATIVE_ACTION_STATE_CHANGED'
    },
    {
        name: 'manual registration preview',
        path: `${INSTALLMENT}/register`,
        permission: REGISTER,
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'manual registration',
        path: `${INSTALLMENT}/register`,
        permission: REGISTER,
        body: {},
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'manual unpaid preview',
        path: `${INSTALLMENT}/declare-unpaid`,
        permission: DECLARE,
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'manual unpaid',
        path: `${INSTALLMENT}/declare-unpaid`,
        permission: DECLARE,
        body: {},
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'late registration preview',
        path: `${INSTALLMENT}/register-late`,
        permission: REGISTER,
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'late registration',
        path: `${INSTALLMENT}/register-late`,
        permission: REGISTER,
        body: {},
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'unallocated preview',
        path: 'manual-payments/unallocated',
        permission: REGISTER,
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    },
    {
        name: 'unallocated',
        path: 'manual-payments/unallocated',
        permission: REGISTER,
        body: {},
        own: 'MANUAL_PAYMENT_NOT_MANUAL',
        ownOnChild: 'AGREEMENT_CHILD_ACT_ON_PAYER'
    }
];

let app: ReturnType<typeof initApp>;

/** Give the row an awaiting installment, so a manual act has something to act on. */
async function seedInstallment(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
}): Promise<string> {
    const [row] = await input.tx
        .insert(manualPayments)
        .values({
            subscriptionId: input.subscriptionId,
            periodStart: clock.now(),
            status: 'AWAITING'
        })
        .returning({ id: manualPayments.id });
    if (!row) throw new Error('Expected installment');
    return row.id;
}

async function call(input: {
    readonly endpoint: Endpoint;
    readonly id: string;
    readonly installmentId?: string;
    readonly agreements?: boolean;
    readonly actorId?: string;
}) {
    const { endpoint } = input;
    const path = endpoint.path.replace('{installment}', input.installmentId ?? crypto.randomUUID());
    const response = await app.request(`${BASE}/${input.id}/${path}`, {
        method: endpoint.body ? 'POST' : 'GET',
        headers: actorHeaders({
            id: input.actorId ?? STAFF_ID,
            role: 'ADMIN',
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                endpoint.permission,
                ...(input.agreements ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
            ]
        }),
        ...(endpoint.body ? { body: JSON.stringify(endpoint.body) } : {})
    });
    const json = await response.json();
    return {
        error: json.error as Record<string, unknown> | undefined,
        refusal: {
            status: response.status,
            code: json.error?.code as string | undefined,
            reason: json.error?.reason as string | undefined
        }
    };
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

describe.each(ENDPOINTS)('agreement staff gate on $name (AC-10.3)', (endpoint) => {
    it('refuses the payer and the child without the agreements permission', async () => {
        await withCompositionRollback(async (tx) => {
            const agreement = await seedAgreement({ tx });
            const targets = [];
            for (const id of [agreement.payerId, ...agreement.childIds])
                targets.push({
                    id,
                    installmentId: await seedInstallment({ tx, subscriptionId: id })
                });
            const before = await snapshot({ tx, agreement });
            expect(before.rows).toHaveLength(2);
            expect(before.installments).toHaveLength(2);

            for (const target of targets) {
                const result = await call({ endpoint, ...target });

                expect(result.refusal).toEqual(FORBIDDEN);
                expect(result.error).not.toHaveProperty('details');
            }
            expect(await snapshot({ tx, agreement })).toEqual(before);
            expect(calls).toEqual([]);
        });
    });

    it('answers before the self-act and every other refusal of the act', async () => {
        await withCompositionRollback(async (tx) => {
            const agreement = await seedAgreement({ tx, state: 'CANCELLED' });

            for (const id of [agreement.payerId, ...agreement.childIds]) {
                for (const actorId of [STAFF_ID, agreement.userId]) {
                    const result = await call({ endpoint, id, actorId });

                    expect(result.refusal).toEqual(FORBIDDEN);
                    expect(result.error).not.toHaveProperty('details');
                }
            }
        });
    });

    it('answers 404 for an unknown id, with or without the permission', async () => {
        for (const agreements of [false, true]) {
            const result = await call({ endpoint, id: crypto.randomUUID(), agreements });

            expect(result.refusal).toEqual({
                status: 404,
                code: 'NOT_FOUND',
                reason: 'SUBSCRIPTION_NOT_FOUND'
            });
        }
    });

    it('lets the act answer for itself with both permissions', async () => {
        await withCompositionRollback(async (tx) => {
            const agreement = await seedAgreement({ tx });

            for (const id of [agreement.payerId, ...agreement.childIds]) {
                const installmentId = await seedInstallment({ tx, subscriptionId: id });

                const result = await call({ endpoint, id, installmentId, agreements: true });

                expect(result.refusal.status).not.toBe(403);
                expect(result.refusal.status).toBeLessThan(500);
                const own =
                    id === agreement.payerId ? endpoint.own : (endpoint.ownOnChild ?? endpoint.own);
                if (own) expect(result.refusal.reason).toBe(own);
            }
        });
    });

    it('answers an ordinary subscription the same with and without the permission', async () => {
        const refusals: unknown[] = [];
        for (const agreements of [false, true]) {
            await withCompositionRollback(async (tx) => {
                const { childIds } = await seedAgreement({ tx });
                const id = childIds[0] as string;
                await makeOrdinary({ tx, childId: id });
                const installmentId = await seedInstallment({ tx, subscriptionId: id });

                const result = await call({ endpoint, id, installmentId, agreements });

                expect(result.refusal.status).not.toBe(403);
                expect(result.refusal.status).not.toBe(404);
                refusals.push(result.refusal);
            });
        }
        expect(refusals[0]).toEqual(refusals[1]);
    });
});
