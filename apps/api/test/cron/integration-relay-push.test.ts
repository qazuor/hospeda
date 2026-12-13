/**
 * HOS-2780 PR 4: the push half of the integration relay.
 *
 * - The kill switch (push deps null) skips fan-out and delivery, never the translate.
 * - Fan-out runs before delivery; delivery gets the run signal and a deadline that
 *   leaves room for one 10 s attempt.
 * - A push failure is captured and counted without losing the translate result.
 * - Delivery does not depend on the translate lock, and translation leaves the push
 *   its budget before the deadline.
 * - The kill switch maps to null push deps only when false.
 * - AC-14 driven by the test clock: the backoff walk ends `dead` after 7 days.
 */

import {
    type DeliverIntegrationEventsResult,
    decideIntegrationDeliveryOutcome,
    type FanOutIntegrationDeliveriesResult
} from '@repo/service-core';
import { createAdjustableClock } from '@repo/test-clock';
import { describe, expect, it, vi } from 'vitest';
import {
    createIntegrationRelayJob,
    type IntegrationRelayDeps
} from '../../src/cron/jobs/integration-relay.job';
import {
    buildIntegrationPushDeps,
    INTEGRATION_PUSH_BUDGET_MS,
    INTEGRATION_PUSH_DEADLINE_MARGIN_MS,
    type IntegrationRelayPushDeps
} from '../../src/cron/jobs/integration-relay-push';
import type { CronJobContext } from '../../src/cron/types';

const STARTED_AT = new Date('2026-12-05T10:00:00.000Z');

function makeCronContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: STARTED_AT,
        runId: 'run-00000000-push',
        correlationId: '00000000-0000-4000-8000-00000000beef',
        dryRun: false,
        ...overrides
    };
}

function fanOutResult(
    overrides: Partial<FanOutIntegrationDeliveriesResult> = {}
): FanOutIntegrationDeliveriesResult {
    return { skippedReason: null, clients: 1, created: 3, ...overrides };
}

function deliverResult(
    overrides: Partial<DeliverIntegrationEventsResult> = {}
): DeliverIntegrationEventsResult {
    return {
        claimed: 3,
        delivered: 2,
        failed: 1,
        dead: 0,
        released: 0,
        unsignableClientIds: [],
        errorClasses: { http_503: 1 },
        ...overrides
    };
}

function makeDeps(push: IntegrationRelayPushDeps | null): IntegrationRelayDeps {
    return {
        translate: vi.fn(
            async (): ReturnType<IntegrationRelayDeps['translate']> => ({
                skippedReason: null,
                stoppedEarly: false,
                facts: 0,
                translated: 0,
                drafts: 0,
                failed: [],
                registeredTables: ['users'],
                inserted: 0,
                skipped: 0,
                quarantined: []
            })
        ),
        readBacklog: vi.fn(async () => ({
            pending: 0,
            oldestCapturedAt: null,
            failed: 0,
            byTable: []
        })),
        readOldestPending: vi.fn(async () => null),
        registeredTables: ['users'],
        lagWarningMs: 10 * 60 * 1000,
        push
    };
}

