/**
 * Lazy service singletons of the direct email routes (HOS-2685).
 *
 * Own module so the admin, public and webhook code share one construction, and so
 * tests have a single seam (`_resetDirectEmailSingletons`).
 *
 * @module routes/direct-email/_singletons
 */

import { ServiceErrorCode } from '@repo/schemas';
import {
    DirectEmailAudienceService,
    DirectEmailGroupSender,
    DirectEmailGroupService,
    DirectEmailMessageService,
    DirectEmailSuppressionService,
    DirectEmailTemplateService,
    type ServiceOutput
} from '@repo/service-core';
// `/types` is the ServiceError class `handleRouteError` checks with `instanceof`.
import { ServiceError } from '@repo/service-core/types';
import { createDirectEmailMailer } from '../../services/direct-email/direct-email-mailer';
import { fingerprintAddress } from '../../services/email-outbox/bounced-address-log';
import { resolveDirectEmailFromEmail } from '../../utils/email-sender';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';

let cachedMessageService: DirectEmailMessageService | null = null;
let cachedAudienceService: DirectEmailAudienceService | null = null;
let cachedGroupService: DirectEmailGroupService | null = null;
let cachedGroupSender: DirectEmailGroupSender | null = null;
let cachedTemplateService: DirectEmailTemplateService | null = null;
let cachedSuppressionService: DirectEmailSuppressionService | null = null;

/** Site origin the opt-out page lives on. */
function siteUrl(): string {
    return env.HOSPEDA_SITE_URL ?? 'https://hospeda.com.ar';
}

/**
 * Process-wide {@link DirectEmailMessageService}: Brevo mailer, direct sender with the
 * `getEmailSender()` fallback. Opt-out tokens are opaque and stored per recipient, so no
 * secret is involved.
 *
 * @returns The service
 */
export function getDirectEmailMessageService(): DirectEmailMessageService {
    if (!cachedMessageService) {
        cachedMessageService = new DirectEmailMessageService(
            { logger: apiLogger },
            {
                mailer: createDirectEmailMailer(),
                resolveFromEmail: resolveDirectEmailFromEmail,
                siteUrl: siteUrl()
            }
        );
    }
    return cachedMessageService;
}

/**
 * Process-wide {@link DirectEmailAudienceService}.
 *
 * @returns The service
 */
export function getDirectEmailAudienceService(): DirectEmailAudienceService {
    if (!cachedAudienceService) {
        cachedAudienceService = new DirectEmailAudienceService(
            { logger: apiLogger },
            { fingerprintAddress }
        );
    }
    return cachedAudienceService;
}

/**
 * Process-wide {@link DirectEmailGroupService}.
 *
 * @returns The service
 */
export function getDirectEmailGroupService(): DirectEmailGroupService {
    if (!cachedGroupService) {
        cachedGroupService = new DirectEmailGroupService(
            { logger: apiLogger },
            {
                audienceService: getDirectEmailAudienceService(),
                resolveFromEmail: resolveDirectEmailFromEmail
            }
        );
    }
    return cachedGroupService;
}

/**
 * Process-wide {@link DirectEmailGroupSender}, the engine the cron runs. It keeps no state
 * between runs, so a scheduled and a manual run can share it.
 *
 * @returns The sender, or `null` without an email key: every person would count as rejected
 *   and the send would stop itself for good
 */
export function getDirectEmailGroupSender(): DirectEmailGroupSender | null {
    if (!env.HOSPEDA_EMAIL_API_KEY) return null;
    if (!cachedGroupSender) {
        cachedGroupSender = new DirectEmailGroupSender(
            { logger: apiLogger },
            {
                mailer: createDirectEmailMailer(),
                siteUrl: siteUrl(),
                messageService: getDirectEmailMessageService()
            }
        );
    }
    return cachedGroupSender;
}

/**
 * Process-wide {@link DirectEmailTemplateService}.
 *
 * @returns The service
 */
export function getDirectEmailTemplateService(): DirectEmailTemplateService {
    if (!cachedTemplateService) {
        cachedTemplateService = new DirectEmailTemplateService({ logger: apiLogger });
    }
    return cachedTemplateService;
}

/**
 * Process-wide {@link DirectEmailSuppressionService}.
 *
 * @returns The service
 */
export function getDirectEmailSuppressionService(): DirectEmailSuppressionService {
    if (!cachedSuppressionService) {
        cachedSuppressionService = new DirectEmailSuppressionService({ logger: apiLogger });
    }
    return cachedSuppressionService;
}

/**
 * Returns the data of a service call, or throws the service error so the route factory
 * maps it to its HTTP status (error contract).
 *
 * @param result - A service output
 * @returns The data
 * @throws {ServiceError} when the output carries an error
 */
export function unwrapDirectEmailResult<T>(result: ServiceOutput<T>): T {
    if (result.error) {
        throw new ServiceError(
            result.error.code,
            result.error.message,
            result.error.details,
            result.error.reason
        );
    }
    if (result.data === undefined) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Service returned neither data nor error'
        );
    }
    return result.data;
}

/**
 * Resets the cached services. Test seam: never call from production code.
 */
export function _resetDirectEmailSingletons(): void {
    cachedMessageService = null;
    cachedAudienceService = null;
    cachedGroupService = null;
    cachedGroupSender = null;
    cachedTemplateService = null;
    cachedSuppressionService = null;
}
