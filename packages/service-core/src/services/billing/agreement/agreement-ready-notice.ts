/**
 * The `billing.agreement-ready` mail (HOS-4547, AC-21.4): an offer that had activation blockers
 * became free. It is written in the transaction that observes the release, once per version and
 * recipient through the outbox's own dedup key, with or without recorded interest.
 *
 * @module services/billing/agreement/agreement-ready-notice
 */
import {
    type agreementModel,
    and,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    eq,
    getDb,
    gt,
    inArray,
    lte,
    permanentGrants,
    permanentGrantVerticals,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { readAgreementNoticeRecipient } from './agreement-notice-recipient.ts';
import { isAgreementDeadlinePassed } from './agreement-response-window.ts';
import { readOfferedVersion } from './read-offered-version.ts';

const logger = createLogger('agreement-ready-notice');

/** Template of the "you can now activate your agreement" mail. */
export const AGREEMENT_READY_TEMPLATE = 'billing.agreement-ready';

/** The offered version with its agreement, lines and items. */
type OfferTerms = NonNullable<Awaited<ReturnType<typeof agreementModel.findVersionWithLines>>>;

/**
 * A MANUAL customer can only activate by paying an installment that is open: none when nothing
 * was issued yet, and none once the issued one lapsed (it is never recreated).
 */
async function hasOpenFirstInstallment(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly now: Date;
}): Promise<boolean> {
    const [payer] = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, input.versionId),
                eq(subscriptions.class, 'ACUERDO'),
                eq(subscriptions.status, 'PENDING_AUTHORIZATION'),
                gt(subscriptions.authorizationWindowEndsAt, input.now)
            )
        )
        .limit(1);
    return payer !== undefined;
}

/**
 * Whether the customer really had a title over these verticals whose service already ended: a
 * plan cancelled with a past end of service, or a revoked permanent grant (AC-21.5).
 */
async function hasEndedTitle(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly verticals: readonly string[];
    readonly now: Date;
}): Promise<boolean> {
    const { tx, userId, now } = input;
    const verticals = [...input.verticals];
    if (verticals.length === 0) return false;
    const [plan] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, userId),
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.status, 'CANCELLED'),
                inArray(subscriptions.vertical, verticals),
                lte(subscriptions.serviceEndsAt, now)
            )
        )
        .limit(1);
    if (plan) return true;
    const [grant] = await tx
        .select({ id: permanentGrants.id })
        .from(permanentGrants)
        .innerJoin(
            permanentGrantVerticals,
            eq(permanentGrantVerticals.permanentGrantId, permanentGrants.id)
        )
        .where(
            and(
                eq(permanentGrants.beneficiaryUserId, userId),
                inArray(permanentGrantVerticals.vertical, verticals),
                lte(permanentGrants.revokedAt, now)
            )
        )
        .limit(1);
    return grant !== undefined;
}

/**
 * Queues the readiness mail of one offered version, unless it was already queued or the customer
 * has no way to activate it (a MANUAL offer without an open first installment).
 *
 * @param input.tx - The transaction that observed the release, under the customer lock
 * @param input.terms - The offered version
 * @param input.now - The instant of the release
 */
export async function enqueueAgreementReady(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferTerms;
    readonly now: Date;
}): Promise<void> {
    const { tx, terms, now } = input;
    const agreementId = terms.agreement.id;
    const versionId = terms.version.id;
    if (
        terms.version.paymentMethod === 'MANUAL' &&
        !(await hasOpenFirstInstallment({ tx, versionId, now }))
    )
        return;
    const recipient = await readAgreementNoticeRecipient({ tx, agreementId });
    if (!recipient) {
        logger.warn({ agreementId, versionId }, 'Agreement is ready and nobody can be told');
        return;
    }
    await emailOutboxModel.enqueue(
        {
            recipientUserId: recipient.userId,
            recipientEmail: recipient.email,
            template: AGREEMENT_READY_TEMPLATE,
            payload: {
                agreementId,
                versionId,
                tradeName: terms.agreement.tradeName,
                locale: recipient.locale,
                accountUnclaimed: recipient.accountUnclaimed,
                previousTitleEnded: await hasEndedTitle({
                    tx,
                    userId: terms.agreement.customerUserId,
                    verticals: terms.lines.map(({ vertical }) => vertical),
                    now
                })
            },
            dedupKey: buildEmailDedupKey({
                recipient: recipient.userId,
                template: AGREEMENT_READY_TEMPLATE,
                occurrence: buildEventOccurrence({ eventId: versionId })
            })
        },
        tx
    );
}

/**
 * Whether a queued readiness mail still says something true, asked right before it is sent: the
 * version is still the offered one and its deadline has not passed. A replaced, withdrawn,
 * expired or already activated version is not announced.
 *
 * @param input.payload - The queued row's payload
 * @param input.now - The instant of the send
 */
export async function isAgreementReadyNoticeCurrent(input: {
    readonly payload: unknown;
    readonly now: Date;
    readonly db?: DrizzleClient;
}): Promise<boolean> {
    const { payload, now } = input;
    const { agreementId, versionId } = (payload ?? {}) as Record<string, unknown>;
    // A malformed row is the renderer's to refuse, loudly.
    if (typeof agreementId !== 'string' || typeof versionId !== 'string') return true;
    const tx = input.db ?? getDb();
    const { offered } = await readOfferedVersion({ tx, agreementId });
    if (offered?.id !== versionId) return false;
    return !(await isAgreementDeadlinePassed({ tx, versionId, now }));
}
