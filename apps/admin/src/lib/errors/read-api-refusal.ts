/**
 * @file read-api-refusal.ts
 * @description Reads why the API refused a request (HOS-4154).
 *
 * `ApiError` keeps the JSON of the answer in `body` and does not expose `error.reason`,
 * which is what tells two refusals with the same status apart.
 */

import { z } from 'zod';
import { isApiError } from './api-error';

/** The error envelope of the API. `details` is an array in validation errors. */
const RefusalBodySchema = z.object({
    success: z.literal(false),
    error: z.object({
        code: z.string(),
        reason: z.string().optional(),
        details: z.unknown().optional()
    })
});

const DetailsSchema = z.record(z.string(), z.unknown());

/** Why the API refused a request. */
export interface ApiRefusal {
    readonly status: number;
    /** `error.code`, exactly as the API sent it. */
    readonly code: string;
    /** `error.reason`, or `null` when the refusal has none. */
    readonly reason: string | null;
    /** `error.details` when it is an object, or `null`. */
    readonly details: Readonly<Record<string, unknown>> | null;
}

/**
 * Reads the refusal out of a failed API call.
 *
 * @param error - The value caught from the call.
 * @returns The refusal, or `null` when the error did not come from the API or its body is
 *   not the error envelope (network failure, answer of a proxy).
 *
 * @example
 * ```ts
 * if (readApiRefusal(error)?.reason === 'MODERATION_ALREADY_RESOLVED') refresh();
 * ```
 */
export function readApiRefusal(error: unknown): ApiRefusal | null {
    if (!isApiError(error)) return null;
    const parsed = RefusalBodySchema.safeParse(error.body);
    if (!parsed.success) return null;
    const { code, reason, details } = parsed.data.error;
    const objectDetails = DetailsSchema.safeParse(details);
    return {
        status: error.status,
        code,
        reason: reason ?? null,
        details: objectDetails.success ? objectDetails.data : null
    };
}
