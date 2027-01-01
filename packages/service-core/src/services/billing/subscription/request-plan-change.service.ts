import type { VerticalsForBilling } from '@repo/billing-verticals-contract';
import { eq, getDb, subscriptions } from '@repo/db';
import {
    BillingCycleSchema,
    type DowngradeSurplusEntry,
    ServiceErrorCode,
    VerticalEnumSchema
} from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types/index.js';
import { extractPostgresErrorCause } from '../../../utils/index.js';
import { type KeepSelectionRefusal, resolveDowngradeSelection } from './downgrade-selection.js';
import type {
    DowngradeSurplusPorts,
    DowngradeSurplusPreview
} from './downgrade-surplus-preview.js';
import { readCycleDeadlines } from './plan-change-cycle-deadlines.js';
import {
    mutatePlanChangeAmount,
    queueDowngrade,
    readPlanChangeOrigin,
    readPlanChangeOriginCycle,
    readPlanChangeTarget,
    readScheduledPlanChange,
    readSuccessorCredit,
    removeQueuedDowngrade,
    replaceQueuedDowngrade
} from './request-plan-change-support.js';
import { isCommonToUnitsChange, resolvePlanChangeTiming } from './resolve-plan-change-timing.js';
import { restorePlanChangeAmount } from './restore-plan-change-amount.js';
import { saveQueuedKeepSelection } from './save-queued-keep-selection.js';
import { resolveScheduledChangeHold } from './scheduled-change-hold.js';
import {
    type StartSuccessionInput,
    type StartSuccessionPorts,
    startSuccession
} from './start-succession.service.js';
import { scheduleSuccessorFirstChargeWithCredit } from './successor-credit.js';
import { resolveSuccessorWindow } from './successor-window.js';
import { readHasCreditedCharge } from './successor-window-credit.js';

const inputSchema = z.strictObject({
    actor: z.strictObject({ id: z.uuid() }),
    subscriptionId: z.uuid(),
    billingOptionId: z.uuid(),
    payerEmail: z.email().optional(),
    returnUrl: z.url(),
    keepSelection: z.record(z.string(), z.array(z.string())).optional(),
    /** HOS-55: only save the choice on the downgrade queued for this date. */
    expectQueuedChange: z.strictObject({ effectiveAt: z.iso.datetime() }).optional()
});

/** AC:B8b:7 request input. */
export type RequestPlanChangeInput = z.input<typeof inputSchema>;

/** AC:B8b:7 result for the selected provider or local queue path. */
export type RequestPlanChangeResult =
    | {
          readonly path: 'SUCCESSION';
          readonly subscriptionId: string;
          readonly checkoutUrl: string;
          readonly firstChargeAt: Date;
          readonly creditDays: number;
          /** HOS-55: from a common plan to one for complexes or hotels; absent otherwise. */
          readonly fromCommonPlan?: true;
      }
    | {
          readonly path: 'DOWNGRADE';
          readonly effectiveAt: Date;
          readonly amountMinor: number;
          readonly replaced?: true;
          readonly surplus: DowngradeSurplusPreview;
          /** Every limit with something left over; only when units are left over (HOS-55). */
          readonly surpluses?: DowngradeSurplusEntry[];
      }
    | { readonly path: 'REGRET'; readonly amountMinor: number }
    /** AC:B8b:18, PLAZO:15: the predecessor's cycle leaves too little checkout time. */
    | {
          readonly path: 'REJECTED';
          readonly reason: 'CHANGE_WINDOW_TOO_SHORT';
          readonly availableFrom: Date;
      }
    | {
          readonly path: 'REJECTED';
          readonly reason:
              | 'NO_CHANGE'
              | 'GRACE_PERIOD'
              | 'SCHEDULED_CHANGE_EXISTS'
              | 'NOT_ACTIVE'
              | 'MIGRATION_CHANGE_QUEUED'
              /** The queued change reached its date and only waits to be applied. */
              | 'SCHEDULED_CHANGE_DUE'
              /** HOS-55: the queued change a choice was made for is no longer queued. */
              | 'SCHEDULED_CHANGE_GONE'
              | 'CYCLE_END_PENDING';
      }
    /** AC-16.9 (HOS-55): which limit the selection breaks, and how. */
    | {
          readonly path: 'REJECTED';
          readonly reason: 'KEEP_SELECTION_INVALID';
          readonly details: KeepSelectionRefusal;
      };

/** Ports for AC:B8b:7 and the contract's DEC-ARCH-008 direction verdict. */
export type RequestPlanChangePorts = StartSuccessionPorts &
    DowngradeSurplusPorts & {
        readonly changeDirection: VerticalsForBilling['changeDirection'];
    };

/**
 * Requests AC:B8b:7 under DEP:5, DEC-ARCH-008, DEC-SUB-006, DEC-SUB-007,
 * DEC-SUB-008 and B/12 §2.3. The surplus notice belongs to the queue,
 * HOS-1577, AC:B8b:15-16.
 */
