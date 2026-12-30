/**
 * S12's second event (AC:B8a:7, TRANS:B:S12, DEC-SUB-020 📌1): a chargeback ends a
 * scheduled principal now. S31 cuts a live successor before orphanhood. S18 does not run:
 * an abandoned successor must not close the succession as a normal service end would.
 * This event writes `service_ends_at = now` because retention reads that column to decide
 * whether service remains live; the scheduled date no longer describes this row.
 *
 * On a CARD agreement payer it ends the payer, its children and the agreement in one transaction
 * (S50, AG4: `CHARGEBACK`). A payer has no successor and no add-on, so S31, orphanhood and S32
 * have nothing to do. Like the principal, it emits no analytics fact of the subscription.
 */
import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    eq,
    getDb,
    payments,
    providerLinks,
    subscriptions,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { ServiceErrorCode } from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import {
    cancelAddonComplementsAtProvider,
    emitAddonCoverageRemoved,
    runOrphanhood
} from '../addon/addon-instance-a5';
import type { AddonOrphanhoodPorts } from '../addon/addon-orphanhood-ports';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject.ts';
import { lockAgreementScopeForPayer } from '../agreement/agreement-scope-lock.ts';
import { emitAgreementCoverageChanges } from '../agreement/emit-agreement-coverage-changes.ts';
import { propagatePayerTransition } from '../agreement/propagate-payer-transition.ts';
import { recordCoverageLossForRow } from '../coverage/coverage-loss';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports';
import { cancelOurAuthorization } from '../reconciliation/cancel-our-authorization';
import { BEFORE_CANCEL_TEMPLATE_BY_KIND } from './before-cancel-notice-kinds';
import { pauseComplementsS32 } from './complement-pause-s32';
import type { ComplementPolicyPorts } from './complement-ports';
import { emitServiceEndRemoved } from './service-end-s12';
import type { BeforeCancelNotice } from './start-subscription.service';
import type {
    CancellationSeenAnnotator,
    ScheduledChangeApplier
} from './subscription-billing-ports';
import { completeSuccessorCut } from './successor-cut-after-commit';
import type { SuccessorCutResult, SuccessorCutter } from './successor-cutter';

const logger = createLogger('service-end-s12-chargeback');
const inputSchema = z.strictObject({
    subscriptionId: z.uuid(),
    paymentId: z.uuid(),
    now: z.date()
});

/** Input for the chargeback event of S12. */
export interface S12ChargebackInput {
    readonly subscriptionId: string;
    readonly paymentId: string;
    readonly now: Date;
}

/** Transactional and after-commit dependencies of chargeback S12. */
export interface S12ChargebackPorts {
    readonly successorCutter: SuccessorCutter;
    readonly orphanhood: AddonOrphanhoodPorts;
    readonly clock: Clock;
    readonly provider: PaymentProvider;
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly coverageNotices?: CoverageNotices;
    readonly billingFacts?: BillingFactSink;
    readonly scheduledChangeApplier?: ScheduledChangeApplier;
    readonly complements?: ComplementPolicyPorts;
    readonly cancellationSeen?: CancellationSeenAnnotator;
    readonly db?: DrizzleClient;
}

/** The one S12 write, or the state that prevented it. */
export type S12ChargebackResult =
    | {
          readonly outcome: 'CANCELLED';
          readonly subscriptionId: string;
          readonly successorCut: SuccessorCutResult['outcome'];
          readonly cancelledAddons: number;
          readonly mailEnqueued: boolean;
      }
    | {
          readonly outcome: 'NOT_APPLICABLE' | 'ALREADY_CANCELLED';
          readonly subscriptionId: string;
      };

async function enqueueChargebackMail(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly paymentId: string;
    readonly userId: string;
    /** Who lost the service: one vertical, or the lines of an agreement. */
    readonly subject: Readonly<Record<string, unknown>>;
}): Promise<boolean> {
    const [recipient] = await input.tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
    if (!recipient?.email) {
        logger.error({ subscriptionId: input.subscriptionId }, 'No recipient for chargeback S12');
        return false;
    }
    const [payment] = await input.tx
        .select({ amount: payments.amount, currency: payments.currency, factAt: payments.factAt })
        .from(payments)
        .where(
            and(eq(payments.id, input.paymentId), eq(payments.subscriptionId, input.subscriptionId))
        )
        .limit(1);
    if (!payment)
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            'Chargeback payment missing',
            undefined,
            'S12_CHARGEBACK_PAYMENT_MISSING'
        );
    const template = BEFORE_CANCEL_TEMPLATE_BY_KIND.CHARGEBACK_SUSPENSION;
    await emailOutboxModel.enqueue(
        {
            recipientUserId: input.userId,
            recipientEmail: recipient.email,
            template,
            payload: {
                subscriptionId: input.subscriptionId,
                ...input.subject,
                paymentMethod: 'CARD',
                chargedBackPayment: {
                    amountMinor: payment.amount,
                    currency: payment.currency,
                    chargedOn: getLocalDateString({
                        instant: payment.factAt,
                        timeZone: 'Etc/GMT+4'
                    })
                },
                courtesyEnded: false,
                origin: 'CANCEL_SCHEDULED'
            },
            dedupKey: buildEmailDedupKey({
                recipient: input.userId,
                template,
                occurrence: buildEventOccurrence({ eventId: input.paymentId })
            })
        },
        input.tx
    );
    return true;
}

