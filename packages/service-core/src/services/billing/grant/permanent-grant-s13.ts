/**
 * Transactional half of TRANS:B:S13 (DEC-GRANT-001, DEC-GRANT-013, B7:26):
 * cancel live principals, record S13 provider-cancellation decisions, release
 * S19 and run A5 in one transaction. Provider authorization cancellation,
 * coverage notices and add-on provider work happen after commit.
 */

import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    LIVE_SUBSCRIPTION_STATUSES,
    permanentGrants,
    providerLinks,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import { ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import type { CancelledAddon } from '../addon/addon-instance-a5.js';
import { runOrphanhood } from '../addon/addon-instance-a5.js';
import type { AddonOrphanhoodPorts } from '../addon/addon-orphanhood-ports.js';
import { permanentGrantVerticalInAgreement } from '../agreement/agreement-errors.js';
import { findLiveAgreementVerticals } from '../agreement/live-agreement-child-reads.js';
import { lockCustomerRow } from '../agreement/lock-customer-row.js';
import { isAgreementChild } from '../facts/agreement-facts.js';
import { type BillingFactSink, emitBillingFact } from '../facts/billing-fact-sink.js';
import type { CoverageNotices } from '../payment/payment-ports.js';
import {
    type CancelOurAuthorizationOutcome,
    cancelOurAuthorization
} from '../reconciliation/cancel-our-authorization.js';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision.js';
import { closeAwaitingManualInstallmentsInTx } from '../subscription/manual-installment-close.js';
import type { BeforeCancelNotice } from '../subscription/start-subscription.service.js';
import {
    type CancellationSeenAnnotator,
    noCancellationSeenAnnotation,
    recordAuthorizationSeenAlive,
    recordCancellationSeen
} from '../subscription/subscription-billing-ports.js';
import { permanentGrantRetentionRelease } from '../subscription/succession-permanent-grant.js';
import { closeDeferredCourtesyBalances } from './permanent-grant-courtesy.js';

const logger = createLogger('permanent-grant-s13');
type LiveSubscriptionStatus = (typeof LIVE_SUBSCRIPTION_STATUSES)[number];
const CLOSES_OPEN_PAUSE: Readonly<Record<LiveSubscriptionStatus, boolean>> = {
    PENDING_AUTHORIZATION: false,
    ACTIVE: false,
    GRACE_PERIOD: false,
    PAUSED: true,
    SUSPENDED: false,
    CANCEL_SCHEDULED: false
};

/** Locked row shape shared with corrida 3's provider cancellation. */
export interface S13Row {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly vertical: string;
    readonly origin: LiveSubscriptionStatus | 'CANCELLED';
    readonly authorizationId: string | null;
    readonly paymentMethod: string | null;
    readonly cardPayer: boolean;
}
type S13Result = {
    readonly cancelled: readonly S13Row[];
    readonly releasedRetentionIds: readonly string[];
    readonly closedCourtesyIds: readonly string[];
    readonly orphanedAddons: readonly CancelledAddon[];
};
type CoverageNotice = {
    readonly vertical: string;
    readonly sourceType: 'GRANT' | 'SUBSCRIPTION';
    readonly change: 'ADDED' | 'REMOVED';
};
function isLiveStatus(status: string): status is LiveSubscriptionStatus {
    return LIVE_SUBSCRIPTION_STATUSES.some((candidate) => candidate === status);
}

async function readS13Rows(input: {
    readonly tx: DrizzleClient;
    readonly beneficiaryUserId: string;
    readonly verticals: readonly string[];
}): Promise<readonly (S13Row & { readonly origin: LiveSubscriptionStatus })[]> {
    if (input.verticals.length === 0) return [];
    const rows = await input.tx
        .select({
            subscriptionId: subscriptions.id,
            userId: subscriptions.userId,
            vertical: subscriptions.vertical,
            origin: subscriptions.status,
            authorizationId: providerLinks.providerId,
            paymentMethod: subscriptions.paymentMethod
        })
        .from(subscriptions)
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(
            and(
                eq(subscriptions.userId, input.beneficiaryUserId),
                eq(subscriptions.class, 'PRINCIPAL'),
                inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES),
                inArray(subscriptions.vertical, [...input.verticals])
            )
        )
        .for('update', { of: subscriptions });
    return rows.map((row) => {
        if (!row.userId || !row.vertical || !isLiveStatus(row.origin))
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Invalid locked S13 subscription row'
            );
        return {
            subscriptionId: row.subscriptionId,
            userId: row.userId,
            vertical: row.vertical,
            origin: row.origin,
            authorizationId: row.authorizationId,
            paymentMethod: row.paymentMethod,
            cardPayer: row.paymentMethod === 'CARD'
        };
    });
}

