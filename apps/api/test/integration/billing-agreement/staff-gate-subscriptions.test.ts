/**
 * HOS-3586 (HOS-2211 D25, AC-10.3): cancelling, revoking and changing the plan of an agreement
 * row, previews included, also needs `BILLING_MANAGE_AGREEMENTS`.
 */
import {
    billingOptions,
    type DrizzleClient,
    domainEvent,
    emailOutbox,
    eq,
    inArray,
    plans,
    planVersions,
    subscriptions
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { nextPlanVersionRank } from '../../../../../packages/service-core/test/integration/services/support/plan-version-rank';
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

const BASE = '/api/v1/admin/billing-subscription';
const STAFF_ID = '00000000-0000-4000-8000-000000000093';
const clock = routeClock();
const { provider, calls } = spyingProvider(routeFake(clock));

interface Endpoint {
    readonly name: string;
    readonly path: string;
    /** The permission the route already asked for before the gate. */
    readonly permission: PermissionEnum;
    /** Present on the writes. */
    readonly body?: Readonly<Record<string, unknown>>;
}

/** Every gated endpoint of this phase. */
const ENDPOINTS: readonly Endpoint[] = [
    {
        name: 'cancellation preview',
        path: 'cancellation',
        permission: PermissionEnum.BILLING_CANCEL_SUBSCRIPTION
    },
    {
        name: 'cancellation',
        path: 'cancellation',
        permission: PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        body: { expectedOrigin: 'ACTIVE' }
    },
    {
        name: 'revocation preview',
        path: 'revocation',
        permission: PermissionEnum.BILLING_CANCEL_SUBSCRIPTION
    },
    {
        name: 'revocation',
        path: 'revocation',
        permission: PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        body: { expectedPaymentId: crypto.randomUUID() }
    },
    {
        name: 'plan change options',
        path: 'plan-change-options',
        permission: PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN
    },
    {
        name: 'plan change',
        path: 'plan-change',
        permission: PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN,
        body: { billingOptionId: crypto.randomUUID(), expectedStatus: 'ACTIVE', confirmed: true }
    }
];

let app: ReturnType<typeof initApp>;

async function call(input: {
    readonly endpoint: Endpoint;
    readonly id: string;
    readonly agreements?: boolean;
    readonly actorId?: string;
}) {
    const { endpoint } = input;
    const response = await app.request(`${BASE}/${input.id}/${endpoint.path}`, {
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

/** Everything the acts could write for this agreement. */
async function snapshot(input: {
    readonly tx: DrizzleClient;
    readonly agreement: Awaited<ReturnType<typeof seedAgreement>>;
}) {
    const { tx, agreement } = input;
    const ids = [agreement.payerId, ...agreement.childIds];
    return {
        rows: await tx
            .select()
            .from(subscriptions)
            .where(inArray(subscriptions.id, ids))
            .orderBy(subscriptions.id),
        events: await tx.select().from(domainEvent).where(inArray(domainEvent.entityId, ids)),
        mails: await tx
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, agreement.userId))
    };
}

/** Turn a seeded child into a plain manual principal on a public plan, no agreement around it. */
async function makeOrdinary(input: { readonly tx: DrizzleClient; readonly childId: string }) {
    const { tx, childId } = input;
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await tx
        .insert(plans)
        .values({ id: planId, vertical: 'venue', slug: `gate-${planId}`, name: 'Public' });
    await tx.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: 'venue',
        rank: nextPlanVersionRank(),
        current: true,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    const [option] = await tx
        .insert(billingOptions)
        .values({ planVersionId, cycle: 'monthly', amount: 1000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('Expected option');
    await tx
        .update(subscriptions)
        .set({
            planVersionId,
            paymentMethod: 'MANUAL',
            payerSubscriptionId: null,
            billingOptionId: option.id
        })
        .where(eq(subscriptions.id, childId));
}

const FORBIDDEN = {
    status: 403,
    code: 'FORBIDDEN',
    reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
} as const;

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
            const before = await snapshot({ tx, agreement });
            expect(before.rows).toHaveLength(2);

            for (const id of [agreement.payerId, ...agreement.childIds]) {
                const result = await call({ endpoint, id });

                expect(result.refusal).toEqual(FORBIDDEN);
                expect(result.error).not.toHaveProperty('details');
            }
            expect(await snapshot({ tx, agreement })).toEqual(before);
            expect(calls).toEqual([]);
        });
    });

    it('answers before the self-act and the state refusals', async () => {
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

    it('lets the payer and the child reach the act with both permissions', async () => {
        await withCompositionRollback(async (tx) => {
            const agreement = await seedAgreement({ tx });

            for (const id of [agreement.payerId, ...agreement.childIds]) {
                const result = await call({ endpoint, id, agreements: true });

                expect(result.refusal.status).not.toBe(403);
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

                const result = await call({ endpoint, id, agreements });

                expect(result.refusal.status).not.toBe(403);
                refusals.push(result.refusal);
            });
        }
        expect(refusals[0]).toEqual(refusals[1]);
    });
});
