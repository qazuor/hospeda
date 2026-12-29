import type { KeepSelection } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { VerticalEnum } from '@repo/schemas';
import { PUBLICATION_LIMIT_KEYS, UNIT_LIMIT_KEY_BY_FAMILY } from '@repo/verticals';

const logger = createLogger('plan-change-surplus-step');

/** Reconciles publication surplus after an applied plan change. */
export interface SurplusStep {
    /** Applies the owner's keep selection to the new effective publication limits. */
    reconcile(input: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        /** The common listings to keep. Empty when the owner chose none. */
        readonly keepListingIds: readonly string[];
        /** The units of complexes and hotels to keep. Empty when the owner chose none. */
        readonly keepUnitIds: readonly string[];
    }): Promise<void>;
}

/** Why the choice was not applied. The reconciler then completes with the oldest ones. */
export type SurplusStepWarning = 'SURPLUS_STEP_FAILED' | 'SURPLUS_STEP_NOT_REGISTERED';

/**
 * Splits the stored choice into common listings and units (HOS-55). A key that is missing, as in the
 * rows written before units had their own caps, reads as nothing chosen.
 */
function readKeepIds(input: {
    readonly vertical: VerticalEnum;
    readonly keepSelection: Readonly<KeepSelection> | null;
}): { readonly keepListingIds: readonly string[]; readonly keepUnitIds: readonly string[] } {
    const { vertical, keepSelection } = input;
    const listingKey = Object.hasOwn(PUBLICATION_LIMIT_KEYS, vertical)
        ? PUBLICATION_LIMIT_KEYS[vertical as keyof typeof PUBLICATION_LIMIT_KEYS]
        : undefined;
    return {
        keepListingIds: listingKey ? (keepSelection?.[listingKey] ?? []) : [],
        keepUnitIds: Object.values(UNIT_LIMIT_KEY_BY_FAMILY).flatMap(
            (key) => keepSelection?.[key] ?? []
        )
    };
}

/**
 * Applies what the owner chose to keep, once the plan change is committed: a due downgrade (S38) or
 * a successor just authorized (S2). It goes before the coverage notice, whose listener recalculates
 * without the choice. Nothing chosen is nothing to do, and a failure never reaches the caller: the
 * plan change stands.
 *
 * @param input.subscriptionId - The subscription that changed, for the log
 * @returns The warning of a choice that was not applied, or `null`
 */
export async function applyKeepSelection(input: {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly keepSelection: Readonly<KeepSelection> | null;
    readonly surplusStep?: SurplusStep;
}): Promise<{ readonly warning: SurplusStepWarning | null }> {
    const { subscriptionId, userId, vertical, surplusStep } = input;
    const { keepListingIds, keepUnitIds } = readKeepIds(input);
    if (keepListingIds.length + keepUnitIds.length === 0) return { warning: null };
    if (!surplusStep) {
        logger.error({ subscriptionId }, 'Plan change surplus step is not registered');
        return { warning: 'SURPLUS_STEP_NOT_REGISTERED' };
    }
    try {
        await surplusStep.reconcile({ userId, vertical, keepListingIds, keepUnitIds });
        return { warning: null };
    } catch (error) {
        logger.error({ subscriptionId, error }, 'Plan change surplus step failed');
        return { warning: 'SURPLUS_STEP_FAILED' };
    }
}
