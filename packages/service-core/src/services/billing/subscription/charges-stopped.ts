import {
    addonInstances,
    and,
    eq,
    getDb,
    isNotNull,
    isNull,
    or,
    providerLinks,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';

const logger = createLogger('charges-stopped');

/**
 * The verticals where a cancelled subscription of the owner may still charge. One rule for every
 * reader: each cancelled card principal and each cancelled recurring add-on needs a provider read
 * that saw its authorization cancelled (`provider_link.cancelled_seen_at`). A principal without a
 * provider link counts as unconfirmed; an add-on without one had no authorization to cancel.
 *
 * Add-ons are grouped by the vertical of their own subscription, because an instance does not
 * name the principal it ended with. It never calls the provider.
 *
 * @param input.userId - The owner.
 * @param input.vertical - Restricts the read to one vertical.
 * @returns The verticals with at least one unconfirmed charge.
 */
export async function readUnstoppedChargeVerticals(input: {
    readonly userId: string;
    readonly vertical?: string;
}): Promise<ReadonlySet<string>> {
    const rows = await getDb()
        .select({ vertical: subscriptions.vertical })
        .from(subscriptions)
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .leftJoin(addonInstances, eq(addonInstances.complementSubscriptionId, subscriptions.id))
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                input.vertical ? eq(subscriptions.vertical, input.vertical) : undefined,
                eq(subscriptions.paymentMethod, 'CARD'),
                isNull(providerLinks.cancelledSeenAt),
                or(
                    and(
                        eq(subscriptions.class, 'PRINCIPAL'),
                        eq(subscriptions.status, 'CANCELLED')
                    ),
                    and(
                        eq(subscriptions.class, 'COMPLEMENTO'),
                        isNotNull(providerLinks.id),
                        or(
                            eq(subscriptions.status, 'CANCELLED'),
                            eq(addonInstances.status, 'CANCELLED')
                        )
                    )
                )
            )
        )
        .groupBy(subscriptions.vertical);
    return new Set(rows.flatMap(({ vertical }) => (vertical ? [vertical] : [])));
}

/**
 * Whether nothing cancelled of the owner in this vertical can charge again. It fails closed and
 * never throws, because it runs after the cancellation was committed.
 *
 * @param input.userId - The owner, when the subscription has one.
 * @param input.vertical - The vertical of the cancelled subscription.
 * @returns `true` only when every authorization was read as cancelled.
 */
export async function resolveChargesStopped(input: {
    readonly userId: string | null;
    readonly vertical: string | null;
}): Promise<boolean> {
    const { userId, vertical } = input;
    if (!userId || !vertical) return false;
    try {
        return !(await readUnstoppedChargeVerticals({ userId, vertical })).has(vertical);
    } catch (error) {
        logger.error({ userId, vertical, error }, 'Could not read whether the charges stopped');
        return false;
    }
}
