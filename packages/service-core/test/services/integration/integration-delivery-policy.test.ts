/**
 * HOS-2780 PR 4: the pure delivery policy.
 *
 * - AC-13 (signature part): `HMAC-SHA256(secret, "<ts>.<body>")` verifies with the
 *   consumer's own computation, and a rotation double-signs `v1=<new>,v1=<old>`.
 * - AC-14: the backoff schedule 1m, 5m, 30m, 2h, 6h, then 12h; `dead` once the next
 *   attempt would fall more than 7 days after the first; 2xx delivered and every
 *   other status (4xx, 408, 429, 5xx) or transport error retried.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    buildIntegrationSignatureHeader,
    decideIntegrationDeliveryOutcome,
    type IntegrationSendResult,
    integrationDeliveryBackoffMs,
    signIntegrationPayload
} from '../../../src/services/integration';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('integrationDeliveryBackoffMs (AC-14)', () => {
    it('waits 1m, 5m, 30m, 2h, 6h and then every 12h', () => {
        // Arrange
        const attempts = [1, 2, 3, 4, 5, 6, 7, 20];

        // Act
        const waits = attempts.map((n) => integrationDeliveryBackoffMs({ attempts: n }));

        // Assert
        expect(waits).toEqual([
            MINUTE,
            5 * MINUTE,
            30 * MINUTE,
            2 * HOUR,
            6 * HOUR,
            12 * HOUR,
            12 * HOUR,
            12 * HOUR
        ]);
    });
});

describe('decideIntegrationDeliveryOutcome (AC-14)', () => {
    const first = new Date('2026-12-01T00:00:00.000Z');

    it.each([200, 201, 204, 299])('marks %i delivered', (status) => {
        // Arrange
        const result: IntegrationSendResult = { kind: 'response', status };

        // Act
        const outcome = decideIntegrationDeliveryOutcome({
            result,
            attemptsBefore: 0,
            firstAttemptAt: null,
            now: first
        });

        // Assert
        expect(outcome).toMatchObject({
            status: 'delivered',
            attempts: 1,
            firstAttemptAt: first,
            lastHttpStatus: status,
            lastError: null,
            deliveredAt: first
        });
    });

    it.each([
        [{ kind: 'response', status: 400 } as const, 'http_400', 400],
        [{ kind: 'response', status: 404 } as const, 'http_404', 404],
        [{ kind: 'response', status: 408 } as const, 'http_408', 408],
        [{ kind: 'response', status: 429 } as const, 'http_429', 429],
        [{ kind: 'response', status: 500 } as const, 'http_500', 500],
        [{ kind: 'response', status: 503 } as const, 'http_503', 503],
        [{ kind: 'response', status: 302 } as const, 'http_302', 302],
        [{ kind: 'error', errorClass: 'timeout' } as const, 'timeout', null]
    ])('retries %o as failed with a class, never a body', (result, lastError, lastHttpStatus) => {
        // Act
        const outcome = decideIntegrationDeliveryOutcome({
            result,
            attemptsBefore: 0,
            firstAttemptAt: null,
            now: first
        });

        // Assert
        expect(outcome).toEqual({
            status: 'failed',
            attempts: 1,
            firstAttemptAt: first,
            nextAttemptAt: new Date(first.getTime() + MINUTE),
            lastHttpStatus,
            lastError,
            deliveredAt: null
        });
    });

    it('walks the whole schedule and goes dead once the next attempt passes 7 days', () => {
        // Arrange: every attempt runs exactly when it is due and fails.
        let attemptsBefore = 0;
        let firstAttemptAt: Date | null = null;
        let now = first;
        const statuses: string[] = [];
        const nextOffsets: number[] = [];

        // Act
        for (let guard = 0; guard < 50; guard++) {
            const outcome = decideIntegrationDeliveryOutcome({
                result: { kind: 'response', status: 503 },
                attemptsBefore,
                firstAttemptAt,
                now
            });
            statuses.push(outcome.status);
            if (outcome.status !== 'failed') break;
            nextOffsets.push(outcome.nextAttemptAt.getTime() - first.getTime());
            attemptsBefore = outcome.attempts;
            firstAttemptAt = outcome.firstAttemptAt;
            now = outcome.nextAttemptAt;
        }

        // Assert: the first five gaps follow the schedule.
        expect(nextOffsets.slice(0, 5)).toEqual([
            MINUTE,
            6 * MINUTE,
            36 * MINUTE,
            2 * HOUR + 36 * MINUTE,
            8 * HOUR + 36 * MINUTE
        ]);
        // Every scheduled attempt stays inside the 7-day window, and the last one dies.
        expect(Math.max(...nextOffsets)).toBeLessThanOrEqual(7 * DAY);
        expect(statuses.at(-1)).toBe('dead');
        expect(statuses.filter((s) => s === 'dead')).toHaveLength(1);
        // A further 12h from the last scheduled attempt would have passed 7 days.
        expect((nextOffsets.at(-1) ?? 0) + 12 * HOUR).toBeGreaterThan(7 * DAY);
    });

    it('goes dead the moment the next attempt would fall after first + 7 days', () => {
        // Arrange: 6d 13h after the first attempt, a 12h wait lands at 7d 1h.
        const now = new Date(first.getTime() + 6 * DAY + 13 * HOUR);

        // Act
        const outcome = decideIntegrationDeliveryOutcome({
            result: { kind: 'error', errorClass: 'connection_refused' },
            attemptsBefore: 12,
            firstAttemptAt: first,
            now
        });

        // Assert
        expect(outcome).toMatchObject({
            status: 'dead',
            attempts: 13,
            firstAttemptAt: first,
            lastError: 'connection_refused',
            deliveredAt: null
        });
    });

    it('keeps a delivery failed while the next attempt still falls inside 7 days', () => {
        // Arrange: 6d 11h + 12h = 6d 23h.
        const now = new Date(first.getTime() + 6 * DAY + 11 * HOUR);

        // Act
        const outcome = decideIntegrationDeliveryOutcome({
            result: { kind: 'response', status: 500 },
            attemptsBefore: 12,
            firstAttemptAt: first,
            now
        });

        // Assert
        expect(outcome.status).toBe('failed');
        expect(outcome.nextAttemptAt).toEqual(new Date(now.getTime() + 12 * HOUR));
    });
});

describe('webhook signature (AC-13)', () => {
    const body = '{"id":"e1","seq":7}';

    /** What the consumer computes, per contract v1. */
    const consumerSignature = (secret: string, timestamp: number, raw: string) =>
        createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');

    it('signs "<timestamp>.<raw body>" so the consumer verifies it', () => {
        // Act
        const signature = signIntegrationPayload({ secret: 's3cret', timestamp: 1700000000, body });

        // Assert
        expect(signature).toBe(consumerSignature('s3cret', 1700000000, body));
        expect(signature).toMatch(/^[0-9a-f]{64}$/);
    });

    it('changes the signature when the timestamp changes', () => {
        // Act
        const a = signIntegrationPayload({ secret: 's', timestamp: 1, body });
        const b = signIntegrationPayload({ secret: 's', timestamp: 2, body });

        // Assert
        expect(a).not.toBe(b);
    });

    it('builds v1=<hex> for one secret and v1=<new>,v1=<old> during a rotation', () => {
        // Act
        const single = buildIntegrationSignatureHeader({
            secrets: ['new'],
            timestamp: 10,
            body
        });
        const double = buildIntegrationSignatureHeader({
            secrets: ['new', 'old'],
            timestamp: 10,
            body
        });

        // Assert
        expect(single).toBe(`v1=${consumerSignature('new', 10, body)}`);
        expect(double).toBe(
            `v1=${consumerSignature('new', 10, body)},v1=${consumerSignature('old', 10, body)}`
        );
    });
});
