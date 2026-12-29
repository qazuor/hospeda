/**
 * The mail that tells the account holder their agreement was authorized from its payment link
 * (HOS-3372, AC-4.8). Anybody holding the link can pay, so the holder of the account is told.
 */
import {
    agreementLinks,
    and,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    eq,
    isNotNull
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { getLocalDateString, MARKET_TIMEZONE } from '@repo/utils';
import { readAgreementNoticeSubject } from './agreement-notice-subject.ts';

const logger = createLogger('agreement-link-used-notice');

/** Template of the "authorized from your payment link" mail. */
export const AGREEMENT_LINK_USED_TEMPLATE = 'billing.agreement-link-used';

/**
 * Queues the mail, inside the activating transaction, when a link of the version recorded the
 * activated payer. Revoked links count: the activation revokes them. A MANUAL link is never
 * consumed, so it never queues. It goes to the account email, in the account's language, and
 * says nothing about who paid.
 *
 * @param input.tx - The activating transaction
 * @param input.versionId - The activated version, also what drops a repeated mail
 * @param input.payerSubscriptionId - The activated `ACUERDO` payer
 * @param input.now - The activation instant, printed as its market-local day
 */
export async function enqueueAgreementLinkUsed(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly payerSubscriptionId: string;
    readonly now: Date;
}): Promise<void> {
    const { tx, versionId, payerSubscriptionId, now } = input;
    const [used] = await tx
        .select({ id: agreementLinks.id })
        .from(agreementLinks)
        .where(
            and(
                eq(agreementLinks.agreementVersionId, versionId),
                isNotNull(agreementLinks.consumedAt),
                eq(agreementLinks.consumedSubscriptionId, payerSubscriptionId)
            )
        )
        .limit(1);
    if (!used) return;
    const notice = await readAgreementNoticeSubject({ tx, payerSubscriptionId });
    if (!notice) {
        logger.warn({ payerSubscriptionId }, 'Agreement link was used and nobody can be told');
        return;
    }
    await emailOutboxModel.enqueue(
        {
            recipientUserId: notice.recipient.userId,
            recipientEmail: notice.recipient.email,
            template: AGREEMENT_LINK_USED_TEMPLATE,
            payload: {
                subscriptionId: payerSubscriptionId,
                locale: notice.locale,
                ...notice.subject,
                authorizedOn: getLocalDateString({ instant: now, timeZone: MARKET_TIMEZONE })
            },
            dedupKey: buildEmailDedupKey({
                recipient: notice.recipient.userId,
                template: AGREEMENT_LINK_USED_TEMPLATE,
                occurrence: buildEventOccurrence({ eventId: versionId })
            })
        },
        tx
    );
}
