/**
 * The run of S12 (TRANS:B:S12; AC:B8a:5 and AC:B8a:6): the job that cuts the service of every
 * `CANCEL_SCHEDULED` row whose end-of-service date arrived, idempotent, in the order that lets the
 * orphanhood see the complements first.
 *
 * - Phase 1, principals: each due PRINCIPAL in its OWN transaction with `applyS12ToPrincipal` (S12,
 *   S18, coverage loss, orphanhood: A5 → S21). After each commit: the `SUBSCRIPTION` notice, the
 *   `ADDON` notice and A5's provider half.
 *   An agreement payer ends in this phase too, with `serviceEndS12ForPayer`: its children are
 *   never selected, the propagation ends them with their payer. A failed agreement rolls back
 *   alone and the run goes on.
 * - Phase 2, complements, only after phase 1: each due COMPLEMENTO not owned by a user that still
 *   has a due `CANCEL_SCHEDULED` principal (a failed or unreached principal makes its owner's
 *   complements wait for the next run, so the order never inverts), with `applyS12ToComplement`.
 *
 * A row's error is logged and counted and the run goes on: that row rolled back and is due again
 * on the next run (fails closed). `now` is read once per run (notas I-3).
 */
import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNull,
    lte,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { CancellationReasonSchema, ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import {
    type CancelledAddon,
    cancelAddonComplementsAtProvider,
    emitAddonCoverageRemoved
} from '../addon/addon-instance-a5';
import type { AddonOrphanhoodPorts } from '../addon/addon-orphanhood-ports';
import { emitAgreementCoverageChanges } from '../agreement/emit-agreement-coverage-changes.ts';
import { isAgreementChild } from '../facts/agreement-facts.js';
import { type BillingFactSink, emitBillingFact } from '../facts/billing-fact-sink.js';
import type { CoverageNotices } from '../payment/payment-ports';
import { pauseComplementsS32 } from './complement-pause-s32.js';
import {
    applyS12ToComplement,
    applyS12ToPrincipal,
    emitServiceEndRemoved
} from './service-end-s12';
import { serviceEndS12ForPayer } from './service-end-s12-agreement.ts';
import type { BeforeCancelNotice } from './start-subscription.service';
import type { CancellationSeenAnnotator, SuccessionCloser } from './subscription-billing-ports';

const logger = createLogger('end-scheduled-services');

/** Ports of {@link endScheduledServices}. */
export interface EndScheduledServicesPorts extends AddonOrphanhoodPorts {
    readonly clock: Clock;
    readonly provider: PaymentProvider;
    /** Our notice before A5's provider call (`ADDON_CANCELLED`). */
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly coverageNotices: CoverageNotices;
    readonly billingFacts?: BillingFactSink;
    /** S18's interface; defaults to `unimplementedSuccessionCloser` (fails closed). */
    readonly successionCloser?: SuccessionCloser;
    readonly cancellationSeen?: CancellationSeenAnnotator;
}

/** Input of {@link endScheduledServices}. */
export interface EndScheduledServicesInput {
    /** The page size of EACH phase. */
    readonly limit: number;
    /** The client; defaults to `getDb()` at call time. A test passes its own transaction. */
    readonly db?: DrizzleClient;
}

/** The phase a row was handled in. */
export type EndScheduledServicesPhase = 'PRINCIPAL' | 'ACUERDO' | 'COMPLEMENTO';

/** One row of the run. */
export interface EndScheduledServicesRow {
    readonly subscriptionId: string;
    readonly phase: EndScheduledServicesPhase;
    /** S12's outcome, or `FAILED` when the row's transaction rolled back. */
    readonly outcome: string;
    /** The instances the orphanhood cancelled (principals only). */
    readonly orphaned: readonly string[];
    /** The instance S12 withdrew (complements only). */
    readonly withdrawn: string | null;
    readonly error?: string;
}

/** What a run did. */
export interface EndScheduledServicesResult {
    /** The rows of phase 1: principals and agreement payers. */
    readonly principals: { readonly cancelled: number; readonly failed: number };
    readonly complements: { readonly cancelled: number; readonly failed: number };
    readonly rows: readonly EndScheduledServicesRow[];
}

const inputSchema = z.object({ limit: z.int().positive().max(10_000) });

/** A due row of phase 1. */
interface DueRowId {
    readonly id: string;
    readonly isAgreement: boolean;
}

/** The due PRINCIPAL and ACUERDO rows, oldest end date first. Never an agreement's child. */
async function duePrincipals(input: {
    readonly db: DrizzleClient;
    readonly now: Date;
    readonly limit: number;
}): Promise<readonly DueRowId[]> {
    const rows = await input.db
        .select({ id: subscriptions.id, class: subscriptions.class })
        .from(subscriptions)
        .where(
            and(
                inArray(subscriptions.class, ['PRINCIPAL', 'ACUERDO']),
                isNull(subscriptions.payerSubscriptionId),
                eq(subscriptions.status, 'CANCEL_SCHEDULED'),
                lte(subscriptions.serviceEndsAt, input.now)
            )
        )
        .orderBy(asc(subscriptions.serviceEndsAt), asc(subscriptions.id))
        .limit(input.limit);
    return rows.map((row) => ({ id: row.id, isAgreement: row.class === 'ACUERDO' }));
}

/**
 * The due COMPLEMENTO rows whose owner has no due `CANCEL_SCHEDULED` principal left. An
 * agreement's child is no such principal: phase 1 never ends it, so it would block them for good.
 */
async function dueComplements(input: {
    readonly db: DrizzleClient;
    readonly now: Date;
    readonly limit: number;
}): Promise<readonly string[]> {
    const principal = alias(subscriptions, 'pending_principal');
    const rows = await input.db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.class, 'COMPLEMENTO'),
                eq(subscriptions.status, 'CANCEL_SCHEDULED'),
                lte(subscriptions.serviceEndsAt, input.now),
                notExists(
                    input.db
                        .select({ id: principal.id })
                        .from(principal)
                        .where(
                            and(
                                eq(principal.userId, subscriptions.userId),
                                eq(principal.class, 'PRINCIPAL'),
                                isNull(principal.payerSubscriptionId),
                                eq(principal.status, 'CANCEL_SCHEDULED'),
                                lte(principal.serviceEndsAt, input.now)
                            )
                        )
                )
            )
        )
        .orderBy(asc(subscriptions.serviceEndsAt), asc(subscriptions.id))
        .limit(input.limit);
    return rows.map(({ id }) => id);
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Ends one due agreement in its own transaction, then its fact and one notice per vertical. */
async function endAgreementService(input: {
    readonly db: DrizzleClient;
    readonly subscriptionId: string;
    readonly now: Date;
    readonly ports: EndScheduledServicesPorts;
}): Promise<string> {
    const { db, subscriptionId, now, ports } = input;
    const result = await db.transaction(async (tx) =>
        serviceEndS12ForPayer({ tx, subscriptionId, now })
    );
    if (result.outcome !== 'CANCELLED') return result.outcome;
    const reason = CancellationReasonSchema.safeParse(result.cancellationReason);
    emitBillingFact({
        sink: ports.billingFacts,
        fact: {
            kind: 'SUBSCRIPTION_CANCELLED',
            userId: result.userId,
            subscriptionId,
            subscriptionClass: 'ACUERDO',
            ...result.lines,
            actorKind: 'SYSTEM',
            cancelledBy: 'SYSTEM',
            path: 'SERVICE_END',
            wasScheduled: true,
            occurredAt: now,
            ...(reason.success ? { reason: reason.data } : {}),
            lifetimeDays: Math.floor((now.getTime() - result.createdAt.getTime()) / 86_400_000)
        }
    });
    await emitAgreementCoverageChanges(
        { userId: result.userId, verticals: result.changedVerticals },
        ports.coverageNotices
    );
    return result.outcome;
}

