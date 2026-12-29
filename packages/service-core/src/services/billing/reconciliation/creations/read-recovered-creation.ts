import type { Clock } from '@repo/billing-verticals-contract';
import { getDb, type SelectSubscription } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    ApprovalUrlRejectedError,
    actStartInstant,
    assertFreshForAct,
    confirmAuthorizationCreation,
    type PaymentProvider,
    sanitizeApprovalUrl
} from '@repo/payments';
import { resolveAuthorizationTerms } from '../../agreement/resolve-authorization-terms';
import { appliedAuthorizationResult } from '../../subscription/resolve-live-commitment';
import { resolveProviderAuthorizeInput } from '../../subscription/start-subscription.service';

const logger = createLogger('billing-creations-sweep');

/** Reads a recovered creation using exactly the terms and comparison of direct authorization. */
export async function readRecoveredCreation(input: {
    readonly subscription: SelectSubscription;
    readonly authorizationId: string;
    readonly ports: {
        readonly provider: PaymentProvider;
        readonly clock: Clock;
        readonly returnUrl: string;
    };
}) {
    const { subscription, authorizationId, ports } = input;
    const terms = await resolveAuthorizationTerms({ subscriptionId: subscription.id, tx: getDb() });
    const sent = await resolveProviderAuthorizeInput({
        pending: { subscription, idempotencyKey: '' },
        returnUrl: ports.returnUrl,
        reason: terms.reason,
        ...(subscription.class === 'PRINCIPAL'
            ? { firstChargeAt: subscription.firstChargeAt?.toISOString() }
            : {})
    });
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const confirmation = await confirmAuthorizationCreation({
        provider: ports.provider,
        authorizationId,
        sent
    });
    const creation = assertFreshForAct({ read: confirmation.read, act }).snapshot;
    if (confirmation.outcome === 'notApplied')
        return {
            creation,
            completion: {
                authorizationId,
                applied: false,
                fields: confirmation.unapplied.map(({ field }) => field)
            }
        };
    try {
        const checkoutUrl = sanitizeApprovalUrl({ approvalUrl: creation.approvalUrl ?? '' }).url;
        return {
            creation,
            completion: appliedAuthorizationResult({ authorizationId, checkoutUrl })
        };
    } catch (error) {
        if (!(error instanceof ApprovalUrlRejectedError)) throw error;
        logger.warn(
            { subscriptionId: subscription.id, authorizationId, reason: error.reason },
            'Recovered creation has no usable checkout link; its creation key stays incomplete'
        );
        return { creation, completion: null };
    }
}
