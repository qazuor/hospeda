/**
 * Conversation Notification — Schedule Resolution (HOS-112)
 *
 * Read-only helper for `conversation-notification.job.ts`'s phase 1: turns one
 * due `conversation_notification_schedules` row into everything needed to
 * send its notification email (recipient, template, subject). No write
 * transaction and no advisory lock are ever open while this runs — see the
 * module doc-comment on the job file for the full three-phase rationale.
 *
 * @module cron/jobs/conversation-notification.resolve
 */

import {
    type AccommodationModel,
    conversations,
    type getDb,
    messages,
    readConversationListing,
    type SelectConversationNotificationSchedule,
    type UserModel
} from '@repo/db';
import { trans } from '@repo/i18n';
import {
    buildConversationNewMessageSubject,
    ConversationNewMessage,
    ConversationNewMessageAnon
} from '@repo/notifications';
import {
    conversationListingRef,
    MessageSenderTypeEnum,
    NotificationRecipientSideEnum
} from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { buildListingPublicUrl } from '../../services/listing-qr-sheet/qr-sheet-content.js';
import { CONVERSATION_EMAIL_KEYS } from '../../utils/email-attribution';
import { env } from '../../utils/env.js';
import type { CronJobContext } from '../types.js';
import { buildConversationEmailUrl } from './conversation-email-urls.js';

/** Maximum number of recent message excerpts included in the email body. */
const MAX_MESSAGE_EXCERPTS = 3;

/**
 * Formats a message time for an email. Always in the market time zone: the
 * process runs in UTC, so a bare `toLocaleString` printed 7:02 p. m. for a
 * message written at 16:02 in Argentina (HOS-2779). No per-user zone is stored.
 *
 * @param params.date - Message creation time.
 * @returns Short date and time, es-AR.
 */
export function formatMessageTimestamp({ date }: { readonly date: Date }): string {
    return date.toLocaleString('es-AR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: MARKET_TIMEZONE
    });
}

/**
 * Rendered email template type, inferred from the notification templates
 * themselves rather than importing `ReactElement` from `react` directly —
 * `apps/api` has no `@types/react` of its own (this is a server package;
 * `@repo/notifications` and `@repo/email` carry that dependency).
 */
type EmailTemplate = ReturnType<typeof ConversationNewMessage>;

/** Everything needed to send one schedule's notification email. */
export interface ResolvedNotification {
    readonly scheduleId: string;
    readonly streakCount: number;
    readonly recipientSide: SelectConversationNotificationSchedule['recipientSide'];
    readonly recipientEmail: string;
    readonly subject: string;
    readonly emailTemplate: EmailTemplate;
    /** Email catalog key of the template, for attribution (HOS-2359). */
    readonly templateKey:
        | typeof CONVERSATION_EMAIL_KEYS.newMessage
        | typeof CONVERSATION_EMAIL_KEYS.newMessageAnon;
}

/** Dependencies for `resolveNotification`, grouped RO-RO style. */
export interface ResolveNotificationInput {
    readonly schedule: SelectConversationNotificationSchedule;
    readonly db: ReturnType<typeof getDb>;
    readonly accommodationModel: AccommodationModel;
    readonly userModel: UserModel;
    readonly logger: CronJobContext['logger'];
}

/**
 * Resolves a single due schedule into everything needed to send its
 * notification email. Read-only — no write transaction, no advisory lock.
 *
 * Returns `null` (already logged at `warn`) when the schedule cannot be
 * resolved: the conversation was deleted, the accommodation is missing, an
 * anonymous guest has no email, an owner recipient has no `ownerId`, or no
 * recipient email could be found at all. The caller counts a `null` result
 * as an `errors` increment, same as the original single-phase loop.
 *
 * @param input - Schedule row plus the read-only model/db dependencies.
 * @returns The resolved notification data, or `null` if unresolvable.
 */
