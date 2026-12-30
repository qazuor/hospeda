import {
    coveredPeriods,
    emailOutbox,
    eq,
    getDb,
    manualPaymentModel,
    manualPayments,
    reconciliationMarks,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, seedManualRoute, stateOf } from './manual-payment-route-fixtures';

const clock = { now: () => new Date('2027-03-06T18:30:00Z') };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
const actions = ['register', 'declare-unpaid', 'register-late', 'unallocated'] as const;
const actors = ['act', 'agreement', 'both', 'neither'] as const;
type Action = (typeof actions)[number];
function permissions(action: Action, actor: (typeof actors)[number]) {
    const ordinary =
        action === 'declare-unpaid'
            ? PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID
            : PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT;
    return [
        ...(actor === 'act' || actor === 'both' ? [ordinary] : []),
        ...(actor === 'agreement' || actor === 'both'
            ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
            : [])
    ];
}
function request(input: {
    readonly subjectId: string;
    readonly paymentId: string;
    readonly action: Action;
    readonly method: 'GET' | 'POST';
    readonly actor: (typeof actors)[number];
}) {
    const suffix =
        input.action === 'unallocated' ? 'unallocated' : `${input.paymentId}/${input.action}`;
    return app.request(
        `/api/v1/admin/billing-subscription/${input.subjectId}/manual-payments/${suffix}`,
        {
            method: input.method,
            headers: actorHeaders(actorId, permissions(input.action, input.actor)),
            ...(input.method === 'POST' ? { body: '{}' } : {})
        }
    );
}
beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    process.env.HOSPEDA_API_DEBUG_ERRORS = 'false';
    await testDb.setup();
    validateApiEnv();
    await getDb()
        .insert(users)
        .values({ id: actorId, slug: actorId, email: `${actorId}@example.test` });
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
});

