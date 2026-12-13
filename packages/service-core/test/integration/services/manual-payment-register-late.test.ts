import {
    billingOptions,
    coveredPeriods,
    type DrizzleClient,
    eq,
    inArray,
    manualPayments,
    payments,
    plans,
    planVersions,
    receipts,
    subscriptionScheduledChanges,
    subscriptions,
    successionRetainedPayments,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    previewLateManualPaymentRegistration,
    registerLateManualPayment
} from '../../../src/services/billing/subscription/register-late-manual-payment.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

const now = new Date('2026-09-04T12:00:00.000Z');
const runningPeriod = new Date('2026-09-03T12:00:00.000Z');
const clock = { now: () => now };
const seededPayerIds: string[] = [];

/**
 * Deletes the rows each case committed. A reactivated MANUAL row left behind is due for
 * any later run of the manual installment opener, a global sweep: the HOS-2130 file's sweep
 * opened one and its spy applier moved it onto that file's plan, which then blocked the
 * HOS-2130 cleanup (HOS-1640 CI). Every row of each case's payer goes, successors too.
 */
afterEach(async () => {
    const payerIds = seededPayerIds.splice(0);
    if (payerIds.length === 0) return;
    const db = getServiceTestDb();
    const owned = await db
        .select({ id: subscriptions.id, succeedsId: subscriptions.succeedsId })
        .from(subscriptions)
        .where(inArray(subscriptions.userId, payerIds));
    const ids = owned.map((row) => row.id);
    if (ids.length === 0) return;
    await db
        .delete(subscriptionScheduledChanges)
        .where(inArray(subscriptionScheduledChanges.subscriptionId, ids));
    await db
        .delete(successionRetainedPayments)
        .where(inArray(successionRetainedPayments.subscriptionId, ids));
    const installmentIds = (
        await db
            .select({ id: manualPayments.id })
            .from(manualPayments)
            .where(inArray(manualPayments.subscriptionId, ids))
    ).map((row) => row.id);
    const paymentIds = (
        await db
            .select({ id: payments.id })
            .from(payments)
            .where(inArray(payments.subscriptionId, ids))
    ).map((row) => row.id);
    if (installmentIds.length > 0)
        await db.delete(receipts).where(inArray(receipts.manualPaymentId, installmentIds));
    if (paymentIds.length > 0)
        await db.delete(receipts).where(inArray(receipts.paymentId, paymentIds));
    await db.delete(coveredPeriods).where(inArray(coveredPeriods.subscriptionId, ids));
    await db.delete(manualPayments).where(inArray(manualPayments.subscriptionId, ids));
    await db.delete(payments).where(inArray(payments.subscriptionId, ids));
    await db
        .update(subscriptions)
        .set({ succeededById: null, succeededAt: null })
        .where(inArray(subscriptions.id, ids));
    // Successors first: a predecessor goes once nothing left succeeds it.
    let remaining = owned;
    while (remaining.length > 0) {
        const predecessors = new Set(remaining.map((row) => row.succeedsId).filter(Boolean));
        const leaves = remaining.filter((row) => !predecessors.has(row.id)).map((row) => row.id);
        if (leaves.length === 0) throw new Error('Succession cycle in MP4 fixtures');
        await db.delete(subscriptions).where(inArray(subscriptions.id, leaves));
        remaining = remaining.filter((row) => !leaves.includes(row.id));
    }
});
afterAll(closeServiceTestPool);

