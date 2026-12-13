/**
 * WhatsApp assistant usage, as the panel shows it (HOS-2185 T-049, spec 8;
 * HOS-2783 spec 6.8: totals plus the per-term breakdown).
 *
 * A thin mapping over {@link resolveWhatsAppQuota}: the same resolver the gate
 * decides with, fed the same real ports, so the number the owner reads is the
 * number the gate enforces. The month is the Argentina calendar month of `now`,
 * selected by the counter port exactly as in the gate.
 *
 * @module whatsapp/gate/whatsapp-usage-status
 */

import type { WhatsAppUsage } from '@repo/schemas';
import { createDefaultWhatsAppQuotaDeps } from './whatsapp-assistant-gate';
import {
    resolveWhatsAppQuota,
    type WhatsAppQuota,
    type WhatsAppQuotaDeps
} from './whatsapp-quota-resolver';
import {
    buildWhatsAppUsageBreakdown,
    createDefaultWhatsAppUsageSourceDeps,
    type WhatsAppUsageSourceDeps
} from './whatsapp-usage-sources';

/** Access and usage of one person this month. */
export interface WhatsAppUsageStatus {
    /** Whether a plan, add-on or grant gives the person the assistant. */
    readonly hasAccess: boolean;
    /** Whether the add-on can be offered: true exactly when there is no access. */
    readonly addonAvailable: boolean;
    /** Interactions used against the limit; `0` of `0` without access. */
    readonly usage: WhatsAppUsage;
}

/**
 * The count the panel shows: what the VISIBLE terms consumed, the way the gate
 * reads it (`limit - remaining` per term, so an overdrawn term clamps at its
 * limit). A 0-limit term is hidden and never counts, even though the monthly
 * one sees every unattributed `ai_usage` row; an unlimited term counts all it
 * used.
 *
 * @param input - The resolved quota.
 * @returns The displayed count; `count = limit - remaining` whenever limited.
 */
export function visibleWhatsAppUsageCount(input: { readonly quota: WhatsAppQuota }): number {
    return input.quota.terms.reduce((sum, term) => {
        if (term.limit === 'unlimited') return sum + term.used;
        if (term.limit <= 0) return sum;
        return sum + Math.min(term.used, term.limit);
    }, 0);
}

/** Input of {@link getWhatsAppUsageStatus}. */
export interface GetWhatsAppUsageStatusInput {
    /** The person whose usage is read. */
    readonly userId: string;
    /** Reference instant that selects the counted month. */
    readonly now: Date;
    /** Injected quota ports; the real ones when omitted. */
    readonly deps?: WhatsAppQuotaDeps;
    /** Injected breakdown ports (HOS-2783); the real ones when omitted. */
    readonly sourceDeps?: WhatsAppUsageSourceDeps;
}

/**
 * Reads the WhatsApp assistant access and usage of one person this month.
 *
 * @param input - See {@link GetWhatsAppUsageStatusInput}
 * @returns Access, add-on availability and `{ count, limit }`
 *
 * @example
 * ```ts
 * const { usage } = await getWhatsAppUsageStatus({ userId, now: new Date() });
 * // usage: { count: 12, limit: 400, remaining: 388, period, terms }
 * ```
 */
export async function getWhatsAppUsageStatus(
    input: GetWhatsAppUsageStatusInput
): Promise<WhatsAppUsageStatus> {
    const { userId, now } = input;
    const deps = input.deps ?? createDefaultWhatsAppQuotaDeps();

    const quota = await resolveWhatsAppQuota({ userId, now, deps });
    const breakdown = await buildWhatsAppUsageBreakdown({
        userId,
        quota,
        deps: input.sourceDeps ?? createDefaultWhatsAppUsageSourceDeps()
    });

    return {
        hasAccess: quota.hasAccess,
        addonAvailable: !quota.hasAccess,
        usage: {
            count: visibleWhatsAppUsageCount({ quota }),
            limit: quota.limit,
            remaining: breakdown.remaining,
            period: breakdown.period,
            terms: [...breakdown.terms]
        }
    };
}