/** Guarded state write for G5; closes the open pause only when origin was PAUSED. */
async function writeS13Cancellation(input: {
    readonly tx: DrizzleClient;
    readonly row: S13Row & { readonly origin: LiveSubscriptionStatus };
    readonly now: Date;
}): Promise<void> {
    const { tx, row, now } = input;
    const [changed] = await tx
        .update(subscriptions)
        .set({
            status: 'CANCELLED',
            serviceEndsAt: now,
            graceStartedAt: null,
            graceEndsAt: null,
            updatedAt: now
        })
        .where(and(eq(subscriptions.id, row.subscriptionId), eq(subscriptions.status, row.origin)))
        .returning({ id: subscriptions.id });
    if (!changed)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Permanent grant subscription changed while locked',
            undefined,
            'PERMANENT_GRANT_ROW_CHANGED'
        );
    await closeAwaitingManualInstallmentsInTx({ tx, subscriptionId: row.subscriptionId, now });
    if (CLOSES_OPEN_PAUSE[row.origin])
        await tx
            .update(subscriptionPauses)
            .set({ actualEndAt: now })
            .where(
                and(
                    eq(subscriptionPauses.subscriptionId, row.subscriptionId),
                    isNull(subscriptionPauses.actualEndAt)
                )
            );
}

/**
 * Applies the local S13 effects of a permanent-grant act inside its transaction.
 * It locks the beneficiary's `users` row and refuses a vertical a live agreement
 * covers. Then it locks the beneficiary's live principal subscriptions in the supplied
 * verticals, cancels them, records S13 decisions for card authorizations,
 * releases S19 retention, closes applicable deferred courtesy balances and
 * runs A5 orphanhood handling. It does not call the payment provider; that
 * cancellation is performed after the surrounding transaction commits.
 *
 * @param input Transaction, grant and beneficiary identifiers, affected
 *   verticals, act time and actor recorded in provider decisions.
 * @param ports Orphanhood dependencies used while processing cancelled rows.
 * @returns Cancelled subscriptions and IDs/effects produced by S19, courtesy
 *   closure and A5.
 * @throws {ServiceError} `PERMANENT_GRANT_VERTICAL_IN_AGREEMENT` when a supplied vertical has a
 *   live agreement child; also when the actor is invalid, a required row is missing,
 *   or a locked subscription changes unexpectedly.
 */
export async function runS13InTransaction(
    input: {
        readonly tx: DrizzleClient;
        readonly permanentGrantId: string;
        readonly beneficiaryUserId: string;
        readonly verticals: readonly string[];
        readonly now: Date;
        readonly actorId: string;
    },
    ports: { readonly orphanhood: AddonOrphanhoodPorts }
): Promise<S13Result> {
    if (!z.uuid().safeParse(input.actorId).success)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Invalid actor',
            undefined,
            'INVALID_PERMANENT_GRANT_INPUT'
        );
    // D8, AC-9.4: the customer's row is the first lock, so an agreement being authorized at the same
    // time has either committed its children by now or waits for this grant.
    await lockCustomerRow({ tx: input.tx, userId: input.beneficiaryUserId });
    const agreementVerticals = await findLiveAgreementVerticals({
        userId: input.beneficiaryUserId,
        tx: input.tx
    });
    if (input.verticals.some((vertical) => agreementVerticals.includes(vertical)))
        throw permanentGrantVerticalInAgreement();
    const cancelled = await readS13Rows(input);
    for (const row of cancelled) {
        await writeS13Cancellation({ tx: input.tx, row, now: input.now });
        if (row.cardPayer && row.authorizationId !== null)
            await recordProviderCancellationDecided({
                subscriptionId: row.subscriptionId,
                transition: 'S13',
                decidedAt: input.now,
                actor: { type: 'admin', id: input.actorId },
                correlationId: crypto.randomUUID(),
                changes: [{ field: 'status', old: row.origin, new: 'CANCELLED' }],
                tx: input.tx
            });
    }
    const [grant] = await input.tx
        .select({ affected: permanentGrants.affectedSubscriptionIds })
        .from(permanentGrants)
        .where(eq(permanentGrants.id, input.permanentGrantId))
        .for('update');
    if (!grant) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Permanent grant not found');
    const movedIds = cancelled.map(({ subscriptionId }) => subscriptionId);
    if (movedIds.length)
        await input.tx
            .update(permanentGrants)
            .set({
                affectedSubscriptionIds: [...new Set([...grant.affected, ...movedIds])],
                updatedAt: input.now
            })
            .where(eq(permanentGrants.id, input.permanentGrantId));
    const { releasedRetentionIds } = await permanentGrantRetentionRelease.releaseOnPermanentGrant({
        subscriptionIds: movedIds,
        now: input.now,
        tx: input.tx
    });
    const { closedCourtesyIds } = await closeDeferredCourtesyBalances({
        tx: input.tx,
        beneficiaryUserId: input.beneficiaryUserId,
        verticals: input.verticals,
        now: input.now
    });
    const orphanedAddons: CancelledAddon[] = [];
    for (const row of cancelled) {
        const result = await runOrphanhood(
            { tx: input.tx, subscriptionId: row.subscriptionId, now: input.now },
            ports.orphanhood
        );
        orphanedAddons.push(...result.cancelled);
    }
    return { cancelled, releasedRetentionIds, closedCourtesyIds, orphanedAddons };
}

