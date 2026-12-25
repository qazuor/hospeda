import { OwnerRecurringAddonsResponseSchema, TrialStatusEnum } from '@repo/schemas';
import {
    billingSubscriptionApi,
    type PublishVerticalSlug,
    publishApi
} from '@/lib/api/endpoints-protected';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { parseOwnSubscriptions } from '@/lib/billing/self-cancel';

const TTL_MS = 60_000;

/** The verticals the trial-summary route admits. */
const TRIAL_VERTICALS: readonly PublishVerticalSlug[] = ['accommodation', 'venue', 'experience'];

/** The session facts every read here needs. */
interface AccountReadInput {
    readonly userId: string;
    readonly cookieHeader?: string;
}

/**
 * A per-user read cached for 60 seconds, with concurrent calls coalesced. `read` must not
 * throw: it answers `empty` when it cannot tell (fail closed).
 */
function cachedPerUser<T>({
    empty,
    read
}: {
    readonly empty: T;
    readonly read: (input: { readonly cookieHeader: string }) => Promise<T>;
}): (input: AccountReadInput) => Promise<T> {
    const cache = new Map<string, { readonly value: T; readonly expiresAt: number }>();
    const inflight = new Map<string, Promise<T>>();
    return async ({ userId, cookieHeader }) => {
        if (!userId || !cookieHeader) return empty;
        const cached = cache.get(userId);
        if (cached && cached.expiresAt > Date.now()) return cached.value;
        const pending = inflight.get(userId);
        if (pending) return pending;
        const run = async (): Promise<T> => {
            const value = await read({ cookieHeader });
            // Evict expired entries instead of retaining every account the process has seen.
            for (const [key, entry] of cache) {
                if (entry.expiresAt <= Date.now()) cache.delete(key);
            }
            cache.set(userId, { value, expiresAt: Date.now() + TTL_MS });
            return value;
        };
        const request = run().finally(() => inflight.delete(userId));
        inflight.set(userId, request);
        return request;
    };
}

/** Cached subscription or active add-on presence, scoped by user; failed reads hide the entry. */
export const hasBillingPresence = cachedPerUser<boolean>({
    empty: false,
    read: async ({ cookieHeader }) => {
        try {
            const parsed = parseOwnSubscriptions({
                result: await billingSubscriptionApi.listMine({ cookieHeader })
            });
            if (parsed === null) return false;
            // Only query add-ons when a valid subscription read is empty.
            if (parsed.subscriptions.length > 0) return true;
            const result = await billingAddonApi.listRecurringAddons({ cookieHeader });
            const addons = result.ok
                ? OwnerRecurringAddonsResponseSchema.safeParse(result.data)
                : null;
            return (
                addons?.success === true &&
                addons.data.items.some((item) => item.status === 'ACTIVE')
            );
        } catch {
            return false;
        }
    }
});

/**
 * HOS-3206: the verticals where the account has a running free trial, cached like the billing
 * presence. A vertical whose read fails is left out.
 */
export const readLiveTrialVerticals = cachedPerUser<readonly PublishVerticalSlug[]>({
    empty: [],
    read: async ({ cookieHeader }) => {
        const live = await Promise.all(
            TRIAL_VERTICALS.map(async (vertical) => {
                try {
                    const result = await publishApi.trialSummary({ vertical, cookieHeader });
                    return result.ok && result.data.status === TrialStatusEnum.TRIAL_ACTIVE;
                } catch {
                    return false;
                }
            })
        );
        return TRIAL_VERTICALS.filter((_, index) => live[index]);
    }
});

/**
 * HOS-3206: whether the add-on store and its entry points are open to the account: billing
 * presence OR a running free trial. It gates «Complementos» only, never «Suscripción» nor
 * «Recibos».
 */
export async function canOpenAddonStore(input: AccountReadInput): Promise<boolean> {
    if (await hasBillingPresence(input)) return true;
    return (await readLiveTrialVerticals(input)).length > 0;
}
