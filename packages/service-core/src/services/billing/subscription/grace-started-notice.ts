import type { DrizzleClient, SelectSubscription } from '@repo/db';
import {
    and,
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    subscriptions,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject.js';
import { readGraceNoticeScheduledChange } from './grace-notice-scheduled-change.js';
import { SUCCESSION_CHECKOUT_OPEN_STATUS } from './succession-in-progress.js';

const logger = createLogger('grace-started-notice');

/** Template identifier for the notice that starts a subscription grace period. */
export const GRACE_STARTED_TEMPLATE = 'billing.grace-started';

/** Input needed to enqueue the once-per-rejected-charge grace notice. */
export interface EnqueueGraceStartedNoticeInput {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription;
    readonly chargeId: string;
    readonly graceEndsAt: Date;
}

/** The grace-start notice of an agreement: one per payer, naming the agreement (AC-16.3). */
async function enqueueAgreementGraceStartedNotice(
    input: EnqueueGraceStartedNoticeInput
): Promise<void> {
    const { tx, subscription, chargeId, graceEndsAt } = input;
    const notice = await readAgreementNoticeSubject({ tx, payerSubscriptionId: subscription.id });
    if (!notice) {
        logger.warn({ subscriptionId: subscription.id }, 'No recipient for agreement grace notice');
        return;
    }
    await emailOutboxModel.enqueue(
        {
            recipientUserId: notice.recipient.userId,
            recipientEmail: notice.recipient.email,
            template: GRACE_STARTED_TEMPLATE,
            payload: {
                subscriptionId: subscription.id,
                graceEndsAt: graceEndsAt.toISOString(),
                locale: notice.locale,
                ...notice.subject
            },
            dedupKey: buildEmailDedupKey({
                recipient: notice.recipient.userId,
                template: GRACE_STARTED_TEMPLATE,
                occurrence: buildEventOccurrence({ eventId: chargeId })
            })
        },
        tx
    );
}

/** Enqueues the grace-start notice once per rejected charge when its user has an email. */
export async function enqueueGraceStartedNotice(
    input: EnqueueGraceStartedNoticeInput
): Promise<void> {
    if (input.subscription.class === 'ACUERDO') return enqueueAgreementGraceStartedNotice(input);
    const { tx, subscription, chargeId, graceEndsAt } = input;
    const userId = subscription.userId;
    const [userRow] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId ?? ''))
        .limit(1);

    if (!userId || !userRow?.email) {
        logger.warn({ subscriptionId: subscription.id }, 'No user email for grace-start notice');
        return;
    }

    const template = GRACE_STARTED_TEMPLATE;
    const successors = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.succeedsId, subscription.id),
                eq(subscriptions.status, SUCCESSION_CHECKOUT_OPEN_STATUS)
            )
        )
        .limit(1);
    const planChangePending = successors.length > 0;
    const scheduledChange = await readGraceNoticeScheduledChange({
        tx,
        subscriptionId: subscription.id,
        vertical: subscription.vertical
    });
    const dedupKey = buildEmailDedupKey({
        recipient: userId,
        template,
        occurrence: buildEventOccurrence({ eventId: chargeId })
    });
    await emailOutboxModel.enqueue(
        {
            recipientUserId: userId,
            recipientEmail: userRow.email,
            template,
            payload: {
                subscriptionId: subscription.id,
                vertical: subscription.vertical,
                graceEndsAt: graceEndsAt.toISOString(),
                ...(planChangePending ? { planChangePending: true } : {}),
                ...(scheduledChange ? { scheduledChange } : {})
            },
            dedupKey
        },
        tx
    );
}
