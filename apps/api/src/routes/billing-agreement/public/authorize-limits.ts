/**
 * Body validation and per-token limiting of the public agreement authorize (AC-4.13).
 *
 * The token is a bearer secret: it is read from the body only, and the limiter store and this
 * module's queue only ever hold its SHA-256.
 *
 * @module routes/billing-agreement/public/authorize-limits
 */

import { createHash } from 'node:crypto';
import { AgreementLinkAuthorizeInputSchema, ServiceErrorCode } from '@repo/schemas';
import type { Context, Next } from 'hono';
import { createKeyedRateLimitMiddleware } from '../../../middlewares/rate-limit';
import { createErrorResponse } from '../../../utils/response-helpers';

const VALIDATED_BODY = '_validatedBody';

/** The validated token, or `null` when the body never passed validation. */
function readValidatedToken(c: Context): string | null {
    const body = c.get(VALIDATED_BODY as never) as { readonly token?: string } | undefined;
    return body?.token ?? null;
}

/**
 * Validates the closed `{ token, payerEmail? }` body before the per-token limiter, which reads
 * the token synchronously. An invalid body answers 400 and never spends the token's quota.
 * The answer carries no details, so no submitted value is echoed back.
 */
export async function validateAuthorizeBody(c: Context, next: Next): Promise<Response | undefined> {
    const raw: unknown = await c.req.json().catch(() => undefined);
    const parsed = AgreementLinkAuthorizeInputSchema.safeParse(raw);
    if (!parsed.success) {
        return createErrorResponse(
            { code: ServiceErrorCode.VALIDATION_ERROR, message: 'Invalid request body' },
            c,
            400
        );
    }
    c.set(VALIDATED_BODY as never, parsed.data as never);
    await next();
    return undefined;
}

const keyedTokenLimiter = createKeyedRateLimitMiddleware({
    requests: 5,
    windowMs: 60_000,
    keyPrefix: 'agreement-link:authorize',
    keyExtractor: readValidatedToken
});

/** Tail of the counting queue of each token hash that has requests being counted. */
const countingQueues = new Map<string, Promise<void>>();

/**
 * 5 authorizations per minute per token. The shared keyed limiter reads and then writes its
 * count, so a burst could pass whole; counting is serialized per token and the queue is left
 * before the handler runs. The serialization is per process.
 */
export async function authorizeTokenLimiter(c: Context, next: Next): Promise<Response | undefined> {
    const token = readValidatedToken(c);
    if (token === null) return keyedTokenLimiter(c, next);
    const key = createHash('sha256').update(token).digest('hex');
    const previous = countingQueues.get(key) ?? Promise.resolve();
    let release = (): void => undefined;
    const counted = new Promise<void>((resolve) => {
        release = () => {
            resolve();
        };
    });
    const tail = previous.then(() => counted);
    countingQueues.set(key, tail);
    await previous;
    const leave = (): void => {
        release();
        if (countingQueues.get(key) === tail) countingQueues.delete(key);
    };
    try {
        return await keyedTokenLimiter(c, async () => {
            leave();
            await next();
        });
    } finally {
        leave();
    }
}
