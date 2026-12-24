/**
 * Mails of the claim flow (HOS-354 §6.7).
 *
 * @module services/account-claim/account-claim-notices
 */

import {
    accountAccessGrantModel,
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    getDb,
    partnerApplicationModel
} from '@repo/db';
import { apiLogger } from '../../utils/logger';

/** Outbox template: the claim link, for the customer. */
export const ACCOUNT_CLAIM_INVITE_TEMPLATE = 'account.claim-invite';
/** Outbox template: what the operator must know about an account they created. */
export const ACCOUNT_CLAIM_OPERATOR_TEMPLATE = 'account.claim-operator';

/** What an operator is told. */
export type ClaimOperatorNotice = 'PUBLISH_FAILED' | 'EXPIRING';

const enqueue = async (input: {
    readonly recipient: { readonly id: string; readonly email: string };
    readonly template: string;
    readonly eventId: string;
    readonly payload: Readonly<Record<string, unknown>>;
}): Promise<void> => {
    const { recipient, template, eventId, payload } = input;
    const locale = await partnerApplicationModel.readAccountLocaleByEmail({
        tx: getDb(),
        email: recipient.email
    });
    await emailOutboxModel.enqueue({
        recipientUserId: recipient.id,
        recipientEmail: recipient.email,
        template,
        payload: { ...payload, locale },
        dedupKey: buildEmailDedupKey({
            recipient: recipient.id,
            template,
            occurrence: buildEventOccurrence({ eventId })
        })
    });
};

/**
 * Queues the claim link. It throws: an invite nobody receives must not look sent.
 *
 * @param input.inviteId - The queue stores the id; the renderer derives the link from it.
 */
export async function sendClaimInviteMail(input: {
    readonly account: {
        readonly id: string;
        readonly email: string;
        readonly displayName: string | null;
    };
    readonly inviteId: string;
    readonly expiresAt: Date;
    readonly listingNames: readonly string[];
    readonly reminder: boolean;
}): Promise<void> {
    const { account, inviteId, expiresAt, listingNames, reminder } = input;
    await enqueue({
        recipient: account,
        template: ACCOUNT_CLAIM_INVITE_TEMPLATE,
        eventId: inviteId,
        payload: {
            inviteId,
            name: account.displayName,
            expiresAt: expiresAt.toISOString(),
            listingNames,
            reminder
        }
    });
}

/** Tells an operator about an account they created. Never throws. */
export async function notifyClaimOperator(input: {
    readonly operatorId: string;
    readonly accountId: string;
    readonly kind: ClaimOperatorNotice;
    readonly listingNames: readonly string[];
}): Promise<void> {
    const { operatorId, accountId, kind, listingNames } = input;
    try {
        const [operator, account] = await Promise.all([
            accountAccessGrantModel.findAccountById({ id: operatorId }),
            accountAccessGrantModel.findAccountById({ id: accountId })
        ]);
        if (!operator || operator.deletedAt || !account) return;
        await enqueue({
            recipient: operator,
            template: ACCOUNT_CLAIM_OPERATOR_TEMPLATE,
            eventId: `${accountId}:${kind}`,
            payload: { kind, accountEmail: account.email, listingNames }
        });
    } catch (error) {
        apiLogger.error(
            { accountId, kind, error: error instanceof Error ? error.message : String(error) },
            '[account-claim] Could not enqueue an operator notice'
        );
    }
}