async function seed(
    input: {
        readonly periodStart?: Date;
        readonly status?: 'SUSPENDED' | 'CANCELLED';
        readonly installmentStatus?: 'DECLARED_UNPAID' | 'AWAITING';
        readonly paymentMethod?: 'MANUAL' | 'CARD';
    } = {}
) {
    const db = getServiceTestDb();
    const [payer] = await db
        .insert(users)
        .values({
            email: `mp4-payer-${crypto.randomUUID()}@example.test`,
            displayName: 'MP4 Payer',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    const [admin] = await db
        .insert(users)
        .values({
            email: `mp4-admin-${crypto.randomUUID()}@example.test`,
            displayName: 'MP4 Admin',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!payer || !admin) throw new Error('User fixture failed');
    seededPayerIds.push(payer.id);
    const [plan] = await db
        .insert(plans)
        .values({
            vertical: 'partner',
            slug: `mp4-${crypto.randomUUID()}`,
            name: 'MP4 plan'
        })
        .returning();
    if (!plan) throw new Error('Plan fixture failed');
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical: 'partner',
            rank: nextPlanVersionRank(),
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false
        })
        .returning();
    if (!version) throw new Error('Version fixture failed');
    const [option] = await db
        .insert(billingOptions)
        .values({
            planVersionId: version.id,
            cycle: 'monthly',
            amount: 3000000,
            currency: 'ARS'
        })
        .returning();
    if (!option) throw new Error('Option fixture failed');
    const [subscription] = await db
        .insert(subscriptions)
        .values({
            userId: payer.id,
            vertical: 'partner',
            class: 'PRINCIPAL',
            status: input.status ?? 'SUSPENDED',
            paymentMethod: input.paymentMethod ?? 'MANUAL',
            planVersionId: version.id,
            billingOptionId: option.id,
            nextChargeAt: input.periodStart ?? runningPeriod,
            graceStartedAt: input.periodStart ?? runningPeriod,
            graceEndsAt: new Date('2026-09-10T12:00:00.000Z')
        })
        .returning();
    if (!subscription) throw new Error('Subscription fixture failed');
    const [installment] = await db
        .insert(manualPayments)
        .values({
            subscriptionId: subscription.id,
            periodStart: input.periodStart ?? runningPeriod,
            status: input.installmentStatus ?? 'DECLARED_UNPAID'
        })
        .returning();
    if (!installment) throw new Error('Installment fixture failed');
    const actor = {
        id: admin.id,
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT]
    };
    return {
        payer,
        admin,
        plan,
        version,
        option,
        subscription,
        installment,
        actor,
        request: { actor, subscriptionId: subscription.id, manualPaymentId: installment.id }
    };
}

async function state(fixture: Awaited<ReturnType<typeof seed>>) {
    const db = getServiceTestDb();
    const [installment] = await db
        .select()
        .from(manualPayments)
        .where(eq(manualPayments.id, fixture.installment.id));
    const [subscription] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, fixture.subscription.id));
    const coverage = await db
        .select()
        .from(coveredPeriods)
        .where(eq(coveredPeriods.manualPaymentId, fixture.installment.id));
    const receipt = await db
        .select()
        .from(receipts)
        .where(eq(receipts.manualPaymentId, fixture.installment.id));
    return { installment, subscription, coverage, receipt };
}

async function rejected(request: Awaited<ReturnType<typeof seed>>['request'], reason: string) {
    await expect(registerLateManualPayment(request, { clock })).rejects.toMatchObject({
        reason
    });
}

async function seedLiveSuccessor(fixture: Awaited<ReturnType<typeof seed>>) {
    await getServiceTestDb()
        .insert(subscriptions)
        .values({
            userId: fixture.payer.id,
            vertical: 'partner',
            class: 'PRINCIPAL',
            status: 'ACTIVE',
            paymentMethod: 'MANUAL',
            planVersionId: fixture.version.id,
            billingOptionId: fixture.option.id,
            succeedsId: fixture.subscription.id,
            nextChargeAt: new Date('2026-10-03T12:00:00.000Z')
        });
}