/** The after-commit halves of A5 for what one row's transaction cancelled. */
async function afterA5Commit(input: {
    readonly cancelled: readonly CancelledAddon[];
    readonly ports: EndScheduledServicesPorts;
    readonly path: 'ORPHANED' | 'SERVICE_END';
    readonly db: DrizzleClient;
}): Promise<void> {
    const { cancelled, ports, path, db } = input;
    if (cancelled.length === 0) return;
    // HOS-1883: notices, then the provider half, then analytics: it never delays either.
    await emitAddonCoverageRemoved({
        cancelled,
        coverageNotices: ports.coverageNotices,
        end: {
            path,
            actorKind: 'SYSTEM',
            billingFacts: ports.billingFacts,
            listing: ports.listing,
            db
        },
        beforeFacts: async () => {
            await cancelAddonComplementsAtProvider(
                { cancelled },
                {
                    provider: ports.provider,
                    clock: ports.clock,
                    beforeCancelNotice: ports.beforeCancelNotice,
                    cancellationSeen: ports.cancellationSeen
                }
            );
        }
    });
}

/**
 * Runs S12 over the due `CANCEL_SCHEDULED` rows in two phases: principals (and their orphanhood)
 * first, complements after (AC:B8a:6). One transaction per row; the coverage notices and A5's
 * provider half go after each row's commit. A second run over the same rows writes nothing.
 *
 * @param input.limit - The page size of each phase (positive integer up to 10 000)
 * @param input.db - The client; defaults to `getDb()`
 * @param ports - Clock, provider, notices, the orphanhood ports and the optional closer/annotator
 * @returns Counts per phase and the detail per row
 * @throws ServiceError when `limit` is invalid
 */
