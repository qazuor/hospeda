import type { DrizzleClient, SelectSubscription } from '@repo/db';
import {
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    plans,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject';
import { resolvePlanDisplayName } from '../plan-display-name';

const logger = createLogger('attempt-not-completed-notice');

/** Template identifier of the notice for an attempt the provider cancelled (S41, HOS-4525). */
export const ATTEMPT_NOT_COMPLETED_TEMPLATE = 'billing.attempt-not-completed';

/**
 * Enqueues, once per subscription and in the transition's transaction, the mail that tells the
 * person their signup or plan change could not be completed.
 *
 * @param input.tx - The transaction that closes the row
 * @param input.subscription - The closed row; one that succeeds another is a plan change
 */
export async function enqueueAttemptNotCompletedNotice(input: {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription;
}): Promise<void> {
    const { tx, subscription } = input;
    if (subscription.class === 'ACUERDO') {
        const notice = await readAgreementNoticeSubject({
            tx,
            payerSubscriptionId: subscription.id
        });
        if (!notice) {
            // The close must not be held back by a mail nobody can receive.
            logger.warn({ subscriptionId: subscription.id }, 'No recipient for the closed attempt');
            return;
        }
        await emailOutboxModel.enqueue(
            {
                recipientUserId: notice.recipient.userId,
                recipientEmail: notice.recipient.email,
                template: ATTEMPT_NOT_COMPLETED_TEMPLATE,
                payload: {
                    subscriptionId: subscription.id,
                    attempt: 'AGREEMENT',
                    locale: notice.locale,
                    ...notice.subject
                },
                dedupKey: buildEmailDedupKey({
                    recipient: notice.recipient.userId,
                    template: ATTEMPT_NOT_COMPLETED_TEMPLATE,
                    occurrence: buildEventOccurrence({ eventId: subscription.id })
                })
            },
            tx
        );
        return;
    }
    const [userRow] = subscription.userId
        ? await tx
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, subscription.userId))
              .limit(1)
        : [];
    if (!subscription.userId || !userRow?.email) {
        logger.warn({ subscriptionId: subscription.id }, 'No user found for the closed attempt');
        return;
    }
    const [plan] = subscription.planVersionId
        ? await tx
              .select({ slug: plans.slug, name: plans.name })
              .from(planVersions)
              .innerJoin(plans, eq(plans.id, planVersions.planId))
              .where(eq(planVersions.id, subscription.planVersionId))
              .limit(1)
        : [];
    const [predecessor] = subscription.succeedsId
        ? await tx
              .select({ status: subscriptions.status })
              .from(subscriptions)
              .where(eq(subscriptions.id, subscription.succeedsId))
              .limit(1)
        : [];
    // Typed here because the outbox payload accepts any value, a forgotten `await` included.
    const planName: string | null = plan
        ? await resolvePlanDisplayName({ vertical: subscription.vertical, plan })
        : null;
    const template = ATTEMPT_NOT_COMPLETED_TEMPLATE;
    await emailOutboxModel.enqueue(
        {
            recipientUserId: subscription.userId,
            recipientEmail: userRow.email,
            template,
            payload: {
                subscriptionId: subscription.id,
                vertical: subscription.vertical,
                planName,
                // A suspended plan gives no service, so the mail must not say it «continues».
                attempt: subscription.succeedsId
                    ? predecessor?.status === 'SUSPENDED'
                        ? 'PLAN_CHANGE_SUSPENDED'
                        : 'PLAN_CHANGE'
                    : 'SIGNUP'
            },
            dedupKey: buildEmailDedupKey({
                recipient: subscription.userId,
                template,
                occurrence: buildEventOccurrence({ eventId: subscription.id })
            })
        },
        tx
    );
}