export async function resolveNotification(
    input: ResolveNotificationInput
): Promise<ResolvedNotification | null> {
    const { schedule, db, accommodationModel, userModel, logger } = input;
    const scheduleId = schedule.id;

    // Fetch conversation (skip if soft-deleted)
    const convRows = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, schedule.conversationId), isNull(conversations.deletedAt)))
        .limit(1);

    const conversation = convRows[0];
    if (!conversation) {
        logger.warn('Conversation not found or deleted — skipping schedule', {
            scheduleId,
            conversationId: schedule.conversationId
        });
        return null;
    }

    // Fetch accommodation
    const accommodation = await readConversationListing(
        conversation,
        undefined,
        accommodationModel
    );
    if (!accommodation) {
        logger.warn('Accommodation not found for conversation', {
            scheduleId,
            accommodationId: conversation.accommodationId
        });
        return null;
    }

    const accommodationName = accommodation.name ?? accommodation.slug;

    // Fetch recent message excerpts
    const recentMessages = await db
        .select({ body: messages.body, createdAt: messages.createdAt })
        .from(messages)
        .where(eq(messages.conversationId, schedule.conversationId))
        .orderBy(desc(messages.createdAt))
        .limit(MAX_MESSAGE_EXCERPTS);

    // The author is whoever wrote the latest HUMAN message. Looked up on its own,
    // not inside the excerpt window: system messages must not push it out of view.
    const [lastHumanMessage] = await db
        .select({ senderType: messages.senderType, userId: messages.userId })
        .from(messages)
        .where(
            and(
                eq(messages.conversationId, schedule.conversationId),
                ne(messages.senderType, MessageSenderTypeEnum.SYSTEM)
            )
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
    const messageExcerpts = [...recentMessages].reverse().map((m) => ({
        excerpt: m.body,
        timestamp: formatMessageTimestamp({ date: m.createdAt })
    }));

    // Determine recipient email and CTA URL
    const isGuestRecipient = schedule.recipientSide === NotificationRecipientSideEnum.GUEST;

    let recipientEmail: string | null = null;
    let ctaUrl: string;
    let isAnonymous = false;

    if (isGuestRecipient) {
        if (conversation.userId) {
            // Authenticated guest
            const user = await userModel.findById(conversation.userId);
            recipientEmail = user?.email ?? null;
            ctaUrl = buildConversationEmailUrl({
                siteUrl: env.HOSPEDA_SITE_URL,
                locale: conversation.locale,
                audience: 'registered-guest',
                conversationId: schedule.conversationId
            }).url;
        } else if (conversation.anonymousEmail) {
            // Anonymous guest
            isAnonymous = true;
            recipientEmail = conversation.anonymousEmail;
            ctaUrl = buildConversationEmailUrl({
                siteUrl: env.HOSPEDA_SITE_URL,
                locale: conversation.locale,
                audience: 'anonymous-guest',
                conversationId: schedule.conversationId
            }).url;
        } else {
            logger.warn('Anonymous guest has no email — skipping schedule', { scheduleId });
            return null;
        }
    } else {
        // Owner recipient — use accommodation owner
        const ownerId = accommodation.ownerId;
        if (!ownerId) {
            logger.warn('Accommodation has no ownerId — skipping schedule', {
                scheduleId,
                accommodationId: conversation.accommodationId
            });
            return null;
        }
        const owner = await userModel.findById(ownerId);
        recipientEmail = owner?.email ?? null;
        ctaUrl = buildConversationEmailUrl({
            siteUrl: env.HOSPEDA_SITE_URL,
            locale: conversation.locale,
            audience: 'owner',
            conversationId: schedule.conversationId
        }).url;
    }

    if (!recipientEmail) {
        logger.warn('No recipient email resolved — skipping schedule', {
            scheduleId,
            conversationId: schedule.conversationId,
            recipientSide: schedule.recipientSide
        });
        return null;
    }

    // The email names whoever wrote the last message, never its recipient
    // (HOS-2779). Without messages, fall back to the other side of the recipient.
    const authorLocale = toAuthorLocale(conversation.locale);
    const authorIsGuest = lastHumanMessage
        ? lastHumanMessage.senderType === MessageSenderTypeEnum.GUEST
        : !isGuestRecipient;
    const guestIdentity = authorIsGuest
        ? await resolveGuestName({ conversation, userModel, locale: authorLocale })
        : await resolveHostName({
              writerId: lastHumanMessage?.userId ?? null,
              ownerId: accommodation.ownerId ?? null,
              userModel,
              locale: authorLocale
          });

    // Build email template
    const locale = (conversation.locale as 'es' | 'en' | 'pt' | undefined) ?? 'es';
    const ref = conversationListingRef(conversation);
    const listingUrl =
        ref && accommodation.slug && accommodation.publicationStatus === 'PUBLISHED'
            ? buildListingPublicUrl({
                  vertical: ref.vertical,
                  slug: accommodation.slug,
                  locale: authorLocale,
                  siteUrl: env.HOSPEDA_SITE_URL
              })
            : undefined;
    const emailTemplate = isAnonymous
        ? ConversationNewMessageAnon({
              accommodationName,
              guestIdentity,
              messages: messageExcerpts,
              ctaUrl,
              ...(listingUrl ? { listingUrl } : {}),
              locale
          })
        : ConversationNewMessage({
              accommodationName,
              guestIdentity,
              messages: messageExcerpts,
              ctaUrl,
              ...(listingUrl ? { listingUrl } : {}),
              locale,
              // HOS-2534: the host sees what the guest asked about; the guest
              // already knows it, so only the owner side carries it.
              ...(isGuestRecipient
                  ? {}
                  : {
                        inquiry: {
                            checkIn: conversation.checkIn,
                            checkOut: conversation.checkOut,
                            guests: conversation.guests
                        }
                    })
          });

    return {
        scheduleId,
        streakCount: schedule.streakCount,
        recipientSide: schedule.recipientSide,
        recipientEmail,
        subject: buildConversationNewMessageSubject({ accommodationName }),
        emailTemplate,
        templateKey: isAnonymous
            ? CONVERSATION_EMAIL_KEYS.newMessageAnon
            : CONVERSATION_EMAIL_KEYS.newMessage
    };
}

