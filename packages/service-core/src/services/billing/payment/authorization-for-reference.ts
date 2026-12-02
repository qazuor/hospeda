import { and, eq, getDb, providerLinks, subscriptions } from '@repo/db';
import type { AuthorizationForReference } from '@repo/payments';
import { z } from 'zod';

/** Every authorization we create carries our subscription id as its reference (start, complement). */
const SubscriptionReferenceSchema = z.string().uuid();

/**
 * Builds our lookup from a charge's reference to the authorization we hold for it (HOS-2748).
 *
 * Mercado Pago stopped naming the authorization on a subscription's first charge on 2026-12-01
 * (lie M15). The payment still carries our subscription id as its reference, so the adapter asks
 * this lookup which authorization we hold for that subscription, and then confirms it against the
 * authorization's own charge records before linking. This lookup answers only for:
 *
 * - a reference that is a subscription id (a uuid): a one-time page purchase reference, or
 *   anything else, answers `null` and keeps its routing;
 * - a subscription that HAS a provider link, of THIS provider: a subscription never authorized,
 *   or authorized with another provider, answers `null`.
 *
 * It never decides that a charge belongs to the subscription: the adapter's records check does.
 *
 * @param input.provider - Our provider name in `provider_link.provider` (e.g. `MERCADO_PAGO`)
 * @returns The lookup to hand to the adapter
 */
export function createAuthorizationForReference(input: {
    readonly provider: string;
}): AuthorizationForReference {
    return async ({ reference }) => {
        const parsed = SubscriptionReferenceSchema.safeParse(reference);
        if (!parsed.success) return null;
        const [row] = await getDb()
            .select({ providerId: providerLinks.providerId })
            .from(providerLinks)
            .innerJoin(subscriptions, eq(subscriptions.id, providerLinks.subscriptionId))
            .where(
                and(
                    eq(providerLinks.subscriptionId, parsed.data),
                    eq(providerLinks.provider, input.provider)
                )
            )
            .limit(1);
        return row?.providerId ?? null;
    };
}
