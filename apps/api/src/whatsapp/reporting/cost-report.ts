/**
 * Staff pilot cost report of the WhatsApp assistant (HOS-2185 T-050, spec 6.7,
 * G-6): per person and per Argentina calendar month, the interactions, the LLM
 * cost and the delivered service messages Meta charges for.
 *
 * Sources:
 * - interactions: `ai_usage` rows of feature `whatsapp_assistant` (one per
 *   answered message), never the model steps;
 * - LLM cost: the sum of `cost_estimate_micro_usd` over the
 *   `whatsapp_assistant_step` rows (one per model call) PLUS the
 *   `whatsapp_transcription` rows (one per voice-note speech-to-text call,
 *   HOS-2923), which count in `llmCalls` too;
 * - Meta: outbound messages Meta reports as `delivered` or `read`. The price
 *   per message is NOT in the code (G7, spec OQ-4): the caller passes it, and
 *   without it the Meta cost columns stay `null`. Meta's free service tier
 *   (per number, not per person) is deliberately NOT applied, so the Meta cost
 *   is an upper bound; the month total of delivered messages over the whole
 *   number is reported next to it so staff can discount the tier by hand.
 *
 * @module whatsapp/reporting/cost-report
 */

import { getQuotaMonthRangeForYearMonth, getUsageByUser } from '@repo/ai-core';
import { whatsappOutboundMessageModel } from '@repo/db';
import type { WhatsAppCostReportBaseRow, WhatsAppCostReportSummary } from '@repo/schemas';
import { WHATSAPP_INTERACTION_FEATURE, WHATSAPP_STEP_FEATURE } from '../agent/conversation-handler';
import { WHATSAPP_TRANSCRIPTION_FEATURE } from '../agent/voice-note';

/** One `ai_usage` aggregate row of a person, as `getUsageByUser` returns it. */
export interface CostReportUsageRow {
    /** The person, or `null` for anonymised rows of a deleted user. */
    readonly userId: string | null;
    readonly calls: number;
    readonly costMicroUsd: number;
}

/** Delivered service messages of one person. */
export interface CostReportDeliveredRow {
    readonly userId: string;
    readonly delivered: number;
}

/** Input of {@link buildWhatsAppCostReport}. */
export interface BuildWhatsAppCostReportInput {
    /** `ai_usage` aggregate of feature `whatsapp_assistant`. */
    readonly interactions: readonly CostReportUsageRow[];
    /** `ai_usage` aggregate of feature `whatsapp_assistant_step`. */
    readonly steps: readonly CostReportUsageRow[];
    /** `ai_usage` aggregate of feature `whatsapp_transcription`; added to the LLM cost and calls. */
    readonly transcriptions?: readonly CostReportUsageRow[];
    /** Delivered or read outbound messages per person. */
    readonly delivered: readonly CostReportDeliveredRow[];
    /** Price of one delivered message in micro-USD; absent leaves Meta cost `null`. */
    readonly metaMessagePriceMicroUsd?: number;
}

/** Ports of {@link loadWhatsAppCostReport}; injected so tests use fakes. */
export interface WhatsAppCostReportDeps {
    readonly getUsageByUser: (input: {
        readonly year: number;
        readonly month: number;
        readonly feature: string;
    }) => Promise<readonly CostReportUsageRow[]>;
    readonly countDeliveredByUser: (input: {
        readonly from: Date;
        readonly to: Date;
    }) => Promise<readonly CostReportDeliveredRow[]>;
    /** Delivered or read messages of the whole number, linked to a person or not. */
    readonly countDeliveredTotal: (input: {
        readonly from: Date;
        readonly to: Date;
    }) => Promise<number>;
}

/** Input of {@link loadWhatsAppCostReport}. */
export interface LoadWhatsAppCostReportInput {
    /** Calendar year of the report. */
    readonly year: number;
    /** 1-based calendar month of the report. */
    readonly month: number;
    /** Price of one delivered message in micro-USD; absent leaves Meta cost `null`. */
    readonly metaMessagePriceMicroUsd?: number;
    /** Injected ports; the real ones when omitted. */
    readonly deps?: WhatsAppCostReportDeps;
}

/** The real ports: the `ai_usage` reporting helper and the outbound message model. */
export function createDefaultWhatsAppCostReportDeps(): WhatsAppCostReportDeps {
    return {
        getUsageByUser: (input) => getUsageByUser(input),
        countDeliveredByUser: (input) => whatsappOutboundMessageModel.countDeliveredByUser(input),
        countDeliveredTotal: (input) => whatsappOutboundMessageModel.countDeliveredTotal(input)
    };
}

/** Key of a person in the merge maps; `null` (deleted user) gets its own bucket. */
const ANONYMISED_KEY = 'anonymised';

/** Rounds `total / count` to an integer micro-USD, or `null` with nothing to divide by. */
function perInteraction({ total, count }: { readonly total: number; readonly count: number }) {
    return count === 0 ? null : Math.round(total / count);
}

/**
 * Merges the three sources into one row per person.
 *
 * Rows are ordered by interactions, then LLM cost (both descending), then
 * `userId` (the anonymised bucket first among equals). The order is total, so
 * pages never repeat or skip a person.
 *
 * @param input - See {@link BuildWhatsAppCostReportInput}
 * @returns One row per person that has any activity in the month
 *
 * @example
 * ```ts
 * buildWhatsAppCostReport({ interactions, steps, delivered, metaMessagePriceMicroUsd: 500 });
 * ```
 */
