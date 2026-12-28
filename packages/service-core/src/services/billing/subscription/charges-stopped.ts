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
import { alias } from 'drizzle-orm/pg-core';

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
 * A child of an agreement has no authorization of its own: it counts through its payer, so an
 * agreement ended without a confirmed cancellation leaves every vertical it covered unconfirmed.
 *
 * @param input.userId - The owner.
 * @param input.vertical - Restricts the read to one vertical.
 * @returns The verticals with at least one unconfirmed charge.
 */
export async function readUnstoppedChargeVerticals(input: {
    readonly userId: string;
    readonly vertical?: string;
}): Promise<ReadonlySet<string>> {
    const payer = alias(subscriptions, 'agreement_payer');
    const payerLink = alias(providerLinks, 'agreement_payer_link');
    const rows = await getDb()
        .select({ vertical: subscriptions.vertical })
        .from(subscriptions)
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .leftJoin(addonInstances, eq(addonInstances.complementSubscriptionId, subscriptions.id))
        .leftJoin(payer, eq(payer.id, subscriptions.payerSubscriptionId))
        .leftJoin(payerLink, eq(payerLink.subscriptionId, payer.id))
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                input.vertical ? eq(subscriptions.vertical, input.vertical) : undefined,
                or(
                    and(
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
                    ),
                    and(
                        eq(subscriptions.paymentMethod, 'AGREEMENT'),
                        eq(payer.paymentMethod, 'CARD'),
                        eq(payer.status, 'CANCELLED'),
                        isNull(payerLink.cancelledSeenAt)
                    )
                )
            )
        )
        .groupBy(subscriptions.vertical);
    return new Set(rows.flatMap(({ vertical }) => (vertical ? [vertical] : [])));
}

/**
 * Whether nothing cancelled of the owner in this vertical can charge again. It fails closed and
 * never throws, because it runs after the cancellation was committed. An agreement payer has no
 * vertical: its caller passes the ones its lines cover, and all of them have to be confirmed.
 *
 * @param input.userId - The owner, when the subscription has one.
 * @param input.vertical - The vertical of the cancelled subscription; `null` for an agreement.
 * @param input.agreementVerticals - The verticals of a cancelled agreement, instead of `vertical`.
 * @returns `true` only when every authorization was read as cancelled.
 */
export async function resolveChargesStopped(input: {
    readonly userId: string | null;
    readonly vertical: string | null;
    readonly agreementVerticals?: readonly string[];
}): Promise<boolean> {
    const { userId, vertical } = input;
    const verticals = input.agreementVerticals ?? (vertical ? [vertical] : []);
    if (!userId || verticals.length === 0) return false;
    try {
        const unstopped = await readUnstoppedChargeVerticals({
            userId,
            ...(verticals.length === 1 ? { vertical: verticals[0] } : {})
        });
        return !verticals.some((covered) => unstopped.has(covered));
    } catch (error) {
        logger.error({ userId, verticals, error }, 'Could not read whether the charges stopped');
        return false;
    }
}
