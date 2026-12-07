import {
    type DrizzleClient,
    getDb,
    type IntegrationClientModel,
    type IntegrationDeliveryModel,
    type IntegrationEventModel,
    integrationClientModel,
    integrationDeliveryModel,
    integrationEventModel
} from '@repo/db';
import { tryAcquireIntegrationRelayLock } from './insert-integration-events';
import { INTEGRATION_FAN_OUT_WINDOW_SIZE } from './integration-relay.constants';

/** Input of {@link fanOutIntegrationDeliveries}. */
export interface FanOutIntegrationDeliveriesInput {
    /** The clock `next_attempt_at` is read from. */
    readonly clock: { readonly now: () => Date };
    /** Pushable (live, not quarantined) events considered per client per run at most. */
    readonly windowSize?: number;
    /** The transaction to run in; without one the step opens its own. */
    readonly tx?: DrizzleClient;
    readonly clientModel?: IntegrationClientModel;
    readonly deliveryModel?: IntegrationDeliveryModel;
    readonly eventModel?: IntegrationEventModel;
}

/** Result of {@link fanOutIntegrationDeliveries}. */
export interface FanOutIntegrationDeliveriesResult {
    /** `lock_held` when another writer held the relay lock: nothing was done. */
    readonly skippedReason: 'lock_held' | null;
    /** Active clients whose cursor was behind. */
    readonly clients: number;
    /** Deliveries created. */
    readonly created: number;
}

/**
 * The relay's fan-out step (HOS-2780 spec 7.6).
 *
 * Under the relay advisory lock (tried, never waited on), so no `integration_event`
 * writer is in flight and no event with a lower `seq` can still commit (D-1), reads
 * the highest `seq` and, for every live active client whose fan-out cursor is behind
 * it:
 * 1. takes the window `(cursor, min(cursor + windowSize pushable events, max seq)]`.
 *    Only live, non-quarantined events count toward the size (`findWindowEndSeq`), so a
 *    large historical backfill is crossed in one run and never delays live push;
 * 2. when the client has a webhook, creates one pending delivery per event of the
 *    window whose type it subscribes to, never for a historical or quarantined event
 *    (AC-15); the `(client_id, event_id)` UNIQUE makes a replay harmless;
 * 3. moves the cursor to the window's end, webhook or not, so a client that gains a
 *    webhook later is not flooded with what it missed (re-activation and gaining a
 *    webhook also reset the cursor, see `updateIntegrationClient`).
 *
 * An inactive client is not considered at all. The kill switch skips this whole step,
 * which leaves every cursor where it is: push resumes from there once it is back on.
 *
 * @param input - The clock, and optional window size, transaction and models.
 * @returns How many clients were behind and how many deliveries were created.
 */
export async function fanOutIntegrationDeliveries(
    input: FanOutIntegrationDeliveriesInput
): Promise<FanOutIntegrationDeliveriesResult> {
    const clientModel = input.clientModel ?? integrationClientModel;
    const deliveryModel = input.deliveryModel ?? integrationDeliveryModel;
    const eventModel = input.eventModel ?? integrationEventModel;
    const windowSize = input.windowSize ?? INTEGRATION_FAN_OUT_WINDOW_SIZE;

    const run = async (tx: DrizzleClient): Promise<FanOutIntegrationDeliveriesResult> => {
        if (!(await tryAcquireIntegrationRelayLock({ tx }))) {
            return { skippedReason: 'lock_held', clients: 0, created: 0 };
        }
        const maxSeq = await eventModel.readMaxSeq({ tx });
        const behind = (await clientModel.listActive({ tx })).filter(
            (client) => client.fanOutSeq < maxSeq
        );
        const now = input.clock.now();
        let created = 0;
        for (const client of behind) {
            const windowEnd = await eventModel.findWindowEndSeq({
                afterSeq: client.fanOutSeq,
                size: windowSize,
                tx
            });
            const throughSeq = Math.min(windowEnd ?? maxSeq, maxSeq);
            if (client.webhookUrl !== null) {
                created += await deliveryModel.fanOutForClient({
                    clientId: client.id,
                    afterSeq: client.fanOutSeq,
                    throughSeq,
                    now,
                    tx
                });
            }
            await clientModel.advanceFanOutSeq({ id: client.id, fanOutSeq: throughSeq, tx });
        }
        return { skippedReason: null, clients: behind.length, created };
    };

    return input.tx ? run(input.tx) : getDb().transaction(run);
}
