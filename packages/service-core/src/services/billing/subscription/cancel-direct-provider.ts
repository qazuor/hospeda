import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct } from '@repo/payments';
import {
    type CancelOurAuthorizationOutcome,
    cancelOurAuthorization
} from '../reconciliation/cancel-our-authorization.js';
import type { CancelActiveCall } from './cancel-active-subscription.service.js';
import type { CancelDirectSubscriptionPorts } from './cancel-direct-subscription.service.js';
import type { BeforeCancelNotice, BeforeCancelNoticeStatus } from './start-subscription.service.js';
import {
    noCancellationSeenAnnotation,
    recordAuthorizationSeenAlive,
    recordCancellationSeen
} from './subscription-billing-ports.js';

const logger = createLogger('cancel-direct-subscription');

const CANCEL_CALL_BY_OUTCOME: Readonly<Record<CancelOurAuthorizationOutcome, CancelActiveCall>> = {
    ALREADY_CANCELLED: 'NOT_NEEDED',
    NOTICE_PENDING: 'NOTICE_PENDING',
    CALL_FAILED: 'FAILED',
    CONFIRMED: 'SENT',
    SENT_UNCONFIRMED: 'SENT'
};

/**
 * The provider half of S23/S24, after the commit: re-reads the authorization, then cancels it
 * behind its notice. It never throws; a failure is left to the reconciliation sweep.
 *
 * @param input.reading - The committed row
 * @param input.ports - Provider, clock, notice and optional annotator
 * @returns What happened to the call, and the notice when it could not be delivered
 */
export async function cancelDirectAuthorizationAtProvider(input: {
    readonly reading: {
        readonly subscriptionId: string;
        readonly userId: string | null;
        readonly cardPayer: boolean;
        readonly authorizationId: string | null;
    };
    readonly ports: Pick<
        CancelDirectSubscriptionPorts,
        'provider' | 'clock' | 'beforeCancelNotice' | 'cancellationSeen'
    >;
}): Promise<{
    readonly cancelCall: CancelActiveCall;
    readonly escalated?: 'NO_RECIPIENT' | 'DELIVERY_EXHAUSTED';
}> {
    const { reading, ports } = input;
    if (!reading.cardPayer || !reading.authorizationId) return { cancelCall: 'NOT_APPLICABLE' };
    const annotator = ports.cancellationSeen ?? noCancellationSeenAnnotation;
    try {
        const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
        actStartInstant({ act });
        const read = await ports.provider.readAuthorization({
            authorizationId: reading.authorizationId
        });
        const fresh = assertFreshForAct({ read, act });
        if (fresh.snapshot.status === 'cancelled')
            await recordCancellationSeen({
                annotator,
                subscriptionId: reading.subscriptionId,
                seenAt: fresh.readAt
            });
        else
            await recordAuthorizationSeenAlive({
                annotator,
                subscriptionId: reading.subscriptionId,
                seenAt: fresh.readAt
            });
        let notice: BeforeCancelNoticeStatus | undefined;
        const observedNotice: BeforeCancelNotice = {
            async beforeCancel(args) {
                notice = await ports.beforeCancelNotice.beforeCancel(args);
                return notice;
            }
        };
        const { outcome } = await cancelOurAuthorization(
            {
                subscriptionId: reading.subscriptionId,
                userId: reading.userId,
                authorizationId: reading.authorizationId,
                kind: 'DIRECT_CANCELLATION',
                prior: { read, act }
            },
            { provider: ports.provider, clock: ports.clock, beforeCancelNotice: observedNotice }
        );
        if (outcome === 'CONFIRMED')
            await recordCancellationSeen({
                annotator,
                subscriptionId: reading.subscriptionId,
                seenAt: ports.clock.now()
            });
        const cancelCall = CANCEL_CALL_BY_OUTCOME[outcome];
        const escalated =
            cancelCall !== 'NOTICE_PENDING' &&
            (notice === 'NO_RECIPIENT' || notice === 'DELIVERY_EXHAUSTED')
                ? notice
                : undefined;
        return { cancelCall, ...(escalated ? { escalated } : {}) };
    } catch (error) {
        logger.error(
            {
                subscriptionId: reading.subscriptionId,
                authorizationId: reading.authorizationId,
                error
            },
            'Direct cancellation could not cancel authorization; sweep retries'
        );
        return { cancelCall: 'FAILED' };
    }
}
