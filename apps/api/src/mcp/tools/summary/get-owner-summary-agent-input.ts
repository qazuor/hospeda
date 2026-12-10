/**
 * @file get-owner-summary-agent-input.ts
 * @description Repairs the input a model sends to `get_owner_summary` from WhatsApp.
 *
 * The schema allows at most one of `period`, `days` and `preset`, but a model
 * fills all three (`{"days":15,"period":"7d","preset":"this_month"}`). Values
 * that are not valid for their own field (placeholders, out of range) are
 * dropped first; of the valid ones the most specific wins: `preset` (a calendar
 * range) over `days` (an exact count) over `period` (the coarse 7d/30d default).
 *
 * Known limitation: a valid-but-invented `preset` (the model filling it with a
 * real value the user never asked for) beats an explicit `days`; nothing in the
 * input tells the two apart, so the precedence is a deliberate heuristic.
 */

import { OWNER_SUMMARY_MAX_DAYS, OWNER_SUMMARY_PRESETS } from './owner-summary-range';
import { OWNER_SUMMARY_PERIODS } from './owner-summary-types';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDays(value: unknown): value is number {
    return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= OWNER_SUMMARY_MAX_DAYS
    );
}

/**
 * Normalizes a model-produced `get_owner_summary` input so at most one of
 * `period`, `days` and `preset` remains. Pure; a non-object is returned
 * untouched (the schema refuses it).
 *
 * @param raw - The raw tool input from the model
 * @returns The input with at most one valid range field
 */
export function normalizeGetOwnerSummaryAgentInput(raw: unknown): unknown {
    if (!isRecord(raw)) {
        return raw;
    }
    const { period, days, preset, ...rest } = raw;
    if ((OWNER_SUMMARY_PRESETS as readonly unknown[]).includes(preset)) {
        return { ...rest, preset };
    }
    if (validDays(days)) {
        return { ...rest, days };
    }
    if ((OWNER_SUMMARY_PERIODS as readonly unknown[]).includes(period)) {
        return { ...rest, period };
    }
    return rest;
}
