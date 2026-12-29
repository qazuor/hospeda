import {
    agreementModel,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { getLocalDateString, MARKET_TIMEZONE } from '@repo/utils';
import { readAgreementNoticeRecipient } from './agreement-notice-recipient.ts';

const logger = createLogger('agreement-price-decreased-notice');

/** Template of the mail that tells the customer their agreement costs less. */
export const AGREEMENT_PRICE_DECREASED_TEMPLATE = 'billing.agreement-price-decreased';

/**
 * Enqueues the price decrease mail in the transaction that puts the version in force (AC-8.1).
 *
 * The `DECREASE` version is the occurrence: publishing it, `apply`, `abandon` and the daily check
 * can each promote the same one, and the customer still gets one mail.
 *
 * NOT WIRED YET: nothing calls it, so no customer gets this mail. The leaves that put a decrease
 * in force connect it: A4.5 and A4b.21.
 *
 * @param input.tx - The transaction that promotes the version
 * @param input.agreementId - The agreement
 * @param input.versionId - The `DECREASE` version that takes effect
 * @param input.oldAmountMinor - The amount until now, in centavos
 * @param input.newAmountMinor - The amount of the version, in centavos
 * @param input.fromChargeAt - The first charge with the new amount: for CARD, the date of the
 *   provider read that confirmed it, else the payer's `next_charge_at`; for MANUAL, the latter.
 *   `null` makes the mail say «from your next charge»
 * @returns Whether a row was written; `false` when that version was already told or the customer
 *   has no email
 * @throws When the version does not belong to the agreement
 */
export async function enqueueAgreementPriceDecreasedNotice(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
    readonly oldAmountMinor: number;
    readonly newAmountMinor: number;
    readonly fromChargeAt: Date | null;
}): Promise<{ readonly enqueued: boolean }> {
    const { tx, agreementId, versionId, oldAmountMinor, newAmountMinor, fromChargeAt } = input;
    const terms = await agreementModel.findVersionWithLines({ versionId, tx });
    if (terms?.agreement.id !== agreementId)
        throw new Error('Price decrease version does not belong to the agreement');
    const recipient = await readAgreementNoticeRecipient({ tx, agreementId });
    if (!recipient) {
        logger.warn({ agreementId, versionId }, 'Agreement price decrease has nobody to notify');
        return { enqueued: false };
    }
    const { userId, email, locale, accountUnclaimed } = recipient;
    const { enqueued } = await emailOutboxModel.enqueue(
        {
            recipientUserId: userId,
            recipientEmail: email,
            template: AGREEMENT_PRICE_DECREASED_TEMPLATE,
            payload: {
                agreementId,
                locale,
                agreement: {
                    tradeName: terms.agreement.tradeName,
                    lines: terms.lines.map(({ vertical, planName }) => ({ vertical, planName }))
                },
                accountUnclaimed,
                oldAmountMinor,
                newAmountMinor,
                fromChargeOn: fromChargeAt
                    ? getLocalDateString({ instant: fromChargeAt, timeZone: MARKET_TIMEZONE })
                    : null
            },
            dedupKey: buildEmailDedupKey({
                recipient: userId,
                template: AGREEMENT_PRICE_DECREASED_TEMPLATE,
                occurrence: buildEventOccurrence({ eventId: versionId })
            })
        },
        tx
    );
    return { enqueued };
}