describe('MP4 preview', () => {
    it('TEST:HOS-2173 previews with the injected clock, not the system time', async () => {
        // Arrange
        const fixture = await seed();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2027-03-15T12:00:00.000Z'));
        let preview: Awaited<ReturnType<typeof previewLateManualPaymentRegistration>>;
        try {
            // Act
            preview = await previewLateManualPaymentRegistration(fixture.request, { clock });
            // Assert
            expect(preview).toEqual({
                subscriptionId: fixture.subscription.id,
                manualPaymentId: fixture.installment.id,
                periodStart: runningPeriod,
                reimputedPeriodStart: null,
                nextChargeAt: new Date('2026-10-03T12:00:00.000Z'),
                effect: 'S7',
                periodCase: 'WITHIN_PERIOD',
                nextChargeOverdue: false,
                vertical: fixture.subscription.vertical,
                presence: expect.objectContaining({ kind: 'PARTNER' }),
                s7Effects: {
                    complements: { resumed: [], skipped: [] },
                    touristVip: { cancels: false, subscriptionIds: [] },
                    scheduledChange: null
                }
            });
        } finally {
            vi.useRealTimers();
        }

        // Act
        const result = await registerLateManualPayment(fixture.request, { clock });
        // Assert
        expect(result.reimputedFrom).toBeNull();
        expect(result.periodStart).toEqual(preview.periodStart);
        expect(result.nextChargeAt).toEqual(preview.nextChargeAt);
    });

    it('rejects an S19 C5 conflict just as registration does, without writing', async () => {
        const fixture = await seed();
        await seedLiveSuccessor(fixture);
        const db = getServiceTestDb();
        const [payment] = await db
            .insert(payments)
            .values({
                subscriptionId: fixture.subscription.id,
                amount: 3000000,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: 'test',
                providerFactId: crypto.randomUUID(),
                factAt: now
            })
            .returning();
        if (!payment) throw new Error('Payment fixture failed');
        await db.insert(coveredPeriods).values({
            subscriptionId: fixture.subscription.id,
            paymentId: payment.id,
            periodStart: runningPeriod,
            creditedAt: now
        });

        await expect(
            previewLateManualPaymentRegistration(fixture.request, { clock })
        ).rejects.toMatchObject({ reason: 'MANUAL_PAYMENT_COVERAGE_CONFLICT' });
        await rejected(fixture.request, 'MANUAL_PAYMENT_COVERAGE_CONFLICT');
        const rows = await state(fixture);
        expect(rows.installment?.status).toBe('DECLARED_UNPAID');
        expect(rows.coverage).toHaveLength(0);
        expect(rows.receipt).toHaveLength(0);
    });

    it('returns the original period and exact next charge for S19 without writing', async () => {
        const expiredPeriod = new Date('2026-07-03T12:00:00.000Z');
        const fixture = await seed({ periodStart: expiredPeriod });
        await seedLiveSuccessor(fixture);

        const preview = await previewLateManualPaymentRegistration(fixture.request, { clock });
        expect(preview).toEqual({
            subscriptionId: fixture.subscription.id,
            manualPaymentId: fixture.installment.id,
            periodStart: expiredPeriod,
            reimputedPeriodStart: null,
            nextChargeAt: new Date('2026-08-03T12:00:00.000Z'),
            effect: 'S19',
            periodCase: 'ORIGINAL_PERIOD',
            nextChargeOverdue: true,
            vertical: fixture.subscription.vertical,
            presence: null,
            s7Effects: null
        });
        const rows = await state(fixture);
        expect(rows.installment?.status).toBe('DECLARED_UNPAID');
        expect(rows.coverage).toHaveLength(0);
        expect(rows.receipt).toHaveLength(0);
    });

    it('returns the reimputed period and exact next charge for S7 without writing', async () => {
        const fixture = await seed({ periodStart: new Date('2026-07-03T12:00:00.000Z') });
        const preview = await previewLateManualPaymentRegistration(fixture.request, { clock });
        expect(preview).toEqual({
            subscriptionId: fixture.subscription.id,
            manualPaymentId: fixture.installment.id,
            periodStart: fixture.installment.periodStart,
            reimputedPeriodStart: now,
            nextChargeAt: new Date('2026-10-04T12:00:00.000Z'),
            effect: 'S7',
            periodCase: 'REIMPUTED',
            nextChargeOverdue: false,
            vertical: fixture.subscription.vertical,
            presence: expect.objectContaining({ kind: 'PARTNER' }),
            s7Effects: {
                complements: { resumed: [], skipped: [] },
                touristVip: { cancels: false, subscriptionIds: [] },
                scheduledChange: null
            }
        });
        const rows = await state(fixture);
        expect(rows.installment?.status).toBe('DECLARED_UNPAID');
        expect(rows.coverage).toHaveLength(0);
        expect(rows.receipt).toHaveLength(0);
    });
});

