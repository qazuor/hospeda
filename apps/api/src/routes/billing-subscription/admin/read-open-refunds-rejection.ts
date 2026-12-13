import { z } from 'zod';

/**
 * Shape of the `REFUND_CREATE` idempotency result of a provider rejection. `message` and `code`
 * are optional on purpose: keys written before the rejection reason was recorded hold only
 * `{ code, outcome }`, and a refund the provider really rejected must still be listed (HOS-2893).
 */
const rejectionResultSchema = z.object({
    outcome: z.literal('REJECTED'),
    code: z.string().max(64).nullable().optional(),
    message: z.string().max(500).nullable().optional(),
    cause: z.unknown().optional()
});

function rejectionDetail(cause: unknown): string | null {
    const parsed = z
        .object({
            httpStatus: z.number().int().optional(),
            message: z.string().optional(),
            error: z.string().optional(),
            cause: z
                .array(z.object({ description: z.string().optional() }).passthrough())
                .optional()
        })
        .passthrough()
        .safeParse(cause);
    let detail: string | null = null;
    let status: number | undefined;
    if (parsed.success) {
        const value = parsed.data;
        detail = value.message ?? value.error ?? value.cause?.[0]?.description ?? null;
        status = value.httpStatus;
    } else if (typeof cause === 'string') detail = cause;
    if (!detail) return null;
    return `${status ? `HTTP ${status} · ` : ''}${detail}`.slice(0, 500);
}

/** A provider rejection as read from its idempotency key. `message` is null when never recorded. */
export interface ReadRefundRejection {
    readonly code: string | null;
    readonly message: string | null;
    readonly detail: string | null;
}

/**
 * Reads the rejection of a FAILED refund from the result of its latest completed key.
 *
 * @param input.result - The key's stored result.
 * @param input.refundId - The refund, for the warning.
 * @param input.warn - Called when the result is not REJECTED-shaped, so the drop is not silent.
 * @returns The rejection, or `null` when the result is malformed (the refund stays hidden).
 */
export function readRefundRejection({
    result,
    refundId,
    warn
}: {
    readonly result: unknown;
    readonly refundId: string;
    readonly warn: (context: Record<string, unknown>, message: string) => void;
}): ReadRefundRejection | null {
    const parsed = rejectionResultSchema.safeParse(result);
    if (!parsed.success) {
        warn(
            { refundId, issues: parsed.error.issues.map((issue) => issue.path.join('.')) },
            'FAILED refund hidden from open refunds: its REFUND_CREATE result is not a rejection'
        );
        return null;
    }
    return {
        code: parsed.data.code ?? null,
        message: parsed.data.message ? parsed.data.message : null,
        detail: rejectionDetail(parsed.data.cause)
    };
}
