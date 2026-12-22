import {
    type CancelPacksOnTrialLapseResult,
    cancelPacksOnTrialLapse,
    findLapsedTrialsWithLivePacks
} from '@repo/service-core';
import { buildAddonWithdrawalPorts } from '../../routes/billing-addon/withdrawal-ports.js';
import { getClock } from '../clock.js';
import { apiLogger } from '../logger.js';

/** How far back an expired trial is still re-examined for packs left alive (HOS-3206 B1). */
export const LAPSED_TRIAL_PACKS_LOOKBACK_DAYS = 30;

/** Most `(owner, vertical)` pairs one retry pass examines. */
export const LAPSED_TRIAL_PACKS_BATCH = 100;

/** The totals of one or many lapse acts. */
export interface LapsedTrialPacksTotals extends CancelPacksOnTrialLapseResult {
    /** Acts that threw before finishing (a failed pack is counted in `failed`, not here). */
    readonly actFailures: number;
}

const EMPTY: LapsedTrialPacksTotals = {
    cancelled: 0,
    kept: 0,
    skipped: 0,
    failed: 0,
    providerFailures: 0,
    actFailures: 0
};

/**
 * HOS-3206: the trial of `(userId, vertical)` lapsed. Cancels the owner's packs in that vertical
 * through the existing add-on cancellation flow when nothing holds them, and mails the owner.
 * Never throws: the expiry is already committed, so a failure is returned and logged, and the
 * retry pass ({@link retryPacksOfLapsedTrials}) picks the same pair up on the next run.
 *
 * @param input.userId - The owner whose trial expired
 * @param input.vertical - The vertical of the trial
 * @returns The totals of the act; `actFailures: 1` when it threw
 */
export async function cancelPacksOfLapsedTrial(input: {
    readonly userId: string;
    readonly vertical: string;
}): Promise<LapsedTrialPacksTotals> {
    try {
        const result = await cancelPacksOnTrialLapse(input, buildAddonWithdrawalPorts());
        return { ...result, actFailures: 0 };
    } catch (error) {
        apiLogger.error(
            {
                userId: input.userId,
                vertical: input.vertical,
                error: error instanceof Error ? error.message : String(error)
            },
            'Cancelling the packs of a lapsed trial failed'
        );
        return { ...EMPTY, actFailures: 1 };
    }
}

/**
 * HOS-3206 B1: the state-driven pass. Looks at trials that expired inside the lookback whose
 * owner still has a live pack and runs the same act on each, so a pack the expiry callback
 * missed (crash, provider outage, a failing pack) is cancelled on a later run. Idempotent: a
 * pair a plan holds is examined and kept, a pair already cancelled has nothing live.
 *
 * @returns The summed totals and how many pairs were examined
 */
export async function retryPacksOfLapsedTrials(): Promise<
    LapsedTrialPacksTotals & { readonly examined: number }
> {
    let pairs: Awaited<ReturnType<typeof findLapsedTrialsWithLivePacks>> = [];
    try {
        pairs = await findLapsedTrialsWithLivePacks({
            now: getClock().clock.now(),
            lookbackDays: LAPSED_TRIAL_PACKS_LOOKBACK_DAYS,
            limit: LAPSED_TRIAL_PACKS_BATCH
        });
    } catch (error) {
        apiLogger.error(
            { error: error instanceof Error ? error.message : String(error) },
            'Reading the lapsed trials with live packs failed'
        );
        return { ...EMPTY, actFailures: 1, examined: 0 };
    }
    if (pairs.length === LAPSED_TRIAL_PACKS_BATCH)
        apiLogger.warn(
            { batch: LAPSED_TRIAL_PACKS_BATCH },
            'The lapsed-trial packs retry pass filled its batch; some pairs wait for the next run'
        );
    let totals = EMPTY;
    for (const pair of pairs) {
        const act = await cancelPacksOfLapsedTrial(pair);
        totals = {
            cancelled: totals.cancelled + act.cancelled,
            kept: totals.kept + act.kept,
            skipped: totals.skipped + act.skipped,
            failed: totals.failed + act.failed,
            providerFailures: totals.providerFailures + act.providerFailures,
            actFailures: totals.actFailures + act.actFailures
        };
    }
    return { ...totals, examined: pairs.length };
}
