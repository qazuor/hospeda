import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    desc,
    eq,
    getDb,
    idempotencyKeys,
    type KeepSelection,
    providerLinks,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { replacePendingAttempt } from './replace-pending-attempt.service.js';
import { isNotAppliedCreationResult } from './resolve-live-commitment.js';
import type { BeforeCancelNotice } from './start-subscription.service.js';

const logger = createLogger('succession-replace-unapplied');

/**
 * Replaces an eligible unapplied successor and hands back the choice it held, for the row that takes
 * its place; `null` leaves the ordinary 409 path intact.
 */
export async function replaceUnappliedSuccessor(
    input: {
        readonly predecessorId: string;
        readonly billingOptionId: string;
        readonly userId: string;
    },
    ports: {
        readonly provider: Parameters<typeof replacePendingAttempt>[1]['provider'];
        readonly clock: Clock;
        readonly beforeCancelNotice: BeforeCancelNotice;
    }
): Promise<{ readonly keepSelection: KeepSelection | null } | null> {
    const [row] = await getDb()
        .select({
            subscription: subscriptions,
            idempotencyKey: idempotencyKeys,
            providerLink: providerLinks
        })
        .from(subscriptions)
        .leftJoin(
            idempotencyKeys,
            and(
                eq(idempotencyKeys.subjectId, subscriptions.id),
                eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
            )
        )
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(
            and(
                eq(subscriptions.succeedsId, input.predecessorId),
                eq(subscriptions.status, 'PENDING_AUTHORIZATION')
            )
        )
        .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key))
        .limit(1);
    if (!row) return null;
    const { subscription, idempotencyKey, providerLink } = row;
    if (subscription.class !== 'PRINCIPAL' || subscription.paymentMethod !== 'CARD') return null;
    if (subscription.billingOptionId !== input.billingOptionId) return null;
    if (
        !idempotencyKey ||
        idempotencyKey.completedAt === null ||
        !isNotAppliedCreationResult(idempotencyKey.result)
    )
        return null;
    const authorizationId = isNotAppliedCreationResult(idempotencyKey.result)
        ? (idempotencyKey.result as { authorizationId: string }).authorizationId
        : undefined;
    if (!providerLink || providerLink.providerId !== authorizationId) {
        logger.error(
            { subscriptionId: subscription.id },
            'Unapplied successor has an inconsistent provider link'
        );
        return null;
    }
    const windowEndsAt = subscription.authorizationWindowEndsAt;
    if (!windowEndsAt || ports.clock.now().getTime() >= windowEndsAt.getTime()) return null;

    try {
        await replacePendingAttempt(
            {
                commitment: { subscription, idempotencyKey, providerLink },
                userId: input.userId,
                predecessorId: input.predecessorId
            },
            ports
        );
    } catch (error) {
        if (
            error instanceof ServiceError &&
            (error.reason === 'COMMITMENT_TAKEN' || error.reason === 'PREVIOUS_ATTEMPT_IN_PROGRESS')
        )
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'A succession is already in progress',
                undefined,
                'SUCCESSION_IN_PROGRESS'
            );
        throw error;
    }
    return { keepSelection: subscription.keepSelection };
}
