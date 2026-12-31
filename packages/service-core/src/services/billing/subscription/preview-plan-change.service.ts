import type { Clock, VerticalsForBilling } from '@repo/billing-verticals-contract';
import { getDb } from '@repo/db';
import {
    BillingCycleSchema,
    type PlanChangeListingChoice,
    type PlanChangeUnitChoice,
    VerticalEnumSchema
} from '@repo/schemas';
import { z } from 'zod';
import {
    type DowngradeSurplusPorts,
    previewDowngradeSurplus
} from './downgrade-surplus-preview.js';
import {
    readDowngradeListingChoice,
    readDowngradeUnitChoices,
    readPendingSuccessorKeepSelection
} from './downgrade-unit-choices.js';
import { peekCycleDeadlines } from './plan-change-cycle-deadlines.js';
import {
    readPlanChangeOrigin,
    readPlanChangeOriginCycle,
    readPlanChangeTarget,
    readScheduledPlanChange,
    readSuccessorCredit
} from './request-plan-change-support.js';
import { isCommonToUnitsChange, resolvePlanChangeTiming } from './resolve-plan-change-timing.js';
import { resolveScheduledChangeHold } from './scheduled-change-hold.js';
import { scheduleSuccessorFirstChargeWithCredit } from './successor-credit.js';
import { resolveSuccessorWindow } from './successor-window.js';
import { readHasCreditedCharge } from './successor-window-credit.js';

const inputSchema = z.strictObject({
    userId: z.uuid(),
    subscriptionId: z.uuid(),
    billingOptionId: z.uuid()
});

/** What a plan change would do, told to the owner before they confirm it. */
export type PlanChangePreview =
    | {
          /** The change goes through a Mercado Pago authorization. */
          readonly outcome: 'SUCCESSION';
          readonly amountMinor: number;
          readonly firstChargeAt: Date;
          /** HOS-55: from a common plan to one for complexes or hotels; absent otherwise. */
          readonly fromCommonPlan?: true;
          /** Common listings to choose between; only when that change leaves some over (HOS-55). */
          readonly listings?: PlanChangeListingChoice;
          /** Units to choose between; only when a downgrade leaves some over (HOS-55). */
          readonly units?: PlanChangeUnitChoice[];
      }
    | {
          /** The change waits for the next charge date; nothing is paid now. */
          readonly outcome: 'DOWNGRADE';
          readonly amountMinor: number;
          readonly effectiveAt: Date;
          /** Published listings that stop being published because the plan holds fewer. */
          readonly listingsToUnpublish: number;
          /** Units to choose between; only when some are left over (HOS-55). */
          readonly units?: PlanChangeUnitChoice[];
      }
    /** The act would be refused, or its result cannot be told from here; the act says why. */
    | {
          readonly outcome: 'UNAVAILABLE';
          /** As in `SUCCESSION`, when it was refused only for being near the next charge. */
          readonly fromCommonPlan?: true;
          /** Sent with `fromCommonPlan`: from when the change is offered, as the act answers it. */
          readonly availableFrom?: Date;
      };

/** Read-only ports of the preview: no provider among them. */
export interface PreviewPlanChangePorts extends DowngradeSurplusPorts {
    readonly clock: Clock;
    readonly changeDirection: VerticalsForBilling['changeDirection'];
}

const UNAVAILABLE = { outcome: 'UNAVAILABLE' } as const;

/**
 * Tells which path `requestPlanChange` takes for a target option, with its amount and date,
 * WITHOUT writing anything or calling the provider. It repeats the decisions of that act over
 * the same readers and the same pure rules, so a change to its routing must be mirrored here.
 *
 * The first charge of a succession is computed as if the change were confirmed now. The billing
 * deadlines are the ones the act would use (the version frozen for the cycle, else the current
 * one), only read: a preview never stamps the cycle's version.
 *
 * @param input.userId - The owner; another person's subscription answers NOT_FOUND.
 * @param input.subscriptionId - The subscription being changed.
 * @param input.billingOptionId - The chosen destination.
 * @param ports - Clock, direction verdict and the limit held after the change.
 * @returns The path with its amount and date, or `UNAVAILABLE`.
 * @throws ServiceError `NOT_FOUND` when the subscription or the option does not exist.
 */
