/**
 * ConversationMailer factory for the Hospeda API.
 *
 * Implements `ConversationMailer` from `@repo/service-core`, bridging the
 * backend-pure service layer with the React email templates in
 * `@repo/notifications`. The actual `sendAppEmail` call (which depends on React
 * JSX compilation) lives here in `apps/api` to preserve the architectural
 * boundary: `@repo/service-core` contains no JSX, no React, no templates.
 *
 * Usage:
 * ```ts
 * const service = new ConversationService(
 *   { logger: apiLogger },
 *   {
 *     authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
 *     siteUrl:    env.HOSPEDA_SITE_URL,
 *     apiUrl:     env.HOSPEDA_API_URL,
 *     mailer:     createConversationMailer(),
 *   }
 * );
 * ```
 *
 * When `HOSPEDA_EMAIL_API_KEY` is absent this factory returns `undefined`.
 * `ConversationService` handles a missing mailer by logging a warning and
 * skipping email dispatch, so no routes break in local-dev or test environments.
 *
 * @module lib/conversation-mailer
 */

import { createEmailClient } from '@repo/email';
import {
    buildConversationAccessLinkSubject,
    CONVERSATION_VERIFY_SUBJECT,
    ConversationAccessLink,
    ConversationVerify
} from '@repo/notifications';
import type {
    AccessLinkEmailPayload,
    ConversationMailer,
    VerificationEmailPayload
} from '@repo/service-core';
import {
    buildTransactionalAttribution,
    CONVERSATION_EMAIL_KEYS
} from '../utils/email-attribution.js';
import { sendAppEmail } from '../utils/email-sender.js';
import { env } from '../utils/env.js';
import { apiLogger } from '../utils/logger.js';

/**
 * Creates a `ConversationMailer` implementation backed by the configured
 * email provider (currently Brevo via `@repo/email`).
 *
 * Returns `undefined` when `HOSPEDA_EMAIL_API_KEY` is not configured so the
 * caller can safely forward it to `ConversationService` as-is — the service
 * already handles `undefined` with a graceful warning log.
 *
 * @returns A `ConversationMailer` instance, or `undefined` when no email
 *   provider is configured.
 *
 * @example
 * ```ts
 * import { createConversationMailer } from '../lib/conversation-mailer';
 *
 * const mailer = createConversationMailer();
 * // Pass to ConversationService via deps.mailer
 * ```
 */
export function createConversationMailer(): ConversationMailer | undefined {
    const apiKey = env.HOSPEDA_EMAIL_API_KEY;
    if (!apiKey) {
        return undefined;
    }

    const client = createEmailClient({ apiKey });

    return {
        /**
         * Sends a verification email to an anonymous guest.
         *
         * On provider failure the error is logged at `error` level but is NOT
         * re-thrown. `ConversationService` already tolerates a no-op mailer, so
         * callers do not need to wrap this in a try/catch.
         *
         * @param payload - Verification context provided by `ConversationService`
         */
        async sendVerificationEmail(payload: VerificationEmailPayload): Promise<void> {
            const result = await sendAppEmail({
                client,
                to: payload.recipientEmail,
                subject: CONVERSATION_VERIFY_SUBJECT,
                react: ConversationVerify({
                    accommodationName: payload.accommodationName,
                    verificationUrl: payload.verificationUrl,
                    guestName: payload.guestName,
                    locale: payload.locale,
                    message: payload.message,
                    guestPhone: payload.guestPhone,
                    checkIn: payload.checkIn,
                    checkOut: payload.checkOut,
                    guests: payload.guests,
                    requestedUnits: payload.requestedUnits
                }),
                attribution: buildTransactionalAttribution({
                    templateKey: CONVERSATION_EMAIL_KEYS.verify
                })
            });

            if (!result.success) {
                apiLogger.error(
                    {
                        conversationId: payload.conversationId,
                        recipientEmail: payload.recipientEmail,
                        error: result.error
                    },
                    'Failed to dispatch conversation verification email'
                );
            }
        },

        /**
         * Sends a magic-link access email to an anonymous guest who requests
         * re-access to an existing verified conversation (AC-004-04).
         *
         * Uses its own template (HOS-2779): the conversation is already
         * verified, so the verification copy would tell the guest the host has
         * not received their message.
         */
        async sendAccessLinkEmail(payload: AccessLinkEmailPayload): Promise<void> {
            const result = await sendAppEmail({
                client,
                to: payload.recipientEmail,
                subject: buildConversationAccessLinkSubject({ locale: payload.locale }),
                react: ConversationAccessLink({
                    accommodationName: payload.accommodationName,
                    accessUrl: payload.accessUrl,
                    guestName: payload.guestName,
                    locale: payload.locale
                }),
                attribution: buildTransactionalAttribution({
                    templateKey: CONVERSATION_EMAIL_KEYS.accessLink
                })
            });

            if (!result.success) {
                apiLogger.error(
                    {
                        conversationId: payload.conversationId,
                        recipientEmail: payload.recipientEmail,
                        error: result.error
                    },
                    'Failed to dispatch conversation access-link email'
                );
            }
        }
    };
}