/** Result of one S13 attempt to cancel a provider preapproval. */
export type S13CancelCall = 'SENT' | 'NOT_NEEDED' | 'NOTICE_PENDING' | 'FAILED' | 'NOT_APPLICABLE';
const CANCEL_CALL_BY_OUTCOME: Readonly<Record<CancelOurAuthorizationOutcome, S13CancelCall>> = {
    ALREADY_CANCELLED: 'NOT_NEEDED',
    NOTICE_PENDING: 'NOTICE_PENDING',
    CALL_FAILED: 'FAILED',
    CONFIRMED: 'SENT',
    SENT_UNCONFIRMED: 'SENT'
};

/** Ports needed after the S13 transaction commits. */
export interface S13ProviderPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly cancellationSeen?: CancellationSeenAnnotator;
}

/** Attempts each decided cancellation serially after commit; failures are retried by the sweep. */
export async function cancelS13AtProvider(
    input: {
        readonly rows: readonly S13Row[];
    },
    ports: S13ProviderPorts
): Promise<{
    readonly results: readonly {
        readonly subscriptionId: string;
        readonly cancelCall: S13CancelCall;
        readonly escalated?: 'NO_RECIPIENT' | 'DELIVERY_EXHAUSTED';
    }[];
}> {
    const results: Array<{
        subscriptionId: string;
        cancelCall: S13CancelCall;
        escalated?: 'NO_RECIPIENT' | 'DELIVERY_EXHAUSTED';
    }> = [];
    const annotator = ports.cancellationSeen ?? noCancellationSeenAnnotation;
    for (const row of input.rows) {
        if (!row.cardPayer || row.authorizationId === null) {
            results.push({ subscriptionId: row.subscriptionId, cancelCall: 'NOT_APPLICABLE' });
            continue;
        }
        try {
            const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
            actStartInstant({ act });
            const read = await ports.provider.readAuthorization({
                authorizationId: row.authorizationId
            });
            const fresh = assertFreshForAct({ read, act });
            if (fresh.snapshot.status === 'cancelled')
                await recordCancellationSeen({
                    annotator,
                    subscriptionId: row.subscriptionId,
                    seenAt: fresh.readAt
                });
            else
                await recordAuthorizationSeenAlive({
                    annotator,
                    subscriptionId: row.subscriptionId,
                    seenAt: fresh.readAt
                });
            let notice: Awaited<ReturnType<BeforeCancelNotice['beforeCancel']>> | undefined;
            const observedNotice: BeforeCancelNotice = {
                async beforeCancel(args) {
                    notice = await ports.beforeCancelNotice.beforeCancel(args);
                    return notice;
                }
            };
            const { outcome } = await cancelOurAuthorization(
                {
                    subscriptionId: row.subscriptionId,
                    userId: row.userId,
                    authorizationId: row.authorizationId,
                    kind: 'PERMANENT_GRANT',
                    prior: { read, act }
                },
                { provider: ports.provider, clock: ports.clock, beforeCancelNotice: observedNotice }
            );
            if (outcome === 'CONFIRMED')
                await recordCancellationSeen({
                    annotator,
                    subscriptionId: row.subscriptionId,
                    seenAt: ports.clock.now()
                });
            const cancelCall = CANCEL_CALL_BY_OUTCOME[outcome];
            const escalated =
                cancelCall !== 'NOTICE_PENDING' &&
                (notice === 'NO_RECIPIENT' || notice === 'DELIVERY_EXHAUSTED')
                    ? notice
                    : undefined;
            results.push({
                subscriptionId: row.subscriptionId,
                cancelCall,
                ...(escalated ? { escalated } : {})
            });
        } catch (error) {
            logger.error(
                { subscriptionId: row.subscriptionId, authorizationId: row.authorizationId, error },
                'S13 provider cancellation failed; the sweep retries it'
            );
            results.push({ subscriptionId: row.subscriptionId, cancelCall: 'FAILED' });
        }
    }
    return { results };
}

