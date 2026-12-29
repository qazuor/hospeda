import { eq, subscriptions } from '@repo/db';
import { PUBLICATION_LIMIT_KEYS, UNIT_LIMIT_KEY_BY_FAMILY } from '@repo/verticals';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { CoverageNotices } from '../../../src/services/billing/payment/payment-ports.js';
import { applyDueScheduledChanges } from '../../../src/services/billing/subscription/apply-due-scheduled-changes.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { retirePlanChanges, seedPlanChange } from './support/plan-change-fixtures.js';
import { seedScheduledChange } from './support/scheduled-change-fixtures.js';
import { successionClock } from './support/succession-fixtures.js';

afterEach(retirePlanChanges);
afterAll(closeServiceTestPool);

function noticeSpy(calls: unknown[], userId: string): CoverageNotices {
    return {
        async emitCoverageChanged(event) {
            if (event.userId === userId) calls.push({ kind: 'notice', event });
        }
    };
}

describe('TEST:B8b:15 S38 surplus selection post-commit', () => {
    it('runs the selected surplus step before CHANGED notice and persists S38', async () => {
        const seeded = await seedPlanChange({});
        const keepListingIds = ['keep-a', 'keep-b'];
        await seedScheduledChange({
            subscriptionId: seeded.predecessor.id,
            effectiveAt: new Date('1900-01-01T00:00:00Z'),
            targetPlanVersionId: seeded.targetPlanVersionId,
            targetBillingOptionId: seeded.targetBillingOptionId,
            keepSelection: { [PUBLICATION_LIMIT_KEYS.accommodation]: keepListingIds }
        });
        const calls: unknown[] = [];
        const surplusStep = {
            async reconcile(input: {
                userId: string;
                vertical: string;
                keepListingIds: readonly string[];
                keepUnitIds: readonly string[];
            }) {
                if (input.userId === seeded.user.id) calls.push({ kind: 'step', ...input });
            }
        };
        const summary = await applyDueScheduledChanges(
            { limit: 10 },
            {
                clock: { now: () => successionClock.now() },
                coverageNotices: noticeSpy(calls, seeded.user.id),
                surplusStep
            }
        );
        const [row] = await getServiceTestDb()
            .select({ planVersionId: subscriptions.planVersionId })
            .from(subscriptions)
            .where(eq(subscriptions.id, seeded.predecessor.id));
        expect(row?.planVersionId).toBe(seeded.targetPlanVersionId);
        expect(summary.results).toContainEqual({
            subscriptionId: seeded.predecessor.id,
            outcome: 'APPLIED'
        });
        expect(calls).toEqual([
            {
                kind: 'step',
                userId: seeded.user.id,
                vertical: 'accommodation',
                keepListingIds,
                keepUnitIds: []
            },
            {
                kind: 'notice',
                event: {
                    userId: seeded.user.id,
                    vertical: 'accommodation',
                    sourceType: 'SUBSCRIPTION',
                    change: 'CHANGED'
                }
            }
        ]);
    });

    it.each([
        {
            title: 'only units, of both families',
            keepSelection: {
                [UNIT_LIMIT_KEY_BY_FAMILY.COMPLEX]: ['cabin-a'],
                [UNIT_LIMIT_KEY_BY_FAMILY.HOTEL]: ['room-a', 'room-b']
            },
            expected: { keepListingIds: [], keepUnitIds: ['cabin-a', 'room-a', 'room-b'] }
        },
        {
            title: 'listings and units',
            keepSelection: {
                [PUBLICATION_LIMIT_KEYS.accommodation]: ['keep-a'],
                [UNIT_LIMIT_KEY_BY_FAMILY.HOTEL]: ['room-a']
            },
            expected: { keepListingIds: ['keep-a'], keepUnitIds: ['room-a'] }
        }
    ])('hands the step a stored choice of $title (HOS-4109)', async ({
        keepSelection,
        expected
    }) => {
        const seeded = await seedPlanChange({});
        await seedScheduledChange({
            subscriptionId: seeded.predecessor.id,
            effectiveAt: new Date('1900-01-01T00:00:00Z'),
            targetPlanVersionId: seeded.targetPlanVersionId,
            targetBillingOptionId: seeded.targetBillingOptionId,
            keepSelection
        });
        const reconcile = vi.fn(async () => undefined);
        await applyDueScheduledChanges(
            { limit: 10 },
            {
                clock: { now: () => successionClock.now() },
                coverageNotices: noticeSpy([], seeded.user.id),
                surplusStep: { reconcile }
            }
        );
        expect(reconcile.mock.calls).toEqual([
            [{ userId: seeded.user.id, vertical: 'accommodation', ...expected }]
        ]);
    });

    it('does not call the step without a selection and still emits CHANGED', async () => {
        const seeded = await seedPlanChange({});
        await seedScheduledChange({
            subscriptionId: seeded.predecessor.id,
            effectiveAt: new Date('1900-01-01T00:00:00Z'),
            targetPlanVersionId: seeded.targetPlanVersionId,
            targetBillingOptionId: seeded.targetBillingOptionId
        });
        const calls: unknown[] = [];
        const surplusStep = { reconcile: vi.fn(async () => undefined) };
        const summary = await applyDueScheduledChanges(
            { limit: 10 },
            {
                clock: { now: () => successionClock.now() },
                coverageNotices: noticeSpy(calls, seeded.user.id),
                surplusStep
            }
        );
        expect(summary.results).toContainEqual({
            subscriptionId: seeded.predecessor.id,
            outcome: 'APPLIED'
        });
        expect(surplusStep.reconcile).not.toHaveBeenCalled();
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ kind: 'notice', event: { change: 'CHANGED' } });
    });

    it('warns when the selected step is not registered and still emits CHANGED', async () => {
        const seeded = await seedPlanChange({});
        await seedScheduledChange({
            subscriptionId: seeded.predecessor.id,
            effectiveAt: new Date('1900-01-01T00:00:00Z'),
            targetPlanVersionId: seeded.targetPlanVersionId,
            targetBillingOptionId: seeded.targetBillingOptionId,
            keepSelection: { [PUBLICATION_LIMIT_KEYS.accommodation]: ['keep-a'] }
        });
        const calls: unknown[] = [];
        const summary = await applyDueScheduledChanges(
            { limit: 10 },
            {
                clock: { now: () => successionClock.now() },
                coverageNotices: noticeSpy(calls, seeded.user.id)
            }
        );
        expect(summary.results).toContainEqual({
            subscriptionId: seeded.predecessor.id,
            outcome: 'APPLIED'
        });
        expect(summary.warnings).toContain('SURPLUS_STEP_NOT_REGISTERED');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ kind: 'notice', event: { change: 'CHANGED' } });
    });

    it('converts a step failure to a warning and still emits CHANGED', async () => {
        const seeded = await seedPlanChange({});
        await seedScheduledChange({
            subscriptionId: seeded.predecessor.id,
            effectiveAt: new Date('1900-01-01T00:00:00Z'),
            targetPlanVersionId: seeded.targetPlanVersionId,
            targetBillingOptionId: seeded.targetBillingOptionId,
            keepSelection: { [PUBLICATION_LIMIT_KEYS.accommodation]: ['keep-a'] }
        });
        const calls: unknown[] = [];
        const summary = await applyDueScheduledChanges(
            { limit: 10 },
            {
                clock: { now: () => successionClock.now() },
                coverageNotices: noticeSpy(calls, seeded.user.id),
                surplusStep: {
                    reconcile: vi.fn(async () => {
                        throw new Error('step failed');
                    })
                }
            }
        );
        expect(summary.results).toContainEqual({
            subscriptionId: seeded.predecessor.id,
            outcome: 'APPLIED'
        });
        expect(summary.warnings).toContain('SURPLUS_STEP_FAILED');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ kind: 'notice', event: { change: 'CHANGED' } });
    });
});
