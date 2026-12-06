/**
 * Pure delivery policy of outbound integrations (HOS-2780 spec 7.6, contract v1
 * "Entrega HTTP"): what an attempt's result means, when the next attempt runs, and
 * how a webhook request is signed. No I/O here, so every rule is unit-tested with a
 * plain clock.
 */

import { createHmac } from 'node:crypto';
import {
    INTEGRATION_DELIVERY_BACKOFF_MS,
    INTEGRATION_DELIVERY_BACKOFF_TAIL_MS,
    INTEGRATION_DELIVERY_MAX_WINDOW_MS
} from './integration-relay.constants';

/** What one webhook POST produced, as the sender reports it. */
export type IntegrationSendResult =
    | { readonly kind: 'response'; readonly status: number }
    | {
          readonly kind: 'error';
          /** A short, value-free class: `timeout`, `dns`, `connection_refused`, `tls`, `network`, `blocked_address`. */
          readonly errorClass: string;
      };

/** Input of {@link decideIntegrationDeliveryOutcome}. */
export interface DecideIntegrationDeliveryOutcomeInput {
    readonly result: IntegrationSendResult;
    /** Attempts made BEFORE this one. */
    readonly attemptsBefore: number;
    /** First attempt of the delivery, or null when this one is the first. */
    readonly firstAttemptAt: Date | null;
    /** Instant of this attempt. */
    readonly now: Date;
}

/** The new state of a delivery after one attempt. */
export interface IntegrationDeliveryOutcome {
    readonly status: 'delivered' | 'failed' | 'dead';
    readonly attempts: number;
    readonly firstAttemptAt: Date;
    /** When the next attempt runs; for `delivered` and `dead` it is `now` (unused). */
    readonly nextAttemptAt: Date;
    readonly lastHttpStatus: number | null;
    /** A class and a short message (`http_503`, `timeout`, ...), never a response body. */
    readonly lastError: string | null;
    readonly deliveredAt: Date | null;
}

/** Longest `last_error` written (the column is varchar(200)). */
const LAST_ERROR_MAX_LENGTH = 200;

/**
 * The wait after the `attempts`-th failed attempt (1-based) before the next one:
 * 1 min, 5 min, 30 min, 2 h, 6 h, then every 12 h.
 *
 * @param input - `{ attempts }`, the attempts made so far (at least 1).
 * @returns The wait in milliseconds.
 */
export function integrationDeliveryBackoffMs(input: { readonly attempts: number }): number {
    const index = Math.max(0, input.attempts - 1);
    return INTEGRATION_DELIVERY_BACKOFF_MS[index] ?? INTEGRATION_DELIVERY_BACKOFF_TAIL_MS;
}

/**
 * Decides the delivery's new state after one attempt (spec 7.6):
 * - a 2xx is `delivered`;
 * - anything else (other 4xx included, contract v1) is `failed` and retried, the
 *   next attempt waiting {@link integrationDeliveryBackoffMs} from this attempt;
 * - when that next attempt would fall more than 7 days after the FIRST attempt, the
 *   delivery is `dead` instead.
 *
 * @param input - The send result, the attempts before, the first attempt instant and now.
 * @returns The new state.
 */
export function decideIntegrationDeliveryOutcome(
    input: DecideIntegrationDeliveryOutcomeInput
): IntegrationDeliveryOutcome {
    const attempts = input.attemptsBefore + 1;
    const firstAttemptAt = input.firstAttemptAt ?? input.now;
    const lastHttpStatus = input.result.kind === 'response' ? input.result.status : null;
    if (
        input.result.kind === 'response' &&
        input.result.status >= 200 &&
        input.result.status < 300
    ) {
        return {
            status: 'delivered',
            attempts,
            firstAttemptAt,
            nextAttemptAt: input.now,
            lastHttpStatus,
            lastError: null,
            deliveredAt: input.now
        };
    }
    const lastError = (
        input.result.kind === 'response' ? `http_${input.result.status}` : input.result.errorClass
    ).slice(0, LAST_ERROR_MAX_LENGTH);
    const nextAttemptAt = new Date(
        input.now.getTime() + integrationDeliveryBackoffMs({ attempts })
    );
    const dead =
        nextAttemptAt.getTime() - firstAttemptAt.getTime() > INTEGRATION_DELIVERY_MAX_WINDOW_MS;
    return {
        status: dead ? 'dead' : 'failed',
        attempts,
        firstAttemptAt,
        nextAttemptAt: dead ? input.now : nextAttemptAt,
        lastHttpStatus,
        lastError,
        deliveredAt: null
    };
}

/**
 * Signs one webhook body (contract v1): `HMAC-SHA256(secret, "<timestamp>.<raw body>")`
 * in lowercase hex.
 *
 * @param input - The signing secret, the unix-seconds timestamp of the attempt and the raw body.
 * @returns The hex signature.
 */
export function signIntegrationPayload(input: {
    readonly secret: string;
    readonly timestamp: number;
    readonly body: string;
}): string {
    return createHmac('sha256', input.secret)
        .update(`${input.timestamp}.${input.body}`)
        .digest('hex');
}

/**
 * Builds the `X-Hospeda-Signature` header value: `v1=<hex>`, or during a secret
 * rotation `v1=<new>,v1=<old>` (current secret first).
 *
 * @param input - The secrets (current first), the timestamp and the raw body.
 * @returns The header value.
 */
export function buildIntegrationSignatureHeader(input: {
    readonly secrets: readonly string[];
    readonly timestamp: number;
    readonly body: string;
}): string {
    return input.secrets
        .map(
            (secret) =>
                `v1=${signIntegrationPayload({ secret, timestamp: input.timestamp, body: input.body })}`
        )
        .join(',');
}
