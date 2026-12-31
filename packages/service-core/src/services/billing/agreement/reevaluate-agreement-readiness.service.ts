/**
 * The event half of readiness (HOS-4547, AC-21.4): a customer's title changed, so their
 * unanswered offers are looked at again at once. The hourly offer job
 * (`expire-agreement-offers.service.ts`) does the same reevaluation for every offer and recovers
 * whatever an event missed; expiry stays its job alone.
 *
 * @module services/billing/agreement/reevaluate-agreement-readiness.service
 */
import { agreementModel, agreements, agreementVersions, and, eq, getDb } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { StartSubscriptionPorts } from '../subscription/start-subscription.service';
import { reevaluateAgreementResponseWindow } from './agreement-response-window.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { issueReadyManualAgreement } from './issue-ready-manual-agreement.service.ts';
import { lockCustomerRow } from './lock-customer-row.ts';
import { readOfferedVersion } from './read-offered-version.ts';

const logger = createLogger('reevaluate-agreement-readiness');

/**
 * Brings every unanswered offer of one customer up to date: the response clock, the readiness
 * mail and the deferred MANUAL issuance. A failure on one offer is logged and left to the job.
 *
 * @param input.customerUserId - The customer whose titles changed
 * @param ports - Clock, and the provider and notice that close declined card attempts
 */
export async function reevaluateAgreementReadiness(
    input: { readonly customerUserId: string },
    ports: Pick<StartSubscriptionPorts, 'provider' | 'clock' | 'beforeCancelNotice'>
): Promise<void> {
    const { customerUserId } = input;
    const candidates = await getDb()
        .select({ agreementId: agreements.id, versionId: agreementVersions.id })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(
            and(
                eq(agreements.customerUserId, customerUserId),
                eq(agreements.status, 'OFFERED'),
                eq(agreementVersions.status, 'OFFERED'),
                eq(agreementVersions.changeKind, 'INITIAL')
            )
        );
    for (const { agreementId, versionId } of candidates) {
        try {
            await getDb().transaction(async (tx) => {
                await lockCustomerRow({ tx, userId: customerUserId });
                await lockAgreementScope({ tx, agreementId });
                const { offered } = await readOfferedVersion({ tx, agreementId });
                if (offered?.id !== versionId) return;
                const terms = await agreementModel.findVersionWithLines({ tx, versionId });
                if (!terms) return;
                await reevaluateAgreementResponseWindow({ tx, terms, now: ports.clock.now() });
            });
            await issueReadyManualAgreement({ agreementId, versionId, customerUserId }, ports);
        } catch (error) {
            logger.error(
                { agreementId, errorName: error instanceof Error ? error.name : typeof error },
                'Agreement readiness failed; the hourly job retries it',
                { capture: true }
            );
        }
    }
}