export async function previewPlanChange(
    input: z.input<typeof inputSchema>,
    ports: PreviewPlanChangePorts
): Promise<PlanChangePreview> {
    const value = inputSchema.parse(input);
    const origin = await readPlanChangeOrigin({
        subscriptionId: value.subscriptionId,
        userId: value.userId
    });
    const target = await readPlanChangeTarget({ billingOptionId: value.billingOptionId });
    const { subscription } = origin;
    if (
        subscription.status !== 'ACTIVE' ||
        subscription.paymentMethod !== 'CARD' ||
        subscription.vertical !== target.vertical ||
        !origin.providerId ||
        !subscription.planVersionId ||
        !subscription.billingOptionId ||
        subscription.billingOptionId === target.id
    )
        return UNAVAILABLE;

    const direction =
        subscription.planVersionId === target.planVersionId
            ? 'CYCLE'
            : (
                  await ports.changeDirection({
                      fromPlanVersionId: subscription.planVersionId,
                      toPlanVersionId: target.planVersionId
                  })
              ).direction;
    const targetCycle = BillingCycleSchema.parse(target.cycle);
    const crossesCycle =
        direction === 'DOWN' &&
        (await readPlanChangeOriginCycle({ billingOptionId: subscription.billingOptionId })) !==
            targetCycle;
    const families = { fromFamily: origin.family, toFamily: target.family };
    const isQueuedDowngrade =
        resolvePlanChangeTiming({ direction, crossesCycle, ...families }) === 'PERIOD_END';
    const isFromCommonPlan = isCommonToUnitsChange(families);
    const fromCommonPlan = isFromCommonPlan ? { fromCommonPlan: true as const } : {};

    const queued =
        direction === 'DOWN'
            ? await readScheduledPlanChange({ subscriptionId: value.subscriptionId })
            : null;
    /** The units left over on `effectiveAt`, as `requestPlanChange` would judge a choice. */
    const readUnits = async (effectiveAt: Date, successorChoice?: Record<string, string[]>) => {
        if (direction !== 'DOWN') return {};
        const units = await readDowngradeUnitChoices(
            {
                userId: value.userId,
                vertical: VerticalEnumSchema.parse(target.vertical),
                targetPlanVersionId: target.planVersionId,
                effectiveAt,
                stored: successorChoice ?? queued?.keepSelection ?? null
            },
            ports
        );
        return units.length > 0 ? { units } : {};
    };

    if (isQueuedDowngrade) {
        const isHeld =
            queued !== null &&
            resolveScheduledChangeHold({ change: queued, now: ports.clock.now() }) !== null;
        if (isHeld || !subscription.nextChargeAt) return UNAVAILABLE;
        const surplus = await previewDowngradeSurplus(
            {
                userId: value.userId,
                vertical: VerticalEnumSchema.parse(target.vertical),
                targetPlanVersionId: target.planVersionId,
                effectiveAt: subscription.nextChargeAt
            },
            ports
        );
        return {
            outcome: 'DOWNGRADE',
            amountMinor: target.amount,
            effectiveAt: subscription.nextChargeAt,
            listingsToUnpublish: surplus.applicable ? surplus.surplusCount : 0,
            ...(await readUnits(subscription.nextChargeAt))
        };
    }

    const now = ports.clock.now();
    const deadlines = await peekCycleDeadlines({ subscriptionId: value.subscriptionId });
    const { hasCreditedCharge } = await readHasCreditedCharge({
        tx: getDb(),
        subscriptionId: value.subscriptionId
    });
    const window = resolveSuccessorWindow({
        now,
        cardHours: deadlines.values['10'].cardHours,
        minimumRemainingHours: deadlines.values['15'].hoursRemaining,
        predecessor: {
            status: subscription.status,
            paymentMethod: subscription.paymentMethod,
            nextChargeAt: subscription.nextChargeAt,
            hasCreditedCharge
        }
    });
    if (window.kind === 'NOT_OFFERED')
        return isFromCommonPlan
            ? { ...UNAVAILABLE, fromCommonPlan: true, availableFrom: window.availableFrom }
            : UNAVAILABLE;
    const { creditDays } = await readSuccessorCredit({
        subscriptionId: value.subscriptionId,
        now,
        targetAmountMinor: target.amount,
        targetCycle
    });
    // A choice already sent with a checkout that is still pending is the one to show.
    const pendingChoice =
        direction === 'DOWN'
            ? await readPendingSuccessorKeepSelection({ subscriptionId: value.subscriptionId })
            : null;
    const listings =
        direction === 'DOWN' && isFromCommonPlan
            ? await readDowngradeListingChoice(
                  {
                      userId: value.userId,
                      vertical: VerticalEnumSchema.parse(target.vertical),
                      targetPlanVersionId: target.planVersionId,
                      effectiveAt: now,
                      stored: pendingChoice
                  },
                  ports
              )
            : null;
    return {
        outcome: 'SUCCESSION',
        amountMinor: target.amount,
        firstChargeAt: scheduleSuccessorFirstChargeWithCredit({
            authorizationWindowEndsAt: window.endsAt,
            bornAt: now,
            creditDays
        }).firstChargeAt,
        ...fromCommonPlan,
        ...(listings ? { listings } : {}),
        ...(await readUnits(now, pendingChoice ?? undefined))
    };
}
