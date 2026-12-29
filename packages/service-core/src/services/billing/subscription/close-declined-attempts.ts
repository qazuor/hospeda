import { subscriptionModel } from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct } from '@repo/payments';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import type { StartSubscriptionPorts } from './start-subscription.service';

const logger = createLogger('subscription-start');

/**
 * Closes declined authorizations before either S1 payment method claims a commitment. A declined
 * agreement payer has no vertical, so it is looked at whatever the signup is for (HOS-3589).
 *
 * @param input.userId - The customer signing up
 * @param input.verticals - The verticals the new signup takes
 * @param ports - Provider, clock and the before-cancel notice
 * @throws ServiceError `PREVIOUS_ATTEMPT_CLOSING` while an authorization is not cancelled yet
 */
export async function closeDeclinedAttempts(
    input: { readonly userId: string; readonly verticals: readonly string[] },
    ports: Pick<StartSubscriptionPorts, 'provider' | 'clock' | 'beforeCancelNotice'>
): Promise<readonly string[]> {
    const declined = await subscriptionModel.findDeclinedWithProviderLinks(input);
    const confirmedDeclinedIds: string[] = [];
    let closing = false;
    for (const row of declined) {
        if (!row.providerLink) {
            closing = true;
            continue;
        }
        const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
        actStartInstant({ act });
        const read = await ports.provider.readAuthorization({
            authorizationId: row.providerLink.providerId
        });
        const { snapshot } = assertFreshForAct({ read, act });
        if (snapshot.status === 'cancelled') {
            confirmedDeclinedIds.push(row.subscription.id);
            continue;
        }
        closing = true;
        const notice = await ports.beforeCancelNotice.beforeCancel({
            subscriptionId: row.subscription.id,
            userId: input.userId,
            kind: 'FIRST_CHARGE_DECLINED'
        });
        if (notice === 'SENT' || notice === 'NO_RECIPIENT' || notice === 'DELIVERY_EXHAUSTED') {
            try {
                await ports.provider.cancel({ authorizationId: row.providerLink.providerId });
            } catch (error) {
                logger.error(
                    {
                        subscriptionId: row.subscription.id,
                        authorizationId: row.providerLink.providerId,
                        error
                    },
                    'Previous declined authorization could not be cancelled'
                );
            }
        }
    }
    if (closing)
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Previous attempt is closing; try again in a few minutes',
            undefined,
            'PREVIOUS_ATTEMPT_CLOSING'
        );
    return confirmedDeclinedIds;
}