export function buildWhatsAppCostReport(
    input: BuildWhatsAppCostReportInput
): readonly WhatsAppCostReportBaseRow[] {
    const { interactions, steps, transcriptions = [], delivered, metaMessagePriceMicroUsd } = input;
    const people = new Map<string, { userId: string | null }>();
    const touch = (userId: string | null): string => {
        const key = userId ?? ANONYMISED_KEY;
        if (!people.has(key)) people.set(key, { userId });
        return key;
    };

    const interactionsByKey = new Map<string, number>();
    for (const row of interactions) {
        const key = touch(row.userId);
        interactionsByKey.set(key, (interactionsByKey.get(key) ?? 0) + row.calls);
    }
    const stepsByKey = new Map<string, { calls: number; costMicroUsd: number }>();
    for (const row of [...steps, ...transcriptions]) {
        const key = touch(row.userId);
        const current = stepsByKey.get(key) ?? { calls: 0, costMicroUsd: 0 };
        stepsByKey.set(key, {
            calls: current.calls + row.calls,
            costMicroUsd: current.costMicroUsd + row.costMicroUsd
        });
    }
    const deliveredByKey = new Map<string, number>();
    for (const row of delivered) {
        const key = touch(row.userId);
        deliveredByKey.set(key, (deliveredByKey.get(key) ?? 0) + row.delivered);
    }

    const rows = [...people.entries()].map(([key, { userId }]): WhatsAppCostReportBaseRow => {
        const interactionCount = interactionsByKey.get(key) ?? 0;
        const step = stepsByKey.get(key) ?? { calls: 0, costMicroUsd: 0 };
        const deliveredCount = deliveredByKey.get(key) ?? 0;
        const metaCostMicroUsd =
            metaMessagePriceMicroUsd === undefined
                ? null
                : deliveredCount * metaMessagePriceMicroUsd;
        return {
            userId,
            interactions: interactionCount,
            llmCalls: step.calls,
            llmCostMicroUsd: step.costMicroUsd,
            deliveredServiceMessages: deliveredCount,
            metaCostMicroUsd,
            llmCostPerInteractionMicroUsd: perInteraction({
                total: step.costMicroUsd,
                count: interactionCount
            }),
            totalCostPerInteractionMicroUsd:
                metaCostMicroUsd === null
                    ? null
                    : perInteraction({
                          total: step.costMicroUsd + metaCostMicroUsd,
                          count: interactionCount
                      })
        };
    });

    return rows.sort(
        (a, b) =>
            b.interactions - a.interactions ||
            b.llmCostMicroUsd - a.llmCostMicroUsd ||
            compareUserIds({ a: a.userId, b: b.userId })
    );
}

/** Ascending `userId` order with the anonymised bucket (`null`) first. */
function compareUserIds({ a, b }: { readonly a: string | null; readonly b: string | null }) {
    if (a === b) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    return a < b ? -1 : 1;
}

/** Result of {@link loadWhatsAppCostReport}. */
export interface LoadedWhatsAppCostReport {
    /** One row per person, in report order (not paginated, no identity yet). */
    readonly rows: readonly WhatsAppCostReportBaseRow[];
    /** Delivered or read messages of the whole number in the month, linked to a person or not. */
    readonly totalDeliveredServiceMessages: number;
}

/** Why the Meta cost columns are an upper bound; shown next to the month total. */
export const META_COST_UPPER_BOUND_NOTE =
    "Meta cost is an upper bound: it prices every delivered service message at the given price and does not subtract Meta's monthly free service-message tier, which applies per phone number, not per person.";

/**
 * Builds the month-wide summary of the report.
 *
 * @param input - The reported `YYYY-MM` month and the month total of delivered service messages
 * @returns The summary, always flagged as an upper bound for Meta cost
 *
 * @example
 * ```ts
 * buildWhatsAppCostReportSummary({ month: '2026-11', totalDeliveredServiceMessages: 120 });
 * ```
 */
export function buildWhatsAppCostReportSummary(input: {
    readonly month: string;
    readonly totalDeliveredServiceMessages: number;
}): WhatsAppCostReportSummary {
    return {
        month: input.month,
        totalDeliveredServiceMessages: input.totalDeliveredServiceMessages,
        metaCostIsUpperBound: true,
        metaCostNote: META_COST_UPPER_BOUND_NOTE
    };
}

/**
 * Loads the cost report of one Argentina calendar month.
 *
 * @param input - See {@link LoadWhatsAppCostReportInput}
 * @returns The rows ordered as {@link buildWhatsAppCostReport} and the month total of delivered messages
 *
 * @example
 * ```ts
 * const { rows, totalDeliveredServiceMessages } = await loadWhatsAppCostReport({ year: 2026, month: 11 });
 * ```
 */
export async function loadWhatsAppCostReport(
    input: LoadWhatsAppCostReportInput
): Promise<LoadedWhatsAppCostReport> {
    const { year, month, metaMessagePriceMicroUsd } = input;
    const deps = input.deps ?? createDefaultWhatsAppCostReportDeps();
    const { monthStart, monthEnd } = getQuotaMonthRangeForYearMonth({ year, month });

    const [interactions, steps, transcriptions, delivered, totalDeliveredServiceMessages] =
        await Promise.all([
            deps.getUsageByUser({ year, month, feature: WHATSAPP_INTERACTION_FEATURE }),
            deps.getUsageByUser({ year, month, feature: WHATSAPP_STEP_FEATURE }),
            deps.getUsageByUser({ year, month, feature: WHATSAPP_TRANSCRIPTION_FEATURE }),
            deps.countDeliveredByUser({ from: monthStart, to: monthEnd }),
            deps.countDeliveredTotal({ from: monthStart, to: monthEnd })
        ]);

    return {
        rows: buildWhatsAppCostReport({
            interactions,
            steps,
            transcriptions,
            delivered,
            metaMessagePriceMicroUsd
        }),
        totalDeliveredServiceMessages
    };
}
