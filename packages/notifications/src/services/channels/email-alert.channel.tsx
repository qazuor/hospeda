import type { ILogger } from '@repo/logger';
import { AlertDigestEmail } from '../../templates/alerts/AlertDigestEmail.js';
import { getAlertDigestCopy } from '../../templates/alerts/copy.js';
import type { EmailTransport } from '../../transports/email/email-transport.interface.js';
import type { AlertDigestPayload } from '../../types/alert.types.js';
import type { NotificationChannel } from '../alert-delivery.service.js';

/**
 * Attribution of the alert digest (HOS-2359): its catalog key is
 * `alert-digest.alerts-digest`.
 */
export const ALERT_DIGEST_ATTRIBUTION = {
    medium: 'transactional',
    templateKey: 'alert-digest.alerts-digest'
} as const;

/**
 * Dependencies for {@link EmailAlertChannel}.
 */
export interface EmailAlertChannelDeps {
    /** Email transport implementation used to actually send the digest. */
    emailTransport: EmailTransport;
    /** Logger instance for structured logging. */
    logger: ILogger;
    /** Public site base URL (`HOSPEDA_SITE_URL`) every link of the digest is built on. */
    siteUrl: string;
}

/**
 * Resolves the subject of the alerts & offers digest for a locale: the
 * locale's copy, else Spanish. Shared by {@link EmailAlertChannel} and the
 * admin email preview (HOS-2519 D6).
 *
 * @param input - The recipient's locale (`es`, `en`, `pt`; anything else falls back to `es`).
 * @returns The subject line.
 */
export function resolveAlertDigestSubject(input: { readonly locale: string }): string {
    return getAlertDigestCopy({ locale: input.locale }).heading;
}

/**
 * Email delivery channel for the alerts & offers daily digest.
 *
 * Implements {@link NotificationChannel} so it can be registered alongside
 * future WhatsApp/push channels in `AlertDigestDeliveryService` without any
 * changes to that orchestrator.
 *
 * @example
 * ```ts
 * const emailChannel = new EmailAlertChannel({
 *   emailTransport: resendTransport,
 *   logger,
 *   siteUrl: env.HOSPEDA_SITE_URL
 * });
 *
 * const deliveryService = new AlertDigestDeliveryService({
 *   channels: [emailChannel],
 *   logger
 * });
 * ```
 */
export class EmailAlertChannel implements NotificationChannel {
    readonly name = 'email';

    constructor(private readonly deps: EmailAlertChannelDeps) {}

    /**
     * Sends the alerts & offers digest email for one user.
     *
     * Skips sending silently (no-op, no error, no log) when both
     * `priceDrop` and `promoOffers` are empty — there is nothing to notify
     * the user about.
     *
     * @param payload - The combined price-drop + promo-offer digest for one user.
     */
    async deliver(payload: AlertDigestPayload): Promise<void> {
        if (payload.priceDrop.length === 0 && payload.promoOffers.length === 0) {
            return;
        }

        const { emailTransport, logger, siteUrl } = this.deps;
        const subject = resolveAlertDigestSubject({ locale: payload.locale });

        const result = await emailTransport.send({
            to: payload.userEmail,
            subject,
            react: AlertDigestEmail({ ...payload, siteUrl }),
            attribution: ALERT_DIGEST_ATTRIBUTION,
            tags: [{ name: 'notification_type', value: 'alerts_digest' }]
        });

        if (result.skipped) {
            logger.info({ userId: payload.userId }, 'Alert digest skipped by recipient allowlist');
            return;
        }

        logger.info(
            { userId: payload.userId, messageId: result.messageId },
            'Alert digest email sent'
        );
    }
}
