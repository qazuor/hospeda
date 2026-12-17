/**
 * @file api/faq-list.ts
 * @description The public FAQ list endpoints of venues and experiences answer
 * `{ success, data: { faqs: [...] } }`. `apiClient` strips only the outer
 * envelope, so their `data` is `{ faqs }`, not the array their consumers read
 * (HOS-962 review round 2). This adapter is the one place that unwraps it.
 */
import type { ApiResult } from './types';

/**
 * Unwraps the `{ faqs }` body of a public FAQ list endpoint into the list.
 * A bare array (an older shape) passes through; any other body is not a list
 * and becomes a failed result, so a caller never mistakes it for "no FAQs".
 *
 * @param params.result - The client result of a FAQ list endpoint.
 * @returns The same result with `data` as the FAQ array (`degraded` kept).
 *
 * @example
 * unwrapFaqListResult({ result: { ok: true, data: { faqs: [faq] } } });
 * // { ok: true, data: [faq] }
 */
export function unwrapFaqListResult({
    result
}: {
    readonly result: ApiResult<unknown>;
}): ApiResult<ReadonlyArray<unknown>> {
    if (!result.ok) return result;
    const { data } = result;
    const list: unknown = Array.isArray(data)
        ? data
        : data !== null && typeof data === 'object'
          ? (data as { readonly faqs?: unknown }).faqs
          : undefined;
    if (!Array.isArray(list)) {
        return { ok: false, error: { status: 502, message: 'Unexpected FAQ list body' } };
    }
    return { ...result, data: list };
}
