import type { SelectSubscription } from '@repo/db';
import { VerticalEnumSchema } from '@repo/schemas';
import { type AgreementFactLines, isAgreementChild } from './agreement-facts.js';
import type { BillingFact } from './billing-fact-sink.js';

type SuspendedFact = Extract<BillingFact, { kind: 'SUSPENDED_FOR_ARREARS' }>;

/**
 * Builds the analytics fact for a committed suspension of a principal subscription, or of an
 * agreement payer, which reports its lines instead of a vertical. A child reports nothing.
 */
export function buildSuspendedFact(input: {
    readonly subscription: SelectSubscription;
    readonly occurredAt: Date;
    readonly trigger: SuspendedFact['trigger'];
    readonly occurrenceId: string;
    /** The payer's lines, read in the transaction that suspended it. */
    readonly agreementLines?: AgreementFactLines;
}): SuspendedFact | undefined {
    const { subscription, occurredAt } = input;
    const vertical = VerticalEnumSchema.safeParse(subscription.vertical);
    const subject = input.agreementLines
        ? { subscriptionClass: 'ACUERDO' as const, ...input.agreementLines }
        : vertical.success
          ? { subscriptionClass: 'PRINCIPAL' as const, vertical: vertical.data }
          : undefined;
    if (!subscription.userId || !subject || isAgreementChild(subscription)) return undefined;
    return {
        kind: 'SUSPENDED_FOR_ARREARS',
        userId: subscription.userId,
        ...subject,
        subscriptionId: subscription.id,
        actorKind: 'SYSTEM',
        occurredAt,
        trigger: input.trigger,
        occurrenceId: input.occurrenceId,
        ...(subscription.graceStartedAt
            ? {
                  daysInGrace: Math.max(
                      0,
                      Math.floor(
                          (occurredAt.getTime() - subscription.graceStartedAt.getTime()) /
                              86_400_000
                      )
                  )
              }
            : {})
    };
}