/**
 * Emits one `SUBSCRIPTION_CANCELLED` fact per principal the committed S13 act cancelled.
 * A permanent grant takes over the paid vertical, so the path is `INHERITED_BY_PLAN`, and an
 * admin signed the act, so the actor is `ADMIN`. Runs after commit; the sink never interrupts
 * the transition.
 *
 * A `PENDING_AUTHORIZATION` row is skipped: a subscription that was never activated is not a
 * cancellation for analytics, mirroring `CANCELLED_WHILE_PENDING` (`provider-notice-delegates.ts`),
 * which stays unregistered and emits nothing.
 *
 * @param input.rows - The `S13Result.cancelled` rows of the committed act
 * @param input.now - The instant of the act
 * @param input.billingFacts - The sink that receives one fact per cancelled principal
 */
export function emitS13CancelledFacts(input: {
    readonly rows: readonly S13Row[];
    readonly now: Date;
    readonly billingFacts: BillingFactSink;
}): void {
    for (const row of input.rows) {
        if (row.origin === 'PENDING_AUTHORIZATION' || isAgreementChild(row)) continue;
        const vertical = VerticalEnumSchema.safeParse(row.vertical);
        if (!vertical.success) {
            logger.error(
                { subscriptionId: row.subscriptionId, vertical: row.vertical },
                'S13 cancelled row has an invalid vertical'
            );
            continue;
        }
        emitBillingFact({
            sink: input.billingFacts,
            fact: {
                kind: 'SUBSCRIPTION_CANCELLED',
                userId: row.userId,
                vertical: vertical.data,
                subscriptionId: row.subscriptionId,
                subscriptionClass: 'PRINCIPAL',
                actorKind: 'ADMIN',
                cancelledBy: 'ADMIN',
                path: 'INHERITED_BY_PLAN',
                wasScheduled: row.origin === 'CANCEL_SCHEDULED',
                occurredAt: input.now
            }
        });
    }
}

/** Best-effort GRANT additions and moved subscription removals, after commit. */
export async function emitS13CoverageNotices(input: {
    readonly beneficiaryUserId: string;
    readonly anchoredVerticals: readonly string[];
    readonly movedVerticals: readonly string[];
    readonly coverageNotices: CoverageNotices;
}): Promise<void> {
    const seen = new Set<string>();
    const events: CoverageNotice[] = [
        ...input.anchoredVerticals.map(
            (vertical): CoverageNotice => ({ vertical, sourceType: 'GRANT', change: 'ADDED' })
        ),
        ...input.movedVerticals.map(
            (vertical): CoverageNotice => ({
                vertical,
                sourceType: 'SUBSCRIPTION',
                change: 'REMOVED'
            })
        )
    ];
    for (const event of events) {
        const key = `${event.sourceType}|${event.vertical}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const vertical = VerticalEnumSchema.safeParse(event.vertical);
        if (!vertical.success) {
            logger.error(
                { vertical: event.vertical },
                'Permanent grant coverage notice has invalid vertical'
            );
            continue;
        }
        try {
            await input.coverageNotices.emitCoverageChanged({
                userId: input.beneficiaryUserId,
                vertical: vertical.data,
                sourceType: event.sourceType,
                change: event.change
            });
        } catch (error) {
            logger.error(
                { vertical: event.vertical, error },
                'Permanent grant coverage notice failed after commit'
            );
        }
    }
}