describe('integration relay push step', () => {
    it('skips fan-out and delivery when the kill switch is on, and still translates', async () => {
        // Arrange
        const deps = makeDeps(null);
        const job = createIntegrationRelayJob({ buildDeps: async () => deps });

        // Act
        const result = await job.handler(makeCronContext());

        // Assert
        expect(deps.translate).toHaveBeenCalledTimes(1);
        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({ push: 'disabled' });
    });

    it('fans out, then delivers with the run signal and a deadline margin, and reports both', async () => {
        // Arrange
        const order: string[] = [];
        const push: IntegrationRelayPushDeps = {
            fanOut: vi.fn(async () => {
                order.push('fanOut');
                return fanOutResult();
            }),
            deliver: vi.fn(async () => {
                order.push('deliver');
                return deliverResult();
            })
        };
        const signal = new AbortController().signal;
        const deadlineAt = new Date(STARTED_AT.getTime() + 55_000);
        const job = createIntegrationRelayJob({ buildDeps: async () => makeDeps(push) });

        // Act
        const result = await job.handler(makeCronContext({ signal, deadlineAt }));

        // Assert
        expect(order).toEqual(['fanOut', 'deliver']);
        expect(push.deliver).toHaveBeenCalledWith({
            signal,
            deadlineAt: new Date(deadlineAt.getTime() - INTEGRATION_PUSH_DEADLINE_MARGIN_MS)
        });
        expect(result.success).toBe(true);
        expect(result.errors).toBe(0);
        expect(result.details).toMatchObject({
            push: 'ran',
            fanOutSkipped: null,
            deliveriesCreated: 3,
            claimed: 3,
            delivered: 2,
            retrying: 1,
            dead: 0,
            errorClasses: { http_503: 1 }
        });
    });

    it('still delivers when the fan-out could not take the relay lock', async () => {
        // Arrange
        const push: IntegrationRelayPushDeps = {
            fanOut: vi.fn(async () => fanOutResult({ skippedReason: 'lock_held', created: 0 })),
            deliver: vi.fn(async () => deliverResult())
        };
        const job = createIntegrationRelayJob({ buildDeps: async () => makeDeps(push) });

        // Act
        const result = await job.handler(makeCronContext());

        // Assert
        expect(push.deliver).toHaveBeenCalledTimes(1);
        expect(result.details).toMatchObject({ push: 'ran', fanOutSkipped: 'lock_held' });
    });

    it('captures an unsignable client and counts it as an error', async () => {
        // Arrange
        const ctx = makeCronContext();
        const push: IntegrationRelayPushDeps = {
            fanOut: vi.fn(async () => fanOutResult()),
            deliver: vi.fn(async () =>
                deliverResult({ unsignableClientIds: ['c-1'], released: 2, delivered: 0 })
            )
        };
        const job = createIntegrationRelayJob({ buildDeps: async () => makeDeps(push) });

        // Act
        const result = await job.handler(ctx);

        // Assert
        expect(result.errors).toBe(1);
        expect(ctx.logger.error).toHaveBeenCalledWith(
            expect.stringContaining('could not be decrypted'),
            { clientIds: ['c-1'] },
            { capture: true }
        );
    });

    it('captures a failing push without losing the translate result', async () => {
        // Arrange
        const ctx = makeCronContext();
        const push: IntegrationRelayPushDeps = {
            fanOut: vi.fn(async () => {
                throw new Error('db down');
            }),
            deliver: vi.fn(async () => deliverResult())
        };
        const job = createIntegrationRelayJob({ buildDeps: async () => makeDeps(push) });

        // Act
        const result = await job.handler(ctx);

        // Assert
        expect(push.deliver).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.errors).toBe(1);
        expect(result.details).toMatchObject({ push: 'failed', pushError: 'db down' });
        expect(ctx.logger.error).toHaveBeenCalledWith(
            'Integration relay: the push step failed',
            { error: 'db down' },
            { capture: true }
        );
    });

    it('still pushes when another run holds the translate lock', async () => {
        // Arrange
        const push: IntegrationRelayPushDeps = {
            fanOut: vi.fn(async () => fanOutResult({ skippedReason: 'lock_held', created: 0 })),
            deliver: vi.fn(async () => deliverResult())
        };
        const deps = makeDeps(push);
        vi.mocked(deps.translate).mockResolvedValueOnce({
            skippedReason: 'lock_held',
            stoppedEarly: false,
            facts: 0,
            translated: 0,
            drafts: 0,
            failed: [],
            registeredTables: [],
            inserted: 0,
            skipped: 0,
            quarantined: []
        });
        const job = createIntegrationRelayJob({ buildDeps: async () => deps });

        // Act
        const result = await job.handler(makeCronContext());

        // Assert: fan-out tried (and skipped on the lock), delivery ran regardless.
        expect(push.fanOut).toHaveBeenCalledTimes(1);
        expect(push.deliver).toHaveBeenCalledTimes(1);
        expect(result.success).toBe(true);
        expect(result.details).toMatchObject({
            skipped: 'lock_held',
            push: 'ran',
            fanOutSkipped: 'lock_held',
            delivered: 2
        });
    });

    it('stops translation a push budget before the deadline when the push is on', async () => {
        // Arrange
        const deadlineAt = new Date(STARTED_AT.getTime() + 55_000);
        const pushOn = makeDeps({
            fanOut: vi.fn(async () => fanOutResult()),
            deliver: vi.fn(async () => deliverResult())
        });
        const pushOff = makeDeps(null);

        // Act
        await createIntegrationRelayJob({ buildDeps: async () => pushOn }).handler(
            makeCronContext({ deadlineAt })
        );
        await createIntegrationRelayJob({ buildDeps: async () => pushOff }).handler(
            makeCronContext({ deadlineAt })
        );

        // Assert
        expect(pushOn.translate).toHaveBeenCalledWith({
            deadlineAt: new Date(deadlineAt.getTime() - INTEGRATION_PUSH_BUDGET_MS)
        });
        expect(pushOff.translate).toHaveBeenCalledWith({ deadlineAt });
    });
});