/** The payer's half of the mail: what each line lost, without a vertical of its own. */
async function agreementMailSubject(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<Readonly<Record<string, unknown>> | null> {
    const notice = await readAgreementNoticeSubject(input);
    if (!notice) return null;
    const { agreement, accountUnclaimed } = notice.subject;
    return {
        locale: notice.locale,
        accountUnclaimed,
        agreement: {
            tradeName: agreement.tradeName,
            lines: agreement.lines.map(({ vertical, planName }) => ({
                vertical,
                planName,
                touristVipLost: false,
                oneTimeAddons: []
            }))
        }
    };
}

/**
 * The agreement branch of S12 by a chargeback. The agreement is locked before its payer, so a
 * concurrent end waits and then finds the payer `CANCELLED`.
 *
 * @returns The result, or `null` when the row is not an agreement payer (nothing was read further)
 */
async function applyS12ByChargebackOnPayer(
    input: S12ChargebackInput,
    ports: S12ChargebackPorts
): Promise<S12ChargebackResult | null> {
    const { subscriptionId, paymentId, now } = input;
    const committed = await (ports.db ?? getDb()).transaction(async (tx) => {
        const scopeLock = await lockAgreementScopeForPayer({
            tx,
            payerSubscriptionId: subscriptionId
        });
        if (!scopeLock) return null;
        const [payer] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, subscriptionId))
            .limit(1)
            .for('update');
        if (payer?.status === 'CANCELLED')
            return { outcome: 'ALREADY_CANCELLED' as const, subscriptionId };
        // Only a card charge can be disputed: a MANUAL payer never reaches this end.
        if (payer?.status !== 'CANCEL_SCHEDULED' || payer.paymentMethod !== 'CARD')
            return { outcome: 'NOT_APPLICABLE' as const, subscriptionId };
        if (!payer.userId)
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Agreement payer has no subject',
                undefined,
                'S12_CHARGEBACK_WITHOUT_SUBJECT'
            );
        const [written] = await tx
            .update(subscriptions)
            .set({
                status: 'CANCELLED',
                serviceEndsAt: now,
                graceStartedAt: null,
                graceEndsAt: null,
                updatedAt: now
            })
            .where(
                and(
                    eq(subscriptions.id, subscriptionId),
                    eq(subscriptions.status, 'CANCEL_SCHEDULED')
                )
            )
            .returning({ id: subscriptions.id });
        if (!written)
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Agreement payer left CANCEL_SCHEDULED under lock',
                undefined,
                'S12_STATE_CHANGED'
            );
        const { changedVerticals } = await propagatePayerTransition({
            tx,
            payerSubscriptionId: subscriptionId,
            payerPreviousStatus: 'CANCEL_SCHEDULED',
            transition: { kind: 'CANCELLED', cause: 'CHARGEBACK', scopeLock },
            now,
            onMismatch: 'MARK'
        });
        const subject = await agreementMailSubject({ tx, payerSubscriptionId: subscriptionId });
        const mailEnqueued = subject
            ? await enqueueChargebackMail({
                  tx,
                  subscriptionId,
                  paymentId,
                  userId: payer.userId,
                  subject
              })
            : false;
        const [link] = await tx
            .select({ authorizationId: providerLinks.providerId })
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, subscriptionId))
            .limit(1);
        return {
            outcome: 'CANCELLED' as const,
            userId: payer.userId,
            changedVerticals,
            mailEnqueued,
            authorizationId: link?.authorizationId ?? null
        };
    });
    if (committed?.outcome !== 'CANCELLED') return committed;
    await emitAgreementCoverageChanges(
        { userId: committed.userId, verticals: committed.changedVerticals },
        ports.coverageNotices
    );
    // S11 already decided this cancellation and the sweep retries it. It is only sent again here
    // when its first attempt did not land; an authorization already cancelled is just re-read.
    if (committed.authorizationId)
        try {
            await cancelOurAuthorization(
                {
                    subscriptionId,
                    userId: committed.userId,
                    authorizationId: committed.authorizationId,
                    kind: 'SCHEDULED_CANCELLATION'
                },
                ports
            );
        } catch (error) {
            logger.error(
                { subscriptionId, error },
                'Agreement authorization could not be cancelled after chargeback S12'
            );
        }
    return {
        outcome: 'CANCELLED',
        subscriptionId,
        successorCut: 'NO_LIVE_SUCCESSOR',
        cancelledAddons: 0,
        mailEnqueued: committed.mailEnqueued
    };
}