export async function requestPlanChange(
    input: RequestPlanChangeInput,
    ports: RequestPlanChangePorts
): Promise<RequestPlanChangeResult> {
    const value = inputSchema.parse(input);
    const origin = await readPlanChangeOrigin({
        subscriptionId: value.subscriptionId,
        userId: value.actor.id
    });
    const target = await readPlanChangeTarget({ billingOptionId: value.billingOptionId });
    // Before every other path: saving a choice never creates, moves or undoes a change.
    if (value.expectQueuedChange)
        return saveQueuedKeepSelection(
            {
                userId: value.actor.id,
                subscriptionId: value.subscriptionId,
                billingOptionId: target.id,
                amountMinor: target.amount,
                vertical: VerticalEnumSchema.parse(target.vertical),
                effectiveAt: new Date(value.expectQueuedChange.effectiveAt),
                keepSelection: value.keepSelection ?? {}
            },
            ports
        );
    if (origin.subscription.status === 'GRACE_PERIOD')
        return { path: 'REJECTED', reason: 'GRACE_PERIOD' };
    const queued = await readScheduledPlanChange({ subscriptionId: value.subscriptionId });
    if (origin.subscription.billingOptionId === target.id && queued) {
        if (origin.subscription.status !== 'ACTIVE')
            return { path: 'REJECTED', reason: 'NOT_ACTIVE' };
        const hold = resolveScheduledChangeHold({ change: queued, now: ports.clock.now() });
        if (hold) return { path: 'REJECTED', reason: hold };
        if (!origin.providerId)
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Subscription has no provider authorization',
                undefined,
                'PLAN_CHANGE_NO_AUTHORIZATION'
            );
        await mutatePlanChangeAmount({
            authorizationId: origin.providerId,
            amount: { amountMinor: target.amount, currency: target.currency },
            clock: ports.clock,
            provider: ports.provider
        });
        try {
            await removeQueuedDowngrade({
                subscriptionId: value.subscriptionId,
                expectedQueueId: queued.id,
                sourcePlanVersionId: origin.subscription.planVersionId ?? '',
                sourceBillingOptionId: origin.subscription.billingOptionId ?? '',
                clock: ports.clock
            });
        } catch (error) {
            await restorePlanChangeAmount(
                { subscriptionId: value.subscriptionId, authorizationId: origin.providerId },
                ports
            );
            throw error;
        }
        return { path: 'REGRET', amountMinor: target.amount };
    }
    if (origin.subscription.billingOptionId === target.id)
        return { path: 'REJECTED', reason: 'NO_CHANGE' };
    if (!origin.subscription.planVersionId || !origin.subscription.billingOptionId)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Subscription lacks billing anchor',
            undefined,
            'PLAN_CHANGE_NO_ANCHOR'
        );
    const direction =
        origin.subscription.planVersionId === target.planVersionId
            ? 'CYCLE'
            : (
                  await ports.changeDirection({
                      fromPlanVersionId: origin.subscription.planVersionId,
                      toPlanVersionId: target.planVersionId
                  })
              ).direction;

    /** DEC-SUB-006 and EX-4 forbid mutating a live cycle; EX-20 makes a cross-cycle DOWN a succession. */
    const crossesCycle =
        direction === 'DOWN' &&
        (await readPlanChangeOriginCycle({
            billingOptionId: origin.subscription.billingOptionId
        })) !== BillingCycleSchema.parse(target.cycle);

    const families = { fromFamily: origin.family, toFamily: target.family };

    if (resolvePlanChangeTiming({ direction, crossesCycle, ...families }) === 'PERIOD_END') {
        if (origin.subscription.status !== 'ACTIVE')
            return { path: 'REJECTED', reason: 'NOT_ACTIVE' };
        const existingQueue = queued;
        const hold =
            existingQueue &&
            resolveScheduledChangeHold({ change: existingQueue, now: ports.clock.now() });
        if (hold) return { path: 'REJECTED', reason: hold };
        const targetVertical = VerticalEnumSchema.parse(target.vertical);
        const selection = await resolveDowngradeSelection(
            {
                userId: value.actor.id,
                vertical: targetVertical,
                targetPlanVersionId: target.planVersionId,
                effectiveAt: origin.subscription.nextChargeAt ?? ports.clock.now(),
                selection: value.keepSelection ?? {},
                isConfirmed: value.keepSelection !== undefined
            },
            ports
        );
        if (selection.kind === 'INVALID')
            return {
                path: 'REJECTED',
                reason: 'KEEP_SELECTION_INVALID',
                details: selection.details
            };
        const { keepSelection, surplus, surpluses } = selection;
        const effectiveAt = origin.subscription.nextChargeAt;
        if (!effectiveAt) return { path: 'REJECTED', reason: 'CYCLE_END_PENDING' };
        if (!origin.providerId)
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Subscription has no provider authorization',
                undefined,
                'PLAN_CHANGE_NO_AUTHORIZATION'
            );
        const amount = { amountMinor: target.amount, currency: target.currency };
        // Only another selection: queueing this option already set this amount. The price of an
        // option with a queued change is frozen, and no promo is redeemed while one waits.
        const isAmountSet = existingQueue?.targetBillingOptionId === target.id;
        if (!isAmountSet)
            await mutatePlanChangeAmount({
                authorizationId: origin.providerId,
                amount,
                clock: ports.clock,
                provider: ports.provider
            });
        try {
            if (existingQueue) {
                await replaceQueuedDowngrade({
                    subscriptionId: value.subscriptionId,
                    expectedQueueId: existingQueue.id,
                    sourcePlanVersionId: origin.subscription.planVersionId,
                    sourceBillingOptionId: origin.subscription.billingOptionId,
                    targetPlanVersionId: target.planVersionId,
                    targetBillingOptionId: target.id,
                    effectiveAt,
                    keepSelection,
                    now: ports.clock.now(),
                    clock: ports.clock
                });
                return {
                    path: 'DOWNGRADE',
                    effectiveAt,
                    amountMinor: target.amount,
                    replaced: true,
                    surplus,
                    surpluses
                };
            }
            await queueDowngrade({
                subscriptionId: value.subscriptionId,
                targetPlanVersionId: target.planVersionId,
                targetBillingOptionId: target.id,
                effectiveAt,
                keepSelection,
                now: ports.clock.now()
            });
        } catch (error) {
            if (!isAmountSet)
                await restorePlanChangeAmount(
                    { subscriptionId: value.subscriptionId, authorizationId: origin.providerId },
                    ports
                );
            const cause = extractPostgresErrorCause(error);
            if (
                cause?.code === '23505' &&
                cause.constraint === 'uq_subscription_scheduled_change_subscription'
            )
                throw new ServiceError(
                    ServiceErrorCode.ALREADY_EXISTS,
                    'Plan change state changed',
                    undefined,
                    'PLAN_CHANGE_STATE_CHANGED'
                );
            throw error;
        }
        return {
            path: 'DOWNGRADE',
            effectiveAt,
            amountMinor: target.amount,
            surplus,
            surpluses
        };
    }

    const targetCycle = BillingCycleSchema.parse(target.cycle);
    const window = await getDb().transaction(async (tx) => {
        const deadlines = await readCycleDeadlines({
            tx,
            subscriptionId: value.subscriptionId,
            clock: ports.clock
        });
        const credit = await readHasCreditedCharge({ tx, subscriptionId: value.subscriptionId });
        return resolveSuccessorWindow({
            now: ports.clock.now(),
            cardHours: deadlines.values['10'].cardHours,
            minimumRemainingHours: deadlines.values['15'].hoursRemaining,
            predecessor: {
                status: origin.subscription.status,
                paymentMethod: origin.subscription.paymentMethod,
                nextChargeAt: origin.subscription.nextChargeAt,
                hasCreditedCharge: credit.hasCreditedCharge
            }
        });
    });
    if (window.kind === 'NOT_OFFERED')
        return {
            path: 'REJECTED',
            reason: 'CHANGE_WINDOW_TOO_SHORT',
            availableFrom: window.availableFrom
        };
    // Same check as a same-cycle downgrade, before any provider call. No field, no choice said.
    let keepSelection: StartSuccessionInput['keepSelection'];
    if (direction === 'DOWN' && value.keepSelection) {
        const selection = await resolveDowngradeSelection(
            {
                userId: value.actor.id,
                vertical: VerticalEnumSchema.parse(target.vertical),
                targetPlanVersionId: target.planVersionId,
                effectiveAt: ports.clock.now(),
                selection: value.keepSelection
            },
            ports
        );
        if (selection.kind === 'INVALID')
            return {
                path: 'REJECTED',
                reason: 'KEEP_SELECTION_INVALID',
                details: selection.details
            };
        keepSelection = selection.keepSelection ?? null;
    }
    let creditDays = 0;
    const successor = await startSuccession(
        {
            userId: value.actor.id,
            predecessorSubscriptionId: value.subscriptionId,
            billingOptionId: target.id,
            payerEmail: value.payerEmail,
            returnUrl: value.returnUrl,
            keepSelection
        },
        {
            ...ports,
            firstChargeSchedule: async ({ authorizationWindowEndsAt, bornAt, predecessorId }) => {
                const credit = await readSuccessorCredit({
                    subscriptionId: predecessorId,
                    now: bornAt,
                    targetAmountMinor: target.amount,
                    targetCycle
                });
                creditDays = credit.creditDays;
                return scheduleSuccessorFirstChargeWithCredit({
                    authorizationWindowEndsAt,
                    bornAt,
                    creditDays
                });
            }
        }
    );
    const [row] = await getDb()
        .select({ firstChargeAt: subscriptions.firstChargeAt })
        .from(subscriptions)
        .where(eq(subscriptions.id, successor.subscriptionId))
        .limit(1);
    if (!row?.firstChargeAt)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Successor has no first charge',
            undefined,
            'PLAN_CHANGE_NO_FIRST_CHARGE'
        );
    return {
        path: 'SUCCESSION',
        subscriptionId: successor.subscriptionId,
        checkoutUrl: successor.checkoutUrl,
        firstChargeAt: row.firstChargeAt,
        creditDays,
        ...(isCommonToUnitsChange(families) ? { fromCommonPlan: true as const } : {})
    };
}
