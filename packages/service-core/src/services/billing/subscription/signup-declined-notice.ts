import type { DrizzleClient, SelectSubscription } from '@repo/db';
import {
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    plans,
    planVersions,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject';
import { resolvePlanDisplayName } from '../plan-display-name';

const logger = createLogger('signup-declined-notice');

/** Template identifier for the declined-signup notice. */
export const SIGNUP_DECLINED_TEMPLATE = 'billing.signup-declined';

export interface EnqueueSignupDeclinedInput {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription;
    readonly declineReason: string | null;
    readonly successionPredecessor: boolean;
}

/**
 * Reads the display name of the plan the signup tried to buy, through the subscription's plan
 * version. Null when the row carries no plan version (the mail then names only the vertical).
 */
async function readAttemptPlanName(input: {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription;
}): Promise<string | null> {
    const { tx, subscription } = input;
    if (!subscription.planVersionId) return null;
    const [plan] = await tx
        .select({ slug: plans.slug, name: plans.name })
        .from(planVersions)
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(eq(planVersions.id, subscription.planVersionId))
        .limit(1);
    if (!plan) return null;
    return resolvePlanDisplayName({ vertical: subscription.vertical, plan });
}

/**
 * Enqueues S16's declined-signup facts once per subscription, including whether
 * it was a succession predecessor; the renderer maps the raw provider detail. An agreement payer
 * names its trade name and lines instead of a vertical and a plan (HOS-3555).
 */
export async function enqueueSignupDeclinedNotice(
    input: EnqueueSignupDeclinedInput
): Promise<void> {
    const { tx, subscription, declineReason, successionPredecessor } = input;
    const notice = await readSignupDeclinedSubject({ tx, subscription });
    if (!notice) {
        logger.warn({ subscriptionId: subscription.id }, 'No user found for declined subscription');
        return;
    }
    const template = SIGNUP_DECLINED_TEMPLATE;
    await emailOutboxModel.enqueue(
        {
            recipientUserId: notice.userId,
            recipientEmail: notice.email,
            template,
            payload: {
                subscriptionId: subscription.id,
                ...notice.subject,
                declineReason,
                successionPredecessor
            },
            dedupKey: buildEmailDedupKey({
                recipient: notice.userId,
                template,
                occurrence: buildEventOccurrence({ eventId: subscription.id })
            })
        },
        tx
    );
}

/** Who the notice goes to and what it names: one plan, or the lines of an agreement. */
async function readSignupDeclinedSubject(input: {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription;
}): Promise<{
    readonly userId: string;
    readonly email: string;
    readonly subject: Readonly<Record<string, unknown>>;
} | null> {
    const { tx, subscription } = input;
    if (subscription.class === 'ACUERDO') {
        const agreement = await readAgreementNoticeSubject({
            tx,
            payerSubscriptionId: subscription.id
        });
        return (
            agreement && {
                ...agreement.recipient,
                subject: { locale: agreement.locale, ...agreement.subject }
            }
        );
    }
    const userId = subscription.userId ?? '';
    const [userRow] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
    if (!userRow?.email) return null;
    const planName = await readAttemptPlanName({ tx, subscription });
    return {
        userId,
        email: userRow.email,
        subject: { vertical: subscription.vertical, planName }
    };
}