/** Ends a scheduled principal or agreement payer immediately after its credited payment was reread as charged back. */
export async function applyS12ByChargeback(
    input: S12ChargebackInput,
    ports: S12ChargebackPorts
): Promise<S12ChargebackResult> {
    const parsed = inputSchema.parse(input);
    const { subscriptionId, paymentId, now } = parsed;
    const payer = await applyS12ByChargebackOnPayer(parsed, ports);
    if (payer) return payer;
    const committed = await (ports.db ?? getDb()).transaction(async (tx) => {
        const [row] = await tx
            .select({
                class: subscriptions.class,
                status: subscriptions.status,
                userId: subscriptions.userId,
                vertical: subscriptions.vertical
            })
            .from(subscriptions)
            .where(eq(subscriptions.id, subscriptionId))
            .limit(1)
            .for('update');
        if (!row)
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'Subscription missing',
                undefined,
                'S12_CHARGEBACK_SUBSCRIPTION_MISSING'
            );
        if (row.class !== 'PRINCIPAL')
            return { outcome: 'NOT_APPLICABLE' as const, subscriptionId };
        if (row.status === 'CANCELLED')
            return { outcome: 'ALREADY_CANCELLED' as const, subscriptionId };
        if (row.status !== 'CANCEL_SCHEDULED')
            return { outcome: 'NOT_APPLICABLE' as const, subscriptionId };
        if (!row.userId || !row.vertical)
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Principal has no subject',
                undefined,
                'S12_CHARGEBACK_WITHOUT_SUBJECT'
            );
        const [written] = await tx
            .update(subscriptions)
            .set({
                status: 'CANCELLED',
                serviceEndsAt: now,
                graceStartedAt: null,
                graceEndsAt: null,
                updatedAt: now
            })
            .where(
                and(
                    eq(subscriptions.id, subscriptionId),
                    eq(subscriptions.status, 'CANCEL_SCHEDULED')
                )
            )
            .returning({ id: subscriptions.id });
        if (!written)
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Subscription left CANCEL_SCHEDULED under lock',
                undefined,
                'S12_STATE_CHANGED'
            );
        const cut = await ports.successorCutter.cutSuccessor({
            predecessorSubscriptionId: subscriptionId,
            tx
        });
        await recordCoverageLossForRow({
            tx,
            row: { class: row.class, userId: row.userId, vertical: row.vertical },
            now,
            clock: ports.clock
        });
        const { cancelled } = await runOrphanhood({ tx, subscriptionId, now }, ports.orphanhood);
        const mailEnqueued = await enqueueChargebackMail({
            tx,
            subscriptionId,
            paymentId,
            userId: row.userId,
            subject: { vertical: row.vertical, touristVipLost: false, oneTimeAddons: [] }
        });
        return {
            outcome: 'CANCELLED' as const,
            subscriptionId,
            userId: row.userId,
            vertical: row.vertical,
            cut,
            cancelled,
            mailEnqueued
        };
    });
    if (committed.outcome !== 'CANCELLED') return committed;
    try {
        await completeSuccessorCut(committed.cut, ports);
    } catch (error) {
        logger.error({ subscriptionId, error }, 'S31 completion failed after chargeback S12');
    }
    try {
        const coverageNotices = ports.coverageNotices ?? unwiredCoverageNotices;
        await emitServiceEndRemoved({
            ended: [committed],
            coverageNotices: {
                emitCoverageChanged: (event) => coverageNotices.emitCoverageChanged(event)
            }
        });
    } catch (error) {
        logger.error({ subscriptionId, error }, 'Coverage notice failed after chargeback S12');
    }
    let addonProviderRan = false;
    const addonProviderHalf = async () => {
        addonProviderRan = true;
        try {
            await cancelAddonComplementsAtProvider({ cancelled: committed.cancelled }, ports);
        } catch (error) {
            logger.error(
                { subscriptionId, error },
                'Addon provider cancellation failed after chargeback S12'
            );
        }
    };
    // HOS-1883: notices, then the provider half, then analytics; the provider half still runs
    // if the notices throw before reaching it.
    try {
        await emitAddonCoverageRemoved({
            cancelled: committed.cancelled,
            coverageNotices: ports.coverageNotices ?? unwiredCoverageNotices,
            end: {
                path: 'ORPHANED',
                actorKind: 'SYSTEM',
                billingFacts: ports.billingFacts,
                listing: ports.orphanhood.listing
            },
            beforeFacts: addonProviderHalf
        });
    } catch (error) {
        logger.error(
            { subscriptionId, error },
            'Addon coverage notice failed after chargeback S12'
        );
    }
    if (!addonProviderRan) await addonProviderHalf();
    if (ports.complements) {
        try {
            await pauseComplementsS32(
                { principalSubscriptionId: subscriptionId, trigger: 'PRINCIPAL_LEFT_LIVE_ROWS' },
                { provider: ports.provider, clock: ports.clock, policy: ports.complements }
            );
        } catch (error) {
            logger.error({ subscriptionId, error }, 'S32 failed after chargeback S12');
        }
    }
    return {
        outcome: 'CANCELLED',
        subscriptionId,
        successorCut: committed.cut.outcome,
        cancelledAddons: committed.cancelled.length,
        mailEnqueued: committed.mailEnqueued
    };
}
