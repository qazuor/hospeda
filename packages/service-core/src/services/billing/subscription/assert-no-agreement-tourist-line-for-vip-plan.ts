import { agreementTouristVipRedundant } from '../agreement/agreement-errors.js';
import { findLiveAgreementChild } from '../agreement/live-agreement-child-reads.js';

/**
 * Refuses a standalone purchase of a plan whose version inherits Tourist VIP when the customer
 * already holds a live agreement tourist child (D26, AC-7.10): they would pay twice for the
 * benefit, and `cancelInheritedTouristVips` never cancels an agreement child.
 *
 * @param input.userId - The account that would hold the new commitment
 * @param input.inheritsTouristVip - Whether the chosen plan version inherits Tourist VIP
 * @throws {ServiceError} 422 `VALIDATION_ERROR`, reason `AGREEMENT_TOURIST_VIP_REDUNDANT`
 */
export async function assertNoAgreementTouristLineForVipPlan(input: {
    readonly userId: string;
    readonly inheritsTouristVip: boolean;
}): Promise<void> {
    if (!input.inheritsTouristVip) return;
    const child = await findLiveAgreementChild({ userId: input.userId, vertical: 'tourist' });
    if (child) throw agreementTouristVipRedundant();
}