describe('kill switch mapping (buildIntegrationPushDeps)', () => {
    const clock = { now: () => STARTED_AT };
    const vault = { decryptSecret: () => 'secret' };

    function steps() {
        return {
            fanOutIntegrationDeliveries: vi.fn(async () => fanOutResult()),
            deliverIntegrationEvents: vi.fn(async () => deliverResult())
        };
    }

    it('returns no push when HOSPEDA_INTEGRATIONS_RELAY_ENABLED is false', () => {
        // Act
        const push = buildIntegrationPushDeps({
            enabled: false,
            clock,
            vault,
            nodeEnv: 'production',
            ...steps()
        });

        // Assert
        expect(push).toBeNull();
    });

    it('binds fan-out and delivery to the clock, vault and environment when true', async () => {
        // Arrange
        const fns = steps();
        const signal = new AbortController().signal;
        const deadlineAt = new Date(STARTED_AT.getTime() + 30_000);

        // Act
        const push = buildIntegrationPushDeps({
            enabled: true,
            clock,
            vault,
            nodeEnv: 'production',
            ...fns
        });
        await push?.fanOut();
        await push?.deliver({ signal, deadlineAt });

        // Assert
        expect(push).not.toBeNull();
        expect(fns.fanOutIntegrationDeliveries).toHaveBeenCalledWith({ clock });
        expect(fns.deliverIntegrationEvents).toHaveBeenCalledWith({
            clock,
            vault,
            nodeEnv: 'production',
            signal,
            deadlineAt
        });
    });
});

describe('delivery backoff on the test clock (AC-14)', () => {
    it('retries at 1m, 5m, 30m, 2h, 6h, then every 12h, and goes dead within 7 days', () => {
        // Arrange
        const clock = createAdjustableClock({ start: new Date('2026-12-01T00:00:00.000Z') });
        const first = clock.now();
        let attemptsBefore = 0;
        let firstAttemptAt: Date | null = null;
        const waits: number[] = [];
        let finalStatus = 'failed';

        // Act: every attempt fails with a 503 at the instant it is due.
        for (let guard = 0; guard < 40 && finalStatus === 'failed'; guard++) {
            const outcome = decideIntegrationDeliveryOutcome({
                result: { kind: 'response', status: 503 },
                attemptsBefore,
                firstAttemptAt,
                now: clock.now()
            });
            finalStatus = outcome.status;
            if (outcome.status !== 'failed') break;
            const wait = outcome.nextAttemptAt.getTime() - clock.now().getTime();
            waits.push(wait);
            attemptsBefore = outcome.attempts;
            firstAttemptAt = outcome.firstAttemptAt;
            clock.advance({ ms: wait });
        }

        // Assert
        const minute = 60_000;
        expect(waits.slice(0, 6)).toEqual([
            minute,
            5 * minute,
            30 * minute,
            120 * minute,
            360 * minute,
            720 * minute
        ]);
        expect(waits.slice(5).every((wait) => wait === 720 * minute)).toBe(true);
        expect(finalStatus).toBe('dead');
        expect(clock.now().getTime() - first.getTime()).toBeLessThanOrEqual(7 * 24 * 60 * minute);
    });
});