describe('HOS-1640 MP4 C5 fallback, preview and registration agree', () => {
    it('C5_FALLBACK: the reimputed period is covered, so it goes back to the original and the next charge is overdue', async () => {
        // Arrange
        const expiredPeriod = new Date('2026-07-03T12:00:00.000Z');
        const fixture = await seed({ periodStart: expiredPeriod });
        const db = getServiceTestDb();
        const [payment] = await db
            .insert(payments)
            .values({
                subscriptionId: fixture.subscription.id,
                amount: 3000000,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: 'test',
                providerFactId: crypto.randomUUID(),
                factAt: now
            })
            .returning();
        if (!payment) throw new Error('Payment fixture failed');
        await db.insert(coveredPeriods).values({
            subscriptionId: fixture.subscription.id,
            paymentId: payment.id,
            periodStart: now,
            creditedAt: now
        });

        // Act
        const preview = await previewLateManualPaymentRegistration(fixture.request, { clock });
        const result = await registerLateManualPayment(fixture.request, { clock });

        // Assert
        expect(preview).toMatchObject({
            effect: 'S7',
            periodCase: 'C5_FALLBACK',
            periodStart: expiredPeriod,
            reimputedPeriodStart: null,
            nextChargeAt: new Date('2026-08-03T12:00:00.000Z'),
            nextChargeOverdue: true
        });
        expect(result).toMatchObject({
            effect: 'S7',
            periodStart: expiredPeriod,
            reimputedFrom: null,
            nextChargeAt: preview.nextChargeAt
        });
    });
});

