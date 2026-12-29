/**
 * Lazy service singleton of the commercial proposal routes (HOS-3284).
 *
 * @module routes/commercial-proposals/_singletons
 */

import { ServiceErrorCode } from '@repo/schemas';
import {
    CommercialProposalService,
    PlatformSettingsService,
    type ServiceOutput
} from '@repo/service-core';
// `/types` is the ServiceError class `handleRouteError` checks with `instanceof`.
import { ServiceError } from '@repo/service-core/types';
import { createProposalCatalogReader } from '../../services/commercial-proposal/proposal-catalog-reader';
import { buildDefaultProposalEmail } from '../../services/commercial-proposal/proposal-email-copy';
import { buildProposalFileName } from '../../services/commercial-proposal/proposal-file-name';
import { createProposalLabelResolver } from '../../services/commercial-proposal/proposal-labels';
import { createProposalMailer } from '../../services/commercial-proposal/proposal-mailer';
import { proposalPdfRenderer } from '../../services/commercial-proposal/proposal-render';
import { createDirectEmailMailer } from '../../services/direct-email/direct-email-mailer';
import { getClock } from '../../utils/clock';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { getDirectEmailMessageService } from '../direct-email/_singletons';

let cachedService: CommercialProposalService | null = null;

/**
 * Process-wide {@link CommercialProposalService}, wired with the price-free
 * catalog reader, the label resolver, the proposal settings, the injected
 * clock, the PDF renderer, the default email copy, the direct email mailer for
 * previews, and the mailer and file name builder of the sends.
 *
 * @returns The service
 */
export function getCommercialProposalService(): CommercialProposalService {
    if (!cachedService) {
        cachedService = new CommercialProposalService(
            { logger: apiLogger },
            {
                catalogReader: createProposalCatalogReader(),
                labelResolver: createProposalLabelResolver(),
                settingsReader: new PlatformSettingsService({ logger: apiLogger }),
                renderer: proposalPdfRenderer,
                emailCopy: { buildDefaultEmail: buildDefaultProposalEmail },
                mailer: createDirectEmailMailer(),
                proposalMailer: createProposalMailer({
                    getMessageService: getDirectEmailMessageService
                }),
                fileName: { buildFileName: buildProposalFileName },
                siteUrl: env.HOSPEDA_SITE_URL ?? 'https://hospeda.com.ar',
                clock: () => getClock().clock.now()
            }
        );
    }
    return cachedService;
}

/**
 * Returns the data of a service call, or throws the service error so the route
 * factory maps it to its HTTP status (error contract).
 *
 * @param result - A service output
 * @returns The data
 * @throws {ServiceError} when the output carries an error
 */
export function unwrapProposalResult<T>(result: ServiceOutput<T>): T {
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
