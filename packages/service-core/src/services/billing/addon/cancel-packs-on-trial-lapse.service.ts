import {
    addonInstances,
    addonProducts,
    and,
    eq,
    getDb,
    LIVE_SUBSCRIPTION_STATUSES,
    sql,
    subscriptions,
    trials
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { VerticalEnumSchema } from '@repo/schemas';
import { z } from 'zod';
import type { BillingFactSink } from '../facts/billing-fact-sink.js';
import type { CoverageNotices } from '../payment/payment-ports.js';
import {
    type AddonProviderCancellationPorts,
    applyA5,
    type CancelledAddon,
    cancelAddonComplementsAtProvider,
    emitAddonCoverageRemoved
} from './addon-instance-a5.js';
import { isAddonListingSoftDeleted, isListingNotFound } from './addon-listing-soft-deleted.js';
import { isAddonInstanceOrphaned } from './addon-orphanhood.js';
import type { AddonOrphanhoodPorts } from './addon-orphanhood-ports.js';
import { findTrialLapseCandidates, findTrialLapseCover } from './trial-lapse-pack-candidates.js';
import { enqueueTrialLapsedPacksNotice } from './trial-lapsed-packs-notice.js';

const logger = createLogger('cancel-packs-on-trial-lapse');

const inputSchema = z.object({
    userId: z.uuid(),
    vertical: VerticalEnumSchema,
    now: z.date().optional()
});

/** Ports of the trial-lapse cancellation: A5's local ports plus its after-commit halves. */
export interface CancelPacksOnTrialLapsePorts extends AddonProviderCancellationPorts {
    readonly orphanhood: AddonOrphanhoodPorts;
    readonly coverageNotices: CoverageNotices;
    /** HOS-1883: where `addon_cancelled` goes. */
    readonly billingFacts?: BillingFactSink;
}

/** What the lapse did to the owner's packs. */
export interface CancelPacksOnTrialLapseResult {
    /** Packs cancelled by A5. */
    readonly cancelled: number;
    /** Packs left alone because a plan, a grant, a checkout or another trial still holds them. */
    readonly kept: number;
    /** Packs skipped because their listing no longer resolves. */
    readonly skipped: number;
    /** Packs whose own act failed and rolled back alone; the retry pass picks them up. */
    readonly failed: number;
    /** Provider cancellations that did not go through (the sweep retries those). */
    readonly providerFailures: number;
}

type PackOutcome =
    | { readonly kind: 'CANCELLED'; readonly addon: CancelledAddon }
    | { readonly kind: 'KEPT' }
    | { readonly kind: 'SKIPPED' };

/**
 * HOS-3206: when a trial lapses without a plan, cancels every pack the owner holds in that
 * vertical through the EXISTING add-on cancellation flow (A5, clause `ORPHANED`): the instance
 * goes to `CANCELLED`, its complement closes by S21 (no renewal, no further charge) and its
 * provider authorization is cancelled after the commit. It never refunds: the refund flow is
 * only entered by `REVOCATION`, and this act uses `OTHER_CAUSE`.
 *
 * State-driven and idempotent: it reads what is live NOW, so the expiry callback and the cron's
 * retry pass both call it and a second call finds nothing. Each pack is its own savepoint: one
 * failing pack rolls back alone. A pack is kept while a live principal (including a checkout in
 * progress or a courtesy pause), a running trial in any vertical it covers, or a live grant
 * holds it (S1, S2, AC-4). One localized mail names every pack cancelled in the act. A pack whose
 * listing no longer resolves is skipped, not failed. The retry pass only looks back a bounded
 * window (see {@link findLapsedTrialsWithLivePacks}); beyond it the reconciliation sweep's
 * `ADDON_SIN_APAGAR` mark is the last net.
 *
 * @param input.userId - The owner whose trial lapsed
 * @param input.vertical - The vertical of the trial
 * @param input.now - The instant of the act; defaults to the ports' clock
 * @param ports - A5 ports, provider ports and coverage notices
 * @returns How many packs were cancelled, kept, skipped and failed
 */
export async function cancelPacksOnTrialLapse(
    input: { readonly userId: string; readonly vertical: string; readonly now?: Date },
    ports: CancelPacksOnTrialLapsePorts
): Promise<CancelPacksOnTrialLapseResult> {
    const parsed = inputSchema.parse(input);
    const now = parsed.now ?? ports.clock.now();
    const done: CancelledAddon[] = [];
    let kept = 0;
    let skipped = 0;
    let failed = 0;
    await getDb().transaction(async (tx) => {
        const found = await findTrialLapseCandidates(
            { tx, userId: parsed.userId, vertical: parsed.vertical },
            ports.orphanhood
        );
        skipped += found.skipped;
        for (const candidate of found.candidates) {
            try {
                const outcome = await tx.transaction(async (savepoint): Promise<PackOutcome> => {
                    const cover = await findTrialLapseCover({
                        tx: savepoint,
                        userId: parsed.userId,
                        verticals: candidate.coverVerticals
                    });
                    if (cover !== null) return { kind: 'KEPT' };
                    const orphaned = await isAddonInstanceOrphaned(
                        { tx: savepoint, instance: candidate, scopeType: candidate.scopeType },
                        ports.orphanhood
                    );
                    if (!orphaned) return { kind: 'KEPT' };
                    const result = await applyA5(
                        {
                            tx: savepoint,
                            instanceId: candidate.id,
                            clause: 'ORPHANED',
                            now,
                            s21Cause: 'OTHER_CAUSE'
                        },
                        ports.orphanhood
                    );
                    return result.outcome === 'CANCELLED'
                        ? { kind: 'CANCELLED', addon: result.addon }
                        : { kind: 'KEPT' };
                });
                if (outcome.kind === 'CANCELLED') done.push(outcome.addon);
                else if (outcome.kind === 'KEPT') kept++;
            } catch (error) {
                if (isListingNotFound(error) || isAddonListingSoftDeleted({ error })) skipped++;
                else failed++;
                logger.error(
                    {
                        instanceId: candidate.id,
                        error: error instanceof Error ? error.message : error
                    },
                    'A pack of a lapsed trial could not be cancelled; the retry pass will try again'
                );
            }
        }
        if (done.length > 0)
            await enqueueTrialLapsedPacksNotice({
                tx,
                ownerId: parsed.userId,
                vertical: parsed.vertical,
                instanceIds: done.map((addon) => addon.instanceId)
            });
    });
    let providerFailures = 0;
    if (done.length > 0) {
        await emitAddonCoverageRemoved({
            cancelled: done,
            coverageNotices: ports.coverageNotices,
            end: {
                path: 'ORPHANED',
                actorKind: 'SYSTEM',
                billingFacts: ports.billingFacts,
                listing: ports.orphanhood.listing
            },
            beforeFacts: async () => {
                const { results } = await cancelAddonComplementsAtProvider(
                    { cancelled: done },
                    ports
                );
                providerFailures = results.filter(
                    (result) => result.cancelCall === 'FAILED'
                ).length;
            }
        });
        logger.info(
            {
                userId: parsed.userId,
                vertical: parsed.vertical,
                cancelled: done.length,
                providerFailures
            },
            'Packs cancelled because the trial lapsed without a plan'
        );
    }
    return { cancelled: done.length, kept, skipped, failed, providerFailures };
}

/**
 * The retry pass of HOS-3206: `(owner, vertical)` pairs whose trial expired inside the lookback
 * and whose owner still has a live pack compatible with that vertical. It is state-driven on
 * purpose: whatever the expiry callback missed (a crash, a provider outage, a failed pack) shows
 * up here again.
 *
 * Pairs a plan already holds (a live principal in that vertical) are excluded in SQL, so they do
 * not occupy the batch. LIMIT: the lookback is a window, not a guarantee. A pack still failing
 * after `lookbackDays` is no longer retried here and is left to the reconciliation sweep's
 * `ADDON_SIN_APAGAR` mark. A pair kept only by something this query cannot see (a running trial
 * in ANOTHER vertical, a grant) is still examined each run and kept by the act itself.
 *
 * @param input.now - The instant the lookback is counted from
 * @param input.lookbackDays - How far back an expiry still counts
 * @param input.limit - Most pairs returned, most recent expiry first
 * @returns The pairs to hand to {@link cancelPacksOnTrialLapse}
 */
export async function findLapsedTrialsWithLivePacks(input: {
    readonly now: Date;
    readonly lookbackDays: number;
    readonly limit: number;
}): Promise<readonly { readonly userId: string; readonly vertical: string }[]> {
    const since = new Date(input.now.getTime() - input.lookbackDays * 86_400_000);
    const liveStatuses = sql.join(
        LIVE_SUBSCRIPTION_STATUSES.map((status) => sql`${status}`),
        sql`, `
    );
    return getDb()
        .select({ userId: trials.userId, vertical: trials.vertical })
        .from(trials)
        .where(
            and(
                eq(trials.status, 'TRIAL_EXPIRED'),
                sql`${trials.endsAt} >= ${since}`,
                sql`${trials.endsAt} <= ${input.now}`,
                sql`exists (select 1 from ${addonInstances} inner join ${addonProducts} on ${addonProducts.id} = ${addonInstances.productId} where ${addonInstances.ownerId} = ${trials.userId} and ${addonInstances.status} in ('PENDING_AUTHORIZATION', 'ACTIVE') and ${trials.vertical} = any(${addonProducts.compatibleVerticals}))`,
                sql`not exists (select 1 from ${subscriptions} where ${subscriptions.userId} = ${trials.userId} and ${subscriptions.vertical} = ${trials.vertical} and ${subscriptions.class} = 'PRINCIPAL' and ${subscriptions.status} in (${liveStatuses}))`
            )
        )
        .orderBy(sql`${trials.endsAt} desc`)
        .limit(input.limit);
}