describe('agreement manual payment permission matrix', () => {
    for (const action of actions)
        for (const method of ['GET', 'POST'] as const) {
            for (const actor of actors)
                for (const subject of ['payer', 'child'] as const) {
                    if (actor === 'both' && subject === 'payer') continue;
                    it(`${method} ${action}: ${actor} on ${subject} refuses without business writes`, async () => {
                        const f = await getDb().transaction((tx) =>
                            seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING' })
                        );
                        const installment = await getDb().transaction((tx) =>
                            manualPaymentModel.insertAwaitingInstallment({
                                tx,
                                subscriptionId: f.payerId,
                                periodStart: clock.now()
                            })
                        );
                        const subjectId = subject === 'payer' ? f.payerId : f.childIds[0];
                        if (!subjectId) throw new Error('Missing child');
                        const before = await stateOf(f.payerId, installment.id);
                        const writes = () =>
                            Promise.all([
                                getDb()
                                    .select()
                                    .from(manualPayments)
                                    .where(eq(manualPayments.subscriptionId, f.payerId)),
                                getDb()
                                    .select()
                                    .from(reconciliationMarks)
                                    .where(eq(reconciliationMarks.subscriptionId, f.payerId)),
                                getDb()
                                    .select()
                                    .from(emailOutbox)
                                    .where(eq(emailOutbox.recipientUserId, f.userId))
                            ]);
                        const writesBefore = await writes();
                        const childrenBefore = await getDb()
                            .select()
                            .from(subscriptions)
                            .where(eq(subscriptions.payerSubscriptionId, f.payerId));
                        const response = await request({
                            subjectId,
                            paymentId: installment.id,
                            action,
                            method,
                            actor
                        });
                        const { error } = await response.json();
                        expect(response.status).toBe(actor === 'both' ? 409 : 403);
                        expect(error.code).toBe(actor === 'both' ? 'ALREADY_EXISTS' : 'FORBIDDEN');
                        if (actor === 'both') {
                            expect(error.reason).toBe('AGREEMENT_CHILD_ACT_ON_PAYER');
                            expect(error.details).toEqual({ payerSubscriptionId: f.payerId });
                            expect(error).toEqual({
                                code: 'ALREADY_EXISTS',
                                message: expect.any(String),
                                reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                                details: { payerSubscriptionId: f.payerId }
                            });
                        } else {
                            if (actor === 'act')
                                expect(error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
                            expect(error.details).toBeUndefined();
                            if (actor === 'act')
                                expect(error).toEqual({
                                    code: 'FORBIDDEN',
                                    message: expect.any(String),
                                    reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
                                });
                        }
                        expect(await stateOf(f.payerId, installment.id)).toEqual(before);
                        expect(await writes()).toEqual(writesBefore);
                        expect(
                            await getDb()
                                .select()
                                .from(subscriptions)
                                .where(eq(subscriptions.payerSubscriptionId, f.payerId))
                        ).toEqual(childrenBefore);
                    });
                }
        }
    it.each([
        'GET',
        'POST'
    ] as const)('allows %s register on a payer with both permissions', async (method) => {
        const f = await getDb().transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING' })
        );
        const installment = await getDb().transaction((tx) =>
            manualPaymentModel.insertAwaitingInstallment({
                tx,
                subscriptionId: f.payerId,
                periodStart: clock.now()
            })
        );
        expect(
            (
                await request({
                    subjectId: f.payerId,
                    paymentId: installment.id,
                    action: 'register',
                    method,
                    actor: 'both'
                })
            ).status
        ).toBe(200);
    });
    for (const action of actions)
        for (const method of ['GET', 'POST'] as const)
            for (const actor of actors) {
                it(`${method} ${action}: PRINCIPAL uses only its ordinary permission (${actor})`, async () => {
                    const f = await seedManualRoute({
                        status:
                            action === 'register-late'
                                ? 'SUSPENDED'
                                : action === 'declare-unpaid'
                                  ? 'GRACE_PERIOD'
                                  : 'ACTIVE',
                        installmentStatus:
                            action === 'register-late'
                                ? 'DECLARED_UNPAID'
                                : action === 'unallocated'
                                  ? 'REGISTERED'
                                  : 'AWAITING'
                    });
                    if (action === 'unallocated')
                        await getDb().insert(coveredPeriods).values({
                            subscriptionId: f.subscription.id,
                            manualPaymentId: f.installment.id,
                            periodStart: f.installment.periodStart,
                            creditedAt: clock.now()
                        });
                    const before = await stateOf(f.subscription.id, f.installment.id);
                    const response = await request({
                        subjectId: f.subscription.id,
                        paymentId: f.installment.id,
                        action,
                        method,
                        actor
                    });
                    expect(response.status).toBe(actor === 'act' || actor === 'both' ? 200 : 403);
                    if (method === 'GET' || actor === 'neither' || actor === 'agreement')
                        expect(await stateOf(f.subscription.id, f.installment.id)).toEqual(before);
                });
            }
    for (const action of ['declare-unpaid', 'register-late', 'unallocated'] as const)
        for (const method of ['GET', 'POST'] as const) {
            it(`${method} ${action}: payer accepts both permissions`, async () => {
                const f = await getDb().transaction((tx) =>
                    seedAgreement({
                        tx,
                        paymentMethod: 'MANUAL',
                        state:
                            action === 'declare-unpaid'
                                ? 'GRACE'
                                : action === 'register-late'
                                  ? 'SUSPENDED'
                                  : 'ACTIVE'
                    })
                );
                const installment = await getDb().transaction((tx) =>
                    manualPaymentModel.insertAwaitingInstallment({
                        tx,
                        subscriptionId: f.payerId,
                        periodStart: new Date('2027-03-01T03:00:00Z')
                    })
                );
                if (action === 'register-late')
                    await getDb()
                        .update(manualPayments)
                        .set({ status: 'DECLARED_UNPAID' })
                        .where(eq(manualPayments.id, installment.id));
                if (action === 'unallocated') {
                    await getDb()
                        .update(manualPayments)
                        .set({
                            status: 'REGISTERED',
                            registeredAt: clock.now(),
                            registeredBy: actorId
                        })
                        .where(eq(manualPayments.id, installment.id));
                    await getDb().insert(coveredPeriods).values({
                        subscriptionId: f.payerId,
                        manualPaymentId: installment.id,
                        periodStart: installment.periodStart,
                        creditedAt: clock.now()
                    });
                }
                const response = await request({
                    subjectId: f.payerId,
                    paymentId: installment.id,
                    action,
                    method,
                    actor: 'both'
                });
                expect(response.status).toBe(200);
            });
        }
    it('reports missing subjects before the business gate', async () => {
        expect(
            (
                await request({
                    subjectId: crypto.randomUUID(),
                    paymentId: crypto.randomUUID(),
                    action: 'register',
                    method: 'GET',
                    actor: 'act'
                })
            ).status
        ).toBe(404);
    });
});
