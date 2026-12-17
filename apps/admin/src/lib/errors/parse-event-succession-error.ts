/**
 * Parser for the event-succession refusal (HOS-3086).
 *
 * Linking an event to its next edition can be refused with a 400
 * `VALIDATION_ERROR` whose `error.reason` is one of
 * {@link EventSuccessionErrorReason}: a self-link, a cycle, a missing
 * successor, or a chain past {@link EVENT_SUCCESSION_MAX_DEPTH}. The body
 * carries no validation-details array, so `parseApiValidationErrors` delegates
 * it here and the form shows a localized message under the
 * `succeededByEventId` field instead of the API's English text in a toast.
 *
 * @module parse-event-succession-error
 */

import {
    EVENT_SUCCESSION_MAX_DEPTH,
    EventSuccessionErrorReason,
    type EventSuccessionErrorReasonValue
} from '@repo/schemas';
import { z } from 'zod';

/** The form field the refusal belongs to. */
export const EVENT_SUCCESSION_FIELD = 'succeededByEventId';

const REASONS: readonly string[] = Object.values(EventSuccessionErrorReason);

/** Accepts the full response (`{ success, error }`) or a bare error object. */
const EventSuccessionErrorSchema = z.object({
    success: z.boolean().optional(),
    error: z.object({ reason: z.string() })
});

/** Input for {@link parseEventSuccessionError}. */
export interface ParseEventSuccessionErrorInput {
    /** The raw value caught from a failed API call. */
    readonly error: unknown;
    /** Translation function, normally the `t` from `useTranslations()`. */
    readonly t: (key: string, params?: Record<string, unknown>) => string;
}

/**
 * Maps an event-succession refusal to a localized field error.
 *
 * @param input - Raw error body and translation function.
 * @returns `{ succeededByEventId: message }`, or `{}` when the body is not a
 *   succession refusal.
 */
export function parseEventSuccessionError({
    error,
    t
}: ParseEventSuccessionErrorInput): Record<string, string> {
    const parsed = EventSuccessionErrorSchema.safeParse(error);
    if (!parsed.success || !REASONS.includes(parsed.data.error.reason)) return {};
    const reason = parsed.data.error.reason as EventSuccessionErrorReasonValue;
    return {
        [EVENT_SUCCESSION_FIELD]: t(`admin-entities.eventSuccession.errors.${reason}`, {
            max: EVENT_SUCCESSION_MAX_DEPTH
        })
    };
}