type AuthorLocale = 'es' | 'en' | 'pt';

/**
 * Neutral author label for a side, from the shared locale files
 * (`conversations.email.authorFallback.*`). Never blank, never an email.
 */
function neutralLabel({
    side,
    locale
}: {
    readonly side: 'host' | 'guest';
    readonly locale: AuthorLocale;
}): string {
    const key = `conversations.email.authorFallback.${side}`;
    return (
        trans[locale]?.[key] ?? trans.es?.[key] ?? (side === 'host' ? 'El anfitrión' : 'Huésped')
    );
}

/** Narrows a stored conversation locale to a supported one, defaulting to Spanish. */
function toAuthorLocale(value: string | null | undefined): AuthorLocale {
    return value === 'en' || value === 'pt' ? value : 'es';
}

/** Returns the trimmed text, or `undefined` when it is missing or blank. */
function nonBlank(value: string | null | undefined): string | undefined {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
}

/**
 * Name shown for the guest. Fallback chain: the account's display name, then the
 * name typed as an anonymous guest, then a neutral label. An email address is
 * never used as the label (it is shown to the host).
 */
async function resolveGuestName({
    conversation,
    userModel,
    locale
}: {
    readonly conversation: typeof conversations.$inferSelect;
    readonly userModel: UserModel;
    readonly locale: AuthorLocale;
}): Promise<string> {
    const account = conversation.userId ? await userModel.findById(conversation.userId) : null;
    return (
        nonBlank(account?.displayName) ??
        nonBlank(conversation.anonymousName) ??
        neutralLabel({ side: 'guest', locale })
    );
}

/**
 * Name shown for the host. Fallback chain: the display name of whoever wrote the
 * message, then the listing owner's display name, then a neutral label.
 */
async function resolveHostName({
    writerId,
    ownerId,
    userModel,
    locale
}: {
    readonly writerId: string | null;
    readonly ownerId: string | null;
    readonly userModel: UserModel;
    readonly locale: AuthorLocale;
}): Promise<string> {
    const writer = writerId ? await userModel.findById(writerId) : null;
    const writerName = nonBlank(writer?.displayName);
    if (writerName) return writerName;
    const owner = ownerId && ownerId !== writerId ? await userModel.findById(ownerId) : null;
    return nonBlank(owner?.displayName) ?? neutralLabel({ side: 'host', locale });
}
