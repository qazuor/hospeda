import type { DrizzleClient } from '@repo/db';
import {
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutboxModel,
    eq,
    listSuperAdminRecipients,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { readAgreementNoticeSubject } from '../agreement/agreement-notice-subject.ts';
import { lastPayableDayBefore } from '../agreement/manual-agreement-calendar.ts';
import { readAgreementHowToPay } from '../agreement/read-agreement-how-to-pay.ts';

const logger = createLogger('manual-installment-unpaid-notice');

/** Outbox template for an unpaid manual installment. */
export const MANUAL_INSTALLMENT_UNPAID_TEMPLATE = 'billing.manual-installment-unpaid';

/** Injectable recipient reader for a manual installment notice. */
export interface ManualInstallmentNoticeRecipients {
    list(input?: {
        readonly tx?: DrizzleClient;
    }): Promise<readonly { userId: string; email: string }[]>;
}

/**
 * What the installment pays for: the vertical of a subscription, or the agreement of a payer,
 * which has no vertical and names the end of its term instead.
 */
export type ManualInstallmentNoticeSubject =
    | { readonly vertical: string; readonly agreementDueAt?: undefined }
    | {
          readonly vertical?: undefined;
          /** Exclusive end of the term to pay of an agreement payer. */
          readonly agreementDueAt: Date;
      };

/**
 * The part of the payload that says what is paid. An agreement that cannot be read throws, and so
 * does an agreement payer told without its due date: it has no vertical to name.
 */
async function subjectFactsOf(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly subject: ManualInstallmentNoticeSubject;
}): Promise<Record<string, unknown>> {
    const { tx, subscriptionId, subject } = input;
    if (subject.agreementDueAt === undefined) {
        const [row] = await tx
            .select({ class: subscriptions.class })
            .from(subscriptions)
            .where(eq(subscriptions.id, subscriptionId));
        if (row?.class === 'ACUERDO')
            throw new Error('Agreement installment notice needs its due date');
        return { vertical: subject.vertical };
    }
    const notice = await readAgreementNoticeSubject({ tx, payerSubscriptionId: subscriptionId });
    if (!notice) throw new Error('Agreement installment has no agreement to name');
    return {
        ...notice.subject,
        lastPayableDay: lastPayableDayBefore({ dueAt: subject.agreementDueAt }),
        howToPay: await readAgreementHowToPay({ tx })
    };
}

/**
 * Enqueues one notice per SUPER_ADMIN in the installment transaction. The installment of an
 * agreement names its trade name and lines instead of a vertical (HOS-3396).
 *
 * @param input - The installment and what it pays for
 * @param ports.recipients - Reader of the staff recipients
 * @returns How many recipients were notified
 * @throws For an agreement payer without `agreementDueAt`, or whose agreement cannot be read
 */
export async function enqueueManualInstallmentUnpaidNotice(
    input: {
        readonly tx: DrizzleClient;
        readonly manualPaymentId: string;
        readonly subscriptionId: string;
        readonly periodStart: Date;
        readonly openedAt: Date;
        readonly firstInstallment: boolean;
    } & ManualInstallmentNoticeSubject,
    ports: { readonly recipients?: ManualInstallmentNoticeRecipients } = {}
): Promise<{ enqueued: number }> {
    const subject = await subjectFactsOf({
        tx: input.tx,
        subscriptionId: input.subscriptionId,
        subject: input
    });
    const recipients = await (ports.recipients ?? { list: listSuperAdminRecipients }).list({
        tx: input.tx
    });
    if (recipients.length === 0) {
        logger.warn(
            { manualPaymentId: input.manualPaymentId },
            'No SUPER_ADMIN recipients for manual installment notice'
        );
        return { enqueued: 0 };
    }
    for (const recipient of recipients) {
        const template = MANUAL_INSTALLMENT_UNPAID_TEMPLATE;
        await emailOutboxModel.enqueue(
            {
                recipientUserId: recipient.userId,
                recipientEmail: recipient.email,
                template,
                payload: {
                    manualPaymentId: input.manualPaymentId,
                    subscriptionId: input.subscriptionId,
                    ...subject,
                    periodStart: input.periodStart.toISOString(),
                    openedAt: input.openedAt.toISOString(),
                    firstInstallment: input.firstInstallment
                },
                dedupKey: buildEmailDedupKey({
                    recipient: recipient.userId,
                    template,
                    occurrence: buildEventOccurrence({ eventId: input.manualPaymentId })
                })
            },
            input.tx
        );
    }
    return { enqueued: recipients.length };
}
