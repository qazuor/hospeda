/**
 * @file get-owner-summary-agent-input.ts
 * @description The single-field contract the WhatsApp agent sees for
 * `get_owner_summary`.
 *
 * The real tool takes one of `period`, `days` and `preset`. A non-strict model
 * fills all three with invented values (`{"days":15,"period":"7d","preset":"this_month"}`
 * for "los últimos 15 días") and no precedence rule can tell which one it meant.
 * So the agent is shown ONE field, `range`, and the adapter maps it onto exactly
 * one real field. The MCP schema is untouched and stays strict.
 *
 * Accepted `range` values (all derived from the tool's own constants):
 * - a period (`7d`, `30d`) maps to `period`;
 * - `<N>d` with N from 1 to `OWNER_SUMMARY_MAX_DAYS` maps to `days`;
 * - `this_month` and `previous_month` (alias `last_month`) map to `preset`.
 */

import { z } from 'zod';
import { OWNER_SUMMARY_MAX_DAYS, OWNER_SUMMARY_PRESETS } from './owner-summary-range';
import { OWNER_SUMMARY_PERIODS } from './owner-summary-types';

/** Alias the model may use for `previous_month`. */
const LAST_MONTH_ALIAS = 'last_month';

const DAYS_PATTERN = /^(\d{1,4})d$/;

/** What the model is told about `range`, built from the tool's constants. */
export const OWNER_SUMMARY_RANGE_DESCRIPTION = `The period to summarize. One value: "${OWNER_SUMMARY_PERIODS.join('", "')}" or any "<N>d" with N from 1 to ${OWNER_SUMMARY_MAX_DAYS} (the last N days, today included, e.g. "15d"), "${OWNER_SUMMARY_PRESETS[0]}" (day 1 of the current month up to today) or "${OWNER_SUMMARY_PRESETS[1]}" (the whole previous month; "${LAST_MONTH_ALIAS}" also works). Leave it out when the user did not ask for a period: it defaults to the last 30 days. More than ${OWNER_SUMMARY_MAX_DAYS} days is not available: say so, do not round.`;

/** Result of mapping a `range` onto the real input. */
export type OwnerSummaryRangeParse =
    | { readonly ok: true; readonly input: Record<string, unknown> }
    | { readonly ok: false; readonly message: string };

/**
 * Maps a `range` string onto exactly one of `period`, `days` and `preset`.
 *
 * @param range - Raw value the model sent
 * @returns The real tool input, or a message the model can retry on
 */
export function parseOwnerSummaryRange(range: string): OwnerSummaryRangeParse {
    const value = range.trim().toLowerCase();
    if ((OWNER_SUMMARY_PERIODS as readonly string[]).includes(value)) {
        return { ok: true, input: { period: value } };
    }
    if ((OWNER_SUMMARY_PRESETS as readonly string[]).includes(value)) {
        return { ok: true, input: { preset: value } };
    }
    if (value === LAST_MONTH_ALIAS) {
        return { ok: true, input: { preset: 'previous_month' } };
    }
    const match = DAYS_PATTERN.exec(value);
    if (match !== null) {
        const days = Number(match[1]);
        if (days >= 1 && days <= OWNER_SUMMARY_MAX_DAYS) {
            return { ok: true, input: { days } };
        }
        return {
            ok: false,
            message: `range "${range}" is out of bounds: the last N days must have N from 1 to ${OWNER_SUMMARY_MAX_DAYS}`
        };
    }
    return {
        ok: false,
        message: `range "${range}" is not valid. Use "${OWNER_SUMMARY_PERIODS.join('", "')}", "<N>d" (N from 1 to ${OWNER_SUMMARY_MAX_DAYS}), "${OWNER_SUMMARY_PRESETS.join('", "')}" or "${LAST_MONTH_ALIAS}"`
    };
}

/** The schema the agent model sees: one optional `range`. */
export const GetOwnerSummaryAgentSchema = z
    .object({ range: z.string().optional().describe(OWNER_SUMMARY_RANGE_DESCRIPTION) })
    .strict()
    .superRefine((input, ctx) => {
        if (input.range === undefined) {
            return;
        }
        const parsed = parseOwnerSummaryRange(input.range);
        if (!parsed.ok) {
            ctx.addIssue({ code: 'custom', path: ['range'], message: parsed.message });
        }
    });

/**
 * Maps a parsed agent input onto the real `get_owner_summary` input.
 *
 * @param parsed - Output of {@link GetOwnerSummaryAgentSchema}
 * @returns `{}` (last 30 days) without a range, else exactly one range field
 */
export function toGetOwnerSummaryInput(parsed: Record<string, unknown>): Record<string, unknown> {
    const { range } = parsed;
    if (typeof range !== 'string') {
        return {};
    }
    const mapped = parseOwnerSummaryRange(range);
    return mapped.ok ? mapped.input : parsed;
}
