/** Read queries of a group send, apart from its transitions (`directEmailGroupSend.model.ts`). */
import { DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { and, asc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../schemas/direct-email/direct_email_recipient.dbschema.ts';
import { mailDeliveryEvents } from '../../schemas/email-outbox/mail_delivery_event.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import type { ApplyProviderEventInput } from './directEmailRecipient.model.ts';

/** Input of {@link selectEarlyNotices}. */
export interface FindEarlyDirectEmailNoticesInput {
    /** Only people whose email was handed to the provider at this time or later. */
    readonly since: Date;
    /** Most notices returned. The rest come once these are applied. */
    readonly limit: number;
    readonly tx?: DrizzleClient;
}

/** A stored notice that nobody applied to its person. */
export type EarlyDirectEmailNotice = ApplyProviderEventInput;

/**
 * Notices of group emails that the provider sent before we saved its id, oldest first
 * (HOS-3824). They wait in `mail_delivery_event`, which has no link to the person.
 *
 * Returns only what still changes the person, with the same rules as
 * `resolveProviderEventUpdate`: an applied notice leaves the list, so the limit never hides
 * the ones behind it.
 *
 * It starts from the attempts because they are indexed by time; `sent_at` is not.
 *
 * @param db - Client to read with
 * @param input - Start of the window and most notices
 * @returns The notices, ready to apply
 */
export function selectEarlyNotices(
    db: DrizzleClient,
    input: FindEarlyDirectEmailNoticesInput
): Promise<EarlyDirectEmailNotice[]> {
    const { SENT, DELIVERED, OPENED } = DirectEmailRecipientStatusEnum;
    const { event, occurredAt, receivedAt, providerMessageId } = mailDeliveryEvents;
    return db
        .select({
            providerMessageId,
            event: sql<EarlyDirectEmailNotice['event']>`${event}`,
            at: occurredAt
        })
        .from(directEmailGroupAttempts)
        .innerJoin(
            directEmailRecipients,
            eq(directEmailRecipients.id, directEmailGroupAttempts.recipientId)
        )
        .innerJoin(
            mailDeliveryEvents,
            and(
                eq(providerMessageId, directEmailRecipients.providerMessageId),
                sql`lower(${mailDeliveryEvents.recipient}) = lower(${directEmailRecipients.email})`
            )
        )
        .where(
            and(
                gte(directEmailGroupAttempts.attemptedAt, input.since),
                eq(directEmailGroupAttempts.outcome, 'accepted'),
                inArray(directEmailRecipients.status, [SENT, DELIVERED, OPENED]),
                or(
                    and(eq(event, 'delivered'), isNull(directEmailRecipients.deliveredAt)),
                    and(eq(event, 'soft_bounce'), isNull(directEmailRecipients.bouncedAt)),
                    eq(event, 'hard_bounce')
                )
            )
        )
        .orderBy(asc(occurredAt), asc(receivedAt), asc(mailDeliveryEvents.id))
        .limit(input.limit);
}
