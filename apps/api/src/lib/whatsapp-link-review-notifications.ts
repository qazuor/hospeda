/**
 * The emails sent when an admin resolves a WhatsApp link review request
 * (HOS-2939 D-2, D-5).
 *
 * - On REVOKED, the account that held the number gets an informative notice
 *   (D-2). It names nothing about the request or who asked.
 * - On REVOKED or REJECTED, the requester's account, when the request knew it
 *   (D-6), gets the outcome by email too (D-5). Never the admin's reason.
 *
 * Fire-and-forget and error-swallowing, like the other sends of the repo: the
 * resolution is already committed and audited, and a transport outage must
 * never turn it into a failed request.
 *
 * @module lib/whatsapp-link-review-notifications
 */

import { getDb, users } from '@repo/db';
import {
    type NotificationPayload,
    NotificationType,
    type WhatsappLinkReviewResolvedPayload,
    type WhatsappLinkRevokedByReviewPayload
} from '@repo/notifications';
import { eq } from 'drizzle-orm';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { trySendNotification } from '../utils/notification-helper';
import { CONTACT_PATH, PANEL_PATH } from '../whatsapp/linking/linking-port';

/** The account fields an email needs. */
export interface LinkReviewNoticeAccount {
    readonly id: string;
    readonly email: string | null;
    readonly displayName: string | null;
    readonly deletedAt: Date | null;
}

/** Collaborators of {@link notifyLinkReviewOutcome}; real ones by default. */
export interface LinkReviewNotificationDeps {
    /** Reads one account by id, or null. */
    readonly findAccount: (args: {
        readonly userId: string;
    }) => Promise<LinkReviewNoticeAccount | null>;
    /** Sends one notification. Must not throw (the default swallows). */
    readonly send: (payload: NotificationPayload) => Promise<unknown>;
    /** Absolute site base URL, without trailing slash. */
    readonly siteUrl: () => string;
}

const defaultDeps: LinkReviewNotificationDeps = {
    findAccount: async ({ userId }) => {
        const [row] = await getDb()
            .select({
                id: users.id,
                email: users.email,
                displayName: users.displayName,
                deletedAt: users.deletedAt
            })
            .from(users)
            .where(eq(users.id, userId))
            .limit(1);
        return row ?? null;
    },
    send: (payload) => trySendNotification(payload),
    siteUrl: () => env.HOSPEDA_SITE_URL.replace(/\/+$/, '')
};

/** Input of {@link notifyLinkReviewOutcome}. */
export interface NotifyLinkReviewOutcomeInput {
    /** The request, for logs only. */
    readonly requestId: string;
    /** REVOKED (number freed) or REJECTED. */
    readonly status: 'REVOKED' | 'REJECTED';
    /** Account whose link was revoked. Only read on REVOKED. */
    readonly revokedAccountUserId: string | null;
    /** Account that asked, when known (D-6). */
    readonly requesterUserId: string | null;
}

/**
 * Sends the resolution emails. Never throws; a deleted or emailless account is
 * skipped. When the requester IS the revoked account (an owner asking about
 * their own number from a new phone is not possible, but be safe), only the
 * revocation notice goes.
 *
 * @param input - What was resolved.
 * @param deps - Collaborators; real ones by default.
 * @returns How many emails were handed to the transport.
 */
export async function notifyLinkReviewOutcome(
    input: NotifyLinkReviewOutcomeInput,
    deps: LinkReviewNotificationDeps = defaultDeps
): Promise<{ readonly sent: number }> {
    const site = deps.siteUrl();
    const urls = { panelUrl: `${site}${PANEL_PATH}`, contactUrl: `${site}${CONTACT_PATH}` };
    let sent = 0;

    /** Who receives an email: the shared recipient fields of every payload. */
    type Recipient = Pick<
        WhatsappLinkRevokedByReviewPayload,
        'recipientEmail' | 'recipientName' | 'userId'
    >;

    /** Builds the payload of one type; each branch is checked by the compiler. */
    const buildPayload = (
        type:
            | NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW
            | NotificationType.WHATSAPP_LINK_REVIEW_APPROVED
            | NotificationType.WHATSAPP_LINK_REVIEW_REJECTED,
        recipient: Recipient
    ): NotificationPayload => {
        if (type === NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW) {
            const payload: WhatsappLinkRevokedByReviewPayload = { type, ...recipient, ...urls };
            return payload;
        }
        const payload: WhatsappLinkReviewResolvedPayload = { type, ...recipient, ...urls };
        return payload;
    };

    const sendTo = async (
        userId: string,
        type: Parameters<typeof buildPayload>[0]
    ): Promise<void> => {
        try {
            const account = await deps.findAccount({ userId });
            if (!account?.email || account.deletedAt) return;
            await deps.send(
                buildPayload(type, {
                    recipientEmail: account.email,
                    recipientName: account.displayName ?? '',
                    userId: account.id
                })
            );
            sent += 1;
        } catch (error) {
            apiLogger.warn(
                { error, requestId: input.requestId, type },
                '[whatsapp-link-review-notifications] send failed, ignoring'
            );
        }
    };

    const revokedId = input.status === 'REVOKED' ? input.revokedAccountUserId : null;
    if (revokedId) await sendTo(revokedId, NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW);
    if (input.requesterUserId && input.requesterUserId !== revokedId) {
        await sendTo(
            input.requesterUserId,
            input.status === 'REVOKED'
                ? NotificationType.WHATSAPP_LINK_REVIEW_APPROVED
                : NotificationType.WHATSAPP_LINK_REVIEW_REJECTED
        );
    }
    return { sent };
}
