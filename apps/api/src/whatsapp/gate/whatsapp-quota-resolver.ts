import type { getMonthlyCallCount as GetMonthlyCallCount } from '@repo/ai-core';
import { isUnlimitedLimit, VerticalEnum } from '@repo/schemas';
import { type EffectiveSetPort, isGranted } from '@repo/verticals';
import {
    AI_ENTITLEMENT_KEY_BY_FEATURE,
    AI_LIMIT_KEY_BY_FEATURE
} from '../../utils/listing-access/ai-quota-catalog';

/**
 * Verticals whose plan (or add-on, or grant) can carry the WhatsApp assistant.
 * The tourist and partner verticals have no listings to manage, so the
 * assistant is not offered there.
 */
const WHATSAPP_VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;

const ENTITLEMENT_KEY = AI_ENTITLEMENT_KEY_BY_FEATURE.whatsapp_assistant;
const LIMIT_KEY = AI_LIMIT_KEY_BY_FEATURE.whatsapp_assistant;

/** Ports the resolver reads through; injected so tests use fakes. */
export interface WhatsAppQuotaDeps {
    /** Effective-set reader (plan + add-on + grants already folded in). */
    readonly effectiveSet: EffectiveSetPort;
    /** Monthly AI call counter (`@repo/ai-core`). */
    readonly getMonthlyCallCount: typeof GetMonthlyCallCount;
}

/** Input of {@link resolveWhatsAppQuota}. */
export interface ResolveWhatsAppQuotaInput {
    /** The person whose WhatsApp quota is resolved. */
    readonly userId: string;
    /** Reference instant that selects the counted month. */
    readonly now: Date;
    /** Injected ports. */
    readonly deps: WhatsAppQuotaDeps;
}

/** The person's cross-vertical WhatsApp quota. */
export interface WhatsAppQuota {
    /** Whether at least one vertical grants `whatsapp_assistant_access`. */
    readonly hasAccess: boolean;
    /** Monthly limit: sum over verticals with access, or `'unlimited'`. `0` without access. */
    readonly limit: number | 'unlimited';
    /** Interactions already counted this month (one counter per person). `0` without access. */
    readonly count: number;
    /** Verticals where the entitlement is granted. */
    readonly verticalsWithAccess: readonly VerticalEnum[];
}

/**
 * Resolves the WhatsApp assistant quota of one person across verticals.
 *
 * Owner decision (HOS-2185 spec 6.7): the limit is the SUM of the per-vertical
 * `max_whatsapp_interactions_per_month` of every vertical where the person
 * holds `whatsapp_assistant_access`, and a SINGLE counter covers all their
 * interactions. A limit row in a vertical without access never counts. Any
 * unlimited limit makes the whole quota unlimited (absorbing). The catalog
 * aggregation is untouched: this only combines the per-vertical results.
 *
 * Reads the effective set once per vertical. A future trial limit key adds a
 * second term to the per-vertical `limit` computation.
 *
 * @param input - See {@link ResolveWhatsAppQuotaInput}
 * @returns The resolved quota
 *
 * @example
 * ```ts
 * const quota = await resolveWhatsAppQuota({ userId, now: new Date(), deps });
 * if (quota.hasAccess && (quota.limit === 'unlimited' || quota.count < quota.limit)) { ... }
 * ```
 */
export async function resolveWhatsAppQuota(
    input: ResolveWhatsAppQuotaInput
): Promise<WhatsAppQuota> {
    const { userId, now, deps } = input;

    const perVertical = await Promise.all(
        WHATSAPP_VERTICALS.map(async (vertical) => {
            const effective = await deps.effectiveSet({ userId, vertical });
            if (!isGranted({ effective, key: ENTITLEMENT_KEY, userId, vertical })) return null;
            const raw = effective.limits.get({ key: LIMIT_KEY, userId, vertical }) ?? 0;
            return { vertical, limit: raw };
        })
    );
    const granted = perVertical.filter((entry) => entry !== null);

    if (granted.length === 0) {
        return { hasAccess: false, limit: 0, count: 0, verticalsWithAccess: [] };
    }

    const count = await deps.getMonthlyCallCount({
        userId,
        features: ['whatsapp_assistant'],
        now
    });
    const verticalsWithAccess = granted.map((entry) => entry.vertical);
    const unlimited = granted.some((entry) => isUnlimitedLimit({ value: entry.limit }));
    const limit = unlimited ? 'unlimited' : granted.reduce((sum, entry) => sum + entry.limit, 0);

    return { hasAccess: true, limit, count, verticalsWithAccess };
}