describe('TEST:B5:10 MP4 registration', () => {
    it('registers a running period, claims C5, issues a receipt and returns by S7', async () => {
        // Arrange
        const fixture = await seed();
        // Act
        const result = await registerLateManualPayment(
            { ...fixture.request, proofRef: 'bank-transfer-456' },
            { clock }
        );
        // Assert
        const rows = await state(fixture);
        expect(result).toMatchObject({
            effect: 'S7',
            periodStart: runningPeriod,
            reimputedFrom: null,
            nextChargeAt: new Date('2026-10-03T12:00:00.000Z'),
            receiptId: rows.receipt[0]?.id
        });
        expect(rows.installment).toMatchObject({
            status: 'REGISTERED',
            periodStart: runningPeriod,
            registeredBy: fixture.admin.id,
            proofRef: 'bank-transfer-456'
        });
        expect(rows.subscription).toMatchObject({
            status: 'ACTIVE',
            nextChargeAt: new Date('2026-10-03T12:00:00.000Z'),
            graceStartedAt: null,
            graceEndsAt: null
        });
        expect(rows.coverage).toHaveLength(1);
        expect(rows.coverage[0]).toMatchObject({
            manualPaymentId: fixture.installment.id,
            periodStart: runningPeriod,
            creditedAt: now
        });
        expect(rows.receipt).toHaveLength(1);
        // HOS-2687 AC-1: the late installment's receipt freezes its data at issue time.
        expect(rows.receipt[0]?.dataSnapshot).toEqual({
            schemaVersion: 1,
            amounts: {
                currency: 'ARS',
                subtotalMinor: 3000000,
                discounts: [],
                totalMinor: 3000000,
                totalSource: 'INSTALLMENT_PRICE'
            },
            plan: { planVersionId: fixture.version.id, slug: fixture.plan.slug, name: 'MP4 plan' },
            vertical: 'partner',
            cycle: 'monthly',
            period: {
                start: runningPeriod.toISOString(),
                end: '2026-10-03T12:00:00.000Z'
            }
        });
    });

    it('retains a live predecessor by S19 before moving the subscription', async () => {
        // Arrange
        const fixture = await seed();
        await getServiceTestDb()
            .insert(subscriptions)
            .values({
                userId: fixture.payer.id,
                vertical: 'partner',
                class: 'PRINCIPAL',
                status: 'ACTIVE',
                paymentMethod: 'MANUAL',
                planVersionId: fixture.version.id,
                billingOptionId: fixture.option.id,
                succeedsId: fixture.subscription.id,
                nextChargeAt: new Date('2026-10-03T12:00:00.000Z')
            });
        // Act
        const emitCoverageChanged = vi.fn(async () => {});
        const result = await registerLateManualPayment(fixture.request, {
            clock,
            coverageNotices: { emitCoverageChanged }
        });
        // Assert
        const rows = await state(fixture);
        const retentions = await getServiceTestDb()
            .select()
            .from(successionRetainedPayments)
            .where(eq(successionRetainedPayments.manualPaymentId, fixture.installment.id));
        expect(result.effect).toBe('S19');
        expect(result.receiptId).toBe(rows.receipt[0]?.id);
        expect(result.nextChargeAt).toEqual(new Date('2026-10-03T12:00:00.000Z'));
        expect(rows.installment?.status).toBe('REGISTERED');
        expect(rows.subscription?.status).toBe('SUSPENDED');
        expect(rows.subscription?.nextChargeAt).toEqual(result.nextChargeAt);
        expect(rows.coverage).toHaveLength(1);
        expect(rows.coverage[0]).toMatchObject({
            manualPaymentId: fixture.installment.id,
            periodStart: runningPeriod,
            creditedAt: now
        });
        expect(rows.receipt).toHaveLength(1);
        expect(retentions).toHaveLength(1);
        expect(retentions[0]).toMatchObject({
            manualPaymentId: fixture.installment.id,
            releasedAt: null
        });
        expect(emitCoverageChanged).not.toHaveBeenCalled();
    });

    it('keeps the original period while S19 defers reactivation', async () => {
        const expiredPeriod = new Date('2026-07-03T12:00:00.000Z');
        const fixture = await seed({ periodStart: expiredPeriod });
        await getServiceTestDb().insert(subscriptions).values({
            userId: fixture.payer.id,
            vertical: 'partner',
            class: 'PRINCIPAL',
            status: 'ACTIVE',
            paymentMethod: 'MANUAL',
            planVersionId: fixture.version.id,
            billingOptionId: fixture.option.id,
            succeedsId: fixture.subscription.id
        });

        const result = await registerLateManualPayment(fixture.request, { clock });
        const rows = await state(fixture);
        expect(result).toMatchObject({
            effect: 'S19',
            periodStart: expiredPeriod,
            reimputedFrom: null,
            nextChargeAt: new Date('2026-08-03T12:00:00.000Z'),
            receiptId: rows.receipt[0]?.id
        });
        expect(rows.installment?.periodStart).toEqual(expiredPeriod);
        expect(rows.coverage[0]?.periodStart).toEqual(expiredPeriod);
        expect(rows.coverage[0]?.creditedAt).toEqual(now);
        expect(rows.subscription).toMatchObject({
            status: 'SUSPENDED',
            nextChargeAt: result.nextChargeAt
        });
    });

    it('rejects an accredited provider payment for the same period without writing', async () => {
        // Arrange
        const fixture = await seed();
        const [payment] = await getServiceTestDb()
            .insert(payments)
            .values({
                subscriptionId: fixture.subscription.id,
                amount: 3000000,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: 'test',
                providerFactId: crypto.randomUUID(),
                factAt: now
            })
            .returning();
        if (!payment) throw new Error('Payment fixture failed');
        await getServiceTestDb().insert(coveredPeriods).values({
            subscriptionId: fixture.subscription.id,
            paymentId: payment.id,
            periodStart: runningPeriod,
            creditedAt: now
        });
        // Act
        await rejected(fixture.request, 'MANUAL_PAYMENT_COVERAGE_CONFLICT');
        // Assert
        const rows = await state(fixture);
        expect(rows.installment?.status).toBe('DECLARED_UNPAID');
        expect(rows.subscription?.status).toBe('SUSPENDED');
        expect(rows.coverage).toHaveLength(0);
        expect(rows.receipt).toHaveLength(0);
    });

    it('rejects another live principal under condition 3 without writing', async () => {
        // Arrange
        const fixture = await seed();
        const [retired] = await getServiceTestDb()
            .insert(subscriptions)
            .values({
                userId: fixture.payer.id,
                vertical: 'partner',
                class: 'PRINCIPAL',
                status: 'CANCELLED',
                paymentMethod: 'MANUAL',
                planVersionId: fixture.version.id,
                billingOptionId: fixture.option.id
            })
            .returning();
        if (!retired) throw new Error('Retired principal fixture failed');
        await getServiceTestDb()
            .insert(subscriptions)
            .values({
                userId: fixture.payer.id,
                vertical: 'partner',
                class: 'PRINCIPAL',
                status: 'ACTIVE',
                paymentMethod: 'MANUAL',
                planVersionId: fixture.version.id,
                billingOptionId: fixture.option.id,
                succeedsId: retired.id,
                nextChargeAt: new Date('2026-10-03T12:00:00.000Z')
            });
        // Act
        await rejected(fixture.request, 'MANUAL_PAYMENT_CONDITION_FAILED');
        // Assert
        const rows = await state(fixture);
        expect(rows.installment?.status).toBe('DECLARED_UNPAID');
        expect(rows.subscription?.status).toBe('SUSPENDED');
        expect(rows.coverage).toHaveLength(0);
        expect(rows.receipt).toHaveLength(0);
    });

    it('rejects a wrong installment state, subscription state, actor and foreign installment', async () => {
        // Arrange
        const awaiting = await seed({ installmentStatus: 'AWAITING' });
        const cancelled = await seed({ status: 'CANCELLED' });
        const forbidden = await seed();
        const foreign = await seed();
        const owner = await seed();
        // Act and assert
        await rejected(awaiting.request, 'MANUAL_PAYMENT_NOT_DECLARED_UNPAID');
        await rejected(cancelled.request, 'MANUAL_PAYMENT_NOT_SUSPENDED');
        await rejected(
            { ...forbidden.request, actor: { ...forbidden.actor, permissions: [] } },
            'ADMINISTRATIVE_ACTION_FORBIDDEN'
        );
        await rejected(
            { ...owner.request, manualPaymentId: foreign.installment.id },
            'MANUAL_PAYMENT_NOT_FOUND'
        );
    });

    it('calls S38 once after activation when a scheduled change is due', async () => {
        // Arrange
        const due = await seed();
        const future = await seed();
        await getServiceTestDb()
            .insert(subscriptionScheduledChanges)
            .values({
                subscriptionId: due.subscription.id,
                effectiveAt: new Date('2026-09-01T12:00:00.000Z'),
                targetPlanVersionId: due.version.id,
                targetBillingOptionId: due.option.id
            });
        const calls: Array<{ subscriptionId: string; status: string | undefined }> = [];
        const scheduledChangeApplier = {
            applyScheduledChange: vi.fn(
                async (input: { subscriptionId: string; tx: DrizzleClient }) => {
                    const [row] = await input.tx
                        .select({ status: subscriptions.status })
                        .from(subscriptions)
                        .where(eq(subscriptions.id, input.subscriptionId));
                    calls.push({ subscriptionId: input.subscriptionId, status: row?.status });
                }
            )
        };
        // Act
        await registerLateManualPayment(due.request, { clock, scheduledChangeApplier });
        await registerLateManualPayment(future.request, { clock, scheduledChangeApplier });
        // Assert
        expect(calls).toEqual([{ subscriptionId: due.subscription.id, status: 'ACTIVE' }]);
        expect(scheduledChangeApplier.applyScheduledChange).toHaveBeenCalledTimes(1);
    });
});
