import { OwnerRecurringAddonsResponseSchema } from '@repo/schemas';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { agreementsApi } from '@/lib/api/endpoints-protected-agreements';
import { parseOwnSubscriptions } from '@/lib/billing/self-cancel';

const TTL_MS = 60_000;
const cache = new Map<
    string,
    { readonly value: boolean; readonly agreementPresence: boolean; readonly expiresAt: number }
>();
const inflight = new Map<string, Promise<boolean>>();

/**
 * Whether the account holds an active add-on or boost, or `null` when the read failed. Unlike
 * {@link hasBillingPresence}, it tells «none» from «unknown».
 *
 * @param input.cookieHeader - The request's cookies.
 * @returns The answer, or `null` when it could not be read.
 */
export async function readHasActiveAddons({
    cookieHeader
}: {
    readonly cookieHeader?: string;
}): Promise<boolean | null> {
    try {
        const result = await billingAddonApi.listRecurringAddons({ cookieHeader });
        const addons = result.ok ? OwnerRecurringAddonsResponseSchema.safeParse(result.data) : null;
        if (addons?.success !== true) return null;
        return (
            addons.data.items.some((item) => item.status === 'ACTIVE') ||
            (addons.data.boosts?.length ?? 0) > 0
        );
    } catch {
        return null;
    }
}

/** Cached subscription, agreement/offer or active add-on presence, scoped by user. */
export async function hasBillingPresence({
    userId,
    cookieHeader,
    agreementPresence
}: {
    readonly userId: string;
    readonly cookieHeader?: string;
    /** A fresh private-page read overrides the agreement cache; null means a failed read, not absence. */
    readonly agreementPresence?: boolean | null;
}): Promise<boolean> {
    if (!userId || !cookieHeader) return false;
    const now = Date.now();
    const cached = cache.get(userId);
    if (cached && cached.expiresAt > now) {
        if (agreementPresence != null) cache.set(userId, { ...cached, agreementPresence });
        return cached.value || (agreementPresence ?? cached.agreementPresence);
    }
    const pending = inflight.get(userId);
    if (pending) {
        const value = await pending;
        const entry = cache.get(userId);
        if (entry && agreementPresence != null) {
            cache.set(userId, { ...entry, agreementPresence });
            return entry.value || agreementPresence;
        }
        return value;
    }
    const read = async (): Promise<boolean> => {
        const readAgreement = async () => {
            if (agreementPresence !== undefined) return agreementPresence ?? false;
            try {
                const result = await agreementsApi.mine({ cookieHeader });
                return result.ok && result.data.agreements.length > 0;
            } catch {
                return false;
            }
        };
        // Independent reads: an unavailable agreement endpoint must not delay starting the old flow.
        const agreementRead = readAgreement();
        let value = false;
        try {
            const parsed = parseOwnSubscriptions({
                result: await billingSubscriptionApi.listMine({ cookieHeader })
            });
            value = parsed !== null && parsed.subscriptions.length > 0;
            // Only query add-ons when a valid subscription read is empty.
            if (parsed !== null && !value) {
                value = (await readHasActiveAddons({ cookieHeader })) === true;
            }
        } catch {
            value = false;
        }
        // Evict expired entries instead of retaining every account the process has seen.
        for (const [key, entry] of cache) {
            if (entry.expiresAt <= Date.now()) cache.delete(key);
        }
        const hasAgreement = await agreementRead;
        cache.set(userId, {
            value,
            agreementPresence: hasAgreement,
            expiresAt: Date.now() + TTL_MS
        });
        return value || hasAgreement;
    };
    const request = read().finally(() => inflight.delete(userId));
    inflight.set(userId, request);
    return request;
}