export async function endScheduledServices(
    input: EndScheduledServicesInput,
    ports: EndScheduledServicesPorts
): Promise<EndScheduledServicesResult> {
    const parsed = inputSchema.safeParse({ limit: input.limit });
    if (!parsed.success)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Invalid end-of-service run input',
            parsed.error.issues,
            'INVALID_END_SCHEDULED_SERVICES_INPUT'
        );
    const { limit } = parsed.data;
    const db = input.db ?? getDb();
    const now = ports.clock.now();
    const orphanhood: AddonOrphanhoodPorts = {
        addonPolicy: ports.addonPolicy,
        listing: ports.listing,
        liveAnchors: ports.liveAnchors,
        payments: ports.payments
    };
    const rows: EndScheduledServicesRow[] = [];
    const principals = { cancelled: 0, failed: 0 };
    const complements = { cancelled: 0, failed: 0 };

    for (const { id: subscriptionId, isAgreement } of await duePrincipals({ db, now, limit })) {
        try {
            if (isAgreement) {
                const outcome = await endAgreementService({ db, subscriptionId, now, ports });
                if (outcome === 'CANCELLED') principals.cancelled += 1;
                rows.push({
                    subscriptionId,
                    phase: 'ACUERDO',
                    outcome,
                    orphaned: [],
                    withdrawn: null
                });
                continue;
            }
            const result = await db.transaction(async (tx) =>
                applyS12ToPrincipal(
                    { tx, subscriptionId, now },
                    {
                        orphanhood,
                        clock: ports.clock,
                        successionCloser: ports.successionCloser
                    }
                )
            );
            if (result.outcome === 'CANCELLED') {
                principals.cancelled += 1;
                const [endedSubscription] = await db
                    .select()
                    .from(subscriptions)
                    .where(eq(subscriptions.id, subscriptionId))
                    .limit(1);
                const vertical = VerticalEnumSchema.safeParse(endedSubscription?.vertical);
                const reason = CancellationReasonSchema.safeParse(
                    endedSubscription?.cancellationReason
                );
                if (
                    endedSubscription?.userId &&
                    vertical.success &&
                    !isAgreementChild(endedSubscription)
                ) {
                    const lifetimeDays = Math.floor(
                        (now.getTime() - endedSubscription.createdAt.getTime()) / 86_400_000
                    );
                    emitBillingFact({
                        sink: ports.billingFacts,
                        fact: {
                            kind: 'SUBSCRIPTION_CANCELLED',
                            userId: endedSubscription.userId,
                            vertical: vertical.data,
                            subscriptionId,
                            subscriptionClass: 'PRINCIPAL',
                            actorKind: 'SYSTEM',
                            cancelledBy: 'SYSTEM',
                            path: 'SERVICE_END',
                            wasScheduled: true,
                            occurredAt: now,
                            ...(reason.success ? { reason: reason.data } : {}),
                            ...(endedSubscription.createdAt ? { lifetimeDays } : {})
                        }
                    });
                }
                await emitServiceEndRemoved({
                    ended: [result],
                    coverageNotices: ports.coverageNotices
                });
                await afterA5Commit({ cancelled: result.cancelled, ports, path: 'ORPHANED', db });
                try {
                    await pauseComplementsS32(
                        {
                            principalSubscriptionId: subscriptionId,
                            trigger: 'PRINCIPAL_LEFT_LIVE_ROWS'
                        },
                        {
                            provider: ports.provider,
                            clock: ports.clock,
                            policy: {
                                addonPolicy: ports.addonPolicy,
                                listing: ports.listing,
                                liveAnchors: ports.liveAnchors
                            }
                        }
                    );
                } catch (error) {
                    logger.error(
                        { subscriptionId, error },
                        'S32 failed after S12 ended a principal'
                    );
                }
            }
            rows.push({
                subscriptionId,
                phase: 'PRINCIPAL',
                outcome: result.outcome,
                orphaned:
                    result.outcome === 'CANCELLED'
                        ? result.cancelled.map(({ instanceId }) => instanceId)
                        : [],
                withdrawn: null
            });
        } catch (error) {
            principals.failed += 1;
            logger.error({ subscriptionId, error }, 'S12 failed on a principal; retried next run');
            rows.push({
                subscriptionId,
                phase: isAgreement ? 'ACUERDO' : 'PRINCIPAL',
                outcome: 'FAILED',
                orphaned: [],
                withdrawn: null,
                error: errorMessage(error)
            });
        }
    }

    for (const subscriptionId of await dueComplements({ db, now, limit })) {
        try {
            const result = await db.transaction(async (tx) =>
                applyS12ToComplement({ tx, subscriptionId, now }, orphanhood)
            );
            if (result.outcome === 'CANCELLED') complements.cancelled += 1;
            if (result.withdrawn)
                await afterA5Commit({
                    cancelled: [result.withdrawn],
                    ports,
                    path: 'SERVICE_END',
                    db
                });
            rows.push({
                subscriptionId,
                phase: 'COMPLEMENTO',
                outcome: result.outcome,
                orphaned: [],
                withdrawn: result.withdrawn?.instanceId ?? null
            });
        } catch (error) {
            complements.failed += 1;
            logger.error({ subscriptionId, error }, 'S12 failed on a complement; retried next run');
            rows.push({
                subscriptionId,
                phase: 'COMPLEMENTO',
                outcome: 'FAILED',
                orphaned: [],
                withdrawn: null,
                error: errorMessage(error)
            });
        }
    }

    logger.info({ principals, complements }, 'S12 run finished');
    return { principals, complements, rows };
}
