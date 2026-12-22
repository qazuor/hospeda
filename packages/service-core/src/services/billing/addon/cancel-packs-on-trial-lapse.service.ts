import { randomUUID } from 'node:crypto';
import { getDb } from '@repo/db';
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
import { findOrphanhoodCandidates, isAddonInstanceOrphaned } from './addon-orphanhood.js';
import type { AddonOrphanhoodPorts } from './addon-orphanhood-ports.js';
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

/** What the lapse cancelled. */
export interface CancelPacksOnTrialLapseResult {
    /** Instances that were orphaned and cancelled by A5. */
    readonly cancelled: number;
    /** Instances the owner's act examined and left alone (a plan or a grant still holds them). */
    readonly kept: number;
}

/**
 * HOS-3206: when a trial lapses without a plan, cancels every pack the owner holds in that
 * vertical through the EXISTING add-on cancellation flow (A5, clause `ORPHANED`): the instance
 * goes to `CANCELLED`, its complement closes by S21 (no renewal, no further charge) and its
 * provider authorization is cancelled after the commit. It never refunds: the refund flow is
 * only entered by `REVOCATION`, and this act uses `OTHER_CAUSE`.
 *
 * The orphanhood predicate is the gate (B/16 §4.2): an instance is cancelled only when NO live
 * principal and NO live anchor holds the `(owner, vertical)`, so an owner who activated a plan
 * before the trial ended keeps every pack (AC-4). Idempotent: a second run finds nothing live.
 * After the commit: coverage notices, the provider call, the analytics fact, and the localized
 * mail, in that order, each failing alone.
 *
 * @param input.userId - The owner whose trial lapsed
 * @param input.vertical - The vertical of the trial
 * @param input.now - The instant of the act; defaults to the ports' clock
 * @param ports - A5 ports, provider ports and coverage notices
 * @returns How many packs were cancelled and how many were left alone
 */
export async function cancelPacksOnTrialLapse(
    input: { readonly userId: string; readonly vertical: string; readonly now?: Date },
    ports: CancelPacksOnTrialLapsePorts
): Promise<CancelPacksOnTrialLapseResult> {
    const parsed = inputSchema.parse(input);
    const now = parsed.now ?? ports.clock.now();
    const { cancelled, kept } = await getDb().transaction(async (tx) => {
        // No subscription left the live rows here, so the sentinel id matches no VERTICAL_SUBSCRIPTION
        // target: only the owner-scoped groups (LISTING of the vertical, USER/GLOBAL) are reached.
        const { candidates } = await findOrphanhoodCandidates(
            {
                tx,
                leftRow: {
                    id: randomUUID(),
                    userId: parsed.userId,
                    vertical: parsed.vertical,
                    predecessorId: null
                }
            },
            ports.orphanhood
        );
        const done: CancelledAddon[] = [];
        let left = 0;
        for (const candidate of candidates) {
            const orphaned = await isAddonInstanceOrphaned(
                { tx, instance: candidate, scopeType: candidate.scopeType },
                ports.orphanhood
            );
            if (!orphaned) {
                left++;
                continue;
            }
            const result = await applyA5(
                {
                    tx,
                    instanceId: candidate.id,
                    clause: 'ORPHANED',
                    now,
                    s21Cause: 'OTHER_CAUSE'
                },
                ports.orphanhood
            );
            if (result.outcome === 'CANCELLED') done.push(result.addon);
        }
        if (done.length > 0)
            await enqueueTrialLapsedPacksNotice({
                tx,
                ownerId: parsed.userId,
                vertical: parsed.vertical,
                instanceIds: done.map((addon) => addon.instanceId)
            });
        return { cancelled: done, kept: left };
    });
    if (cancelled.length === 0) return { cancelled: 0, kept };
    await emitAddonCoverageRemoved({
        cancelled,
        coverageNotices: ports.coverageNotices,
        end: {
            path: 'ORPHANED',
            actorKind: 'SYSTEM',
            billingFacts: ports.billingFacts,
            listing: ports.orphanhood.listing
        },
        beforeFacts: async () => {
            await cancelAddonComplementsAtProvider({ cancelled }, ports);
        }
    });
    logger.info(
        { userId: parsed.userId, vertical: parsed.vertical, cancelled: cancelled.length },
        'Packs cancelled because the trial lapsed without a plan'
    );
    return { cancelled: cancelled.length, kept };
}
