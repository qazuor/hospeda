/**
 * The push half of the integration relay (HOS-2780 spec 7.6, PR 4): fan-out, then
 * delivery. Runs after the translate step in the same cron run, unless the kill
 * switch `HOSPEDA_INTEGRATIONS_RELAY_ENABLED=false` is set, which skips both and
 * leaves translation and the feed untouched.
 *
 * @module cron/jobs/integration-relay-push
 */

import type {
    DeliverIntegrationEventsInput,
    DeliverIntegrationEventsResult,
    FanOutIntegrationDeliveriesInput,
    FanOutIntegrationDeliveriesResult
} from '@repo/service-core';
import type { CronJobContext } from '../types.js';

/** Margin kept before the run deadline: one attempt can take the full 10 s timeout. */
export const INTEGRATION_PUSH_DEADLINE_MARGIN_MS = 12_000;

/**
 * The slice of the run reserved for the push: translation stops this long before
 * the run deadline, so a large translate backlog never leaves delivery without time.
 */
export const INTEGRATION_PUSH_BUDGET_MS = 25_000;

/** Dependencies of the push step. */
export interface IntegrationRelayPushDeps {
    /** Runs the fan-out step (it tries the relay lock in its own transaction). */
    readonly fanOut: () => Promise<FanOutIntegrationDeliveriesResult>;
    /** Runs the delivery step; stops starting attempts at the signal or deadline. */
    readonly deliver: (input: {
        readonly signal?: AbortSignal;
        readonly deadlineAt?: Date;
    }) => Promise<DeliverIntegrationEventsResult>;
}

/**
 * Maps the kill switch to the push dependencies: null when the push is disabled,
 * otherwise fan-out and delivery bound to the clock, the vault and the environment.
 * Pure: the step functions come in, so both values of the switch are testable.
 *
 * @param input - The switch, the clock, the vault, the environment and the two step functions.
 * @returns The push dependencies, or null when `enabled` is false.
 */
export function buildIntegrationPushDeps(input: {
    readonly enabled: boolean;
    readonly clock: { readonly now: () => Date };
    readonly vault: DeliverIntegrationEventsInput['vault'];
    readonly nodeEnv: string;
    readonly fanOutIntegrationDeliveries: (
        input: FanOutIntegrationDeliveriesInput
    ) => Promise<FanOutIntegrationDeliveriesResult>;
    readonly deliverIntegrationEvents: (
        input: DeliverIntegrationEventsInput
    ) => Promise<DeliverIntegrationEventsResult>;
}): IntegrationRelayPushDeps | null {
    if (!input.enabled) return null;
    const { clock, vault, nodeEnv } = input;
    return {
        fanOut: () => input.fanOutIntegrationDeliveries({ clock }),
        deliver: ({ signal, deadlineAt }) =>
            input.deliverIntegrationEvents({
                clock,
                vault,
                nodeEnv,
                ...(signal ? { signal } : {}),
                ...(deadlineAt ? { deadlineAt } : {})
            })
    };
}

/** What the push step adds to the run details. */
export type IntegrationPushReport =
    | { readonly push: 'disabled' }
    | {
          readonly push: 'ran';
          readonly fanOutSkipped: 'lock_held' | null;
          readonly deliveriesCreated: number;
          readonly claimed: number;
          readonly delivered: number;
          readonly retrying: number;
          readonly dead: number;
          readonly released: number;
          readonly errorClasses: Readonly<Record<string, number>>;
      }
    | { readonly push: 'failed'; readonly pushError: string };

/**
 * Runs fan-out then delivery, never throwing: a failure is logged with Sentry
 * capture and reported, so the translate result of the run is still recorded.
 *
 * @param input - The run context and the push dependencies (null when the kill switch is on).
 * @returns The report and how many errors it adds to the run.
 */
export async function runIntegrationPushStep(input: {
    readonly ctx: CronJobContext;
    readonly push: IntegrationRelayPushDeps | null;
}): Promise<{ readonly report: IntegrationPushReport; readonly errors: number }> {
    const { ctx, push } = input;
    if (push === null) return { report: { push: 'disabled' }, errors: 0 };
    try {
        const fanOut = await push.fanOut();
        const deadlineAt = ctx.deadlineAt
            ? new Date(ctx.deadlineAt.getTime() - INTEGRATION_PUSH_DEADLINE_MARGIN_MS)
            : undefined;
        const delivered = await push.deliver({
            ...(ctx.signal ? { signal: ctx.signal } : {}),
            ...(deadlineAt ? { deadlineAt } : {})
        });
        if (delivered.unsignableClientIds.length > 0) {
            ctx.logger.error(
                'Integration relay: a client signing secret could not be decrypted; its deliveries were deferred unsent (no attempt burnt). Check HOSPEDA_INTEGRATION_VAULT_MASTER_KEY',
                { clientIds: delivered.unsignableClientIds },
                { capture: true }
            );
        }
        if (delivered.dead > 0) {
            ctx.logger.warn('Integration relay: deliveries ran out of their 7-day window', {
                dead: delivered.dead,
                errorClasses: delivered.errorClasses
            });
        }
        return {
            report: {
                push: 'ran',
                fanOutSkipped: fanOut.skippedReason,
                deliveriesCreated: fanOut.created,
                claimed: delivered.claimed,
                delivered: delivered.delivered,
                retrying: delivered.failed,
                dead: delivered.dead,
                released: delivered.released,
                errorClasses: delivered.errorClasses
            },
            errors: delivered.unsignableClientIds.length
        };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.logger.error(
            'Integration relay: the push step failed',
            { error: message },
            { capture: true }
        );
        return { report: { push: 'failed', pushError: message }, errors: 1 };
    }
}
