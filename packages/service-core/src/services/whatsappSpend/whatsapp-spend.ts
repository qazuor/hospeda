import type { WhatsAppSpendCategory } from '@repo/schemas';

/**
 * Pure spend arithmetic of the WhatsApp spend alert (HOS-3020).
 *
 * Meta reports what it charges for, not how much: the spend is an estimate,
 * billable delivered messages times the price the owner loaded per category.
 */

/** Billable delivered messages of one Meta pricing category. */
export interface WhatsAppBillableCount {
    readonly category: string;
    readonly messages: number;
}

/** Estimated spend of a set of billable messages. */
export interface WhatsAppSpendEstimate {
    readonly categories: WhatsAppSpendCategory[];
    readonly estimatedSpendMicroUsd: number;
    readonly billableMessages: number;
    /** Billable messages whose category has no price: not part of the estimate. */
    readonly unpricedMessages: number;
}

/**
 * Prices the billable messages of a month.
 *
 * @param input.counts - Billable delivered messages per category.
 * @param input.pricesMicroUsd - Price of one message per category.
 * @returns The estimate, with unpriced messages counted apart.
 *
 * @example
 * ```ts
 * estimateWhatsAppSpend({ counts: [{ category: 'utility', messages: 2 }], pricesMicroUsd: { utility: 5 } });
 * // estimatedSpendMicroUsd: 10
 * ```
 */
export function estimateWhatsAppSpend(input: {
    readonly counts: readonly WhatsAppBillableCount[];
    readonly pricesMicroUsd: Readonly<Record<string, number>>;
}): WhatsAppSpendEstimate {
    const categories = input.counts.map(({ category, messages }): WhatsAppSpendCategory => {
        const priceMicroUsd = Object.hasOwn(input.pricesMicroUsd, category)
            ? (input.pricesMicroUsd[category] as number)
            : null;
        return {
            category,
            messages,
            priceMicroUsd,
            spendMicroUsd: messages * (priceMicroUsd ?? 0)
        };
    });
    return {
        categories,
        estimatedSpendMicroUsd: categories.reduce((sum, row) => sum + row.spendMicroUsd, 0),
        billableMessages: categories.reduce((sum, row) => sum + row.messages, 0),
        unpricedMessages: categories.reduce(
            (sum, row) => sum + (row.priceMicroUsd === null ? row.messages : 0),
            0
        )
    };
}
