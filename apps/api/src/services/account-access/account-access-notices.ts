/**
 * Mails about access to a customer's account (HOS-354 §6.2). They never fail the operation
 * that caused them: the request and its decision are also on the accounts page.
 *
 * @module services/account-access/account-access-notices
 */

import {
    type AccountAccessGrantRow,
    accountAccessGrantModel,
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    getDb,
    listSuperAdminRecipients,
    partnerApplicationModel
} from '@repo/db';
import { apiLogger } from '../../utils/logger';

/** Outbox template: an operator asked for an account. */
export const ACCOUNT_ACCESS_REQUESTED_TEMPLATE = 'account.access-requested';
/** Outbox template: a manager answered. */
export const ACCOUNT_ACCESS_DECIDED_TEMPLATE = 'account.access-decided';

const enqueue = async (input: {
    readonly recipient: { readonly userId: string; readonly email: string };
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
        recipientUserId: recipient.userId,
        recipientEmail: recipient.email,
        template,
        payload: { ...payload, locale },
        dedupKey: buildEmailDedupKey({
            recipient: recipient.userId,
            template,
            occurrence: buildEventOccurrence({ eventId })
        })
    });
};

const logFailure = (error: unknown, grantId: string): void =>
    apiLogger.error(
        { grantId, error: error instanceof Error ? error.message : String(error) },
        '[account-access] Could not enqueue a notice'
    );

/** Tells every manager that somebody asked for an account. Never throws. */
export async function notifyAccessRequested(input: {
    readonly grant: AccountAccessGrantRow;
}): Promise<void> {
    const { grant } = input;
    try {
        const operator = await accountAccessGrantModel.findAccountById({
            id: grant.granteeUserId
        });
        if (!operator) return;
        for (const recipient of await listSuperAdminRecipients()) {
            await enqueue({
                recipient,
                template: ACCOUNT_ACCESS_REQUESTED_TEMPLATE,
                eventId: grant.id,
                payload: {
                    operatorName: operator.displayName ?? operator.email,
                    operatorEmail: operator.email,
                    accountEmail: grant.requestedEmail,
                    reason: grant.reason
                }
            });
        }
    } catch (error) {
        logFailure(error, grant.id);
    }
}

/** Tells the operator that they got an access, asked for or not, or that it was refused. Never throws. */
export async function notifyAccessDecided(input: {
    readonly grant: AccountAccessGrantRow;
}): Promise<void> {
    const { grant } = input;
    try {
        const operator = await accountAccessGrantModel.findAccountById({
            id: grant.granteeUserId
        });
        if (!operator) return;
        await enqueue({
            recipient: { userId: operator.id, email: operator.email },
            template: ACCOUNT_ACCESS_DECIDED_TEMPLATE,
            eventId: `${grant.id}:${grant.status}`,
            payload: {
                decision: grant.status === 'APPROVED' ? 'APPROVED' : 'REJECTED',
                accountEmail: grant.requestedEmail,
                expiresAt: grant.expiresAt?.toISOString() ?? null
            }
        });
    } catch (error) {
        logFailure(error, grant.id);
    }
}
