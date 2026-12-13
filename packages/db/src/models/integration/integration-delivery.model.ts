/**
 * @file integration-delivery.model.ts
 *
 * Model for `integration_delivery` (HOS-2780 G-4, spec 7.6): the reads and writes of
 * the relay's fan-out and delivery steps. Same claim/lease pattern as
 * `email_outbox`: a claim takes due rows with `FOR UPDATE SKIP LOCKED` and stamps a
 * lease (`locked_until`), so two overlapping runs never send the same row and a
 * crashed run's rows come back once its lease expires.
 */

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    type IntegrationDeliveryStatus,
    integrationDeliveries,
    type SelectIntegrationDelivery
} from '../../schemas/integration/integration-delivery.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationDelivery';

/** Input of {@link IntegrationDeliveryModel.listByEvent}. */
export interface ListIntegrationDeliveriesByEventInput {
    readonly eventId: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationDeliveryModel.fanOutForClient}. */
export interface FanOutIntegrationDeliveriesInput {
    readonly clientId: string;
    /** Events strictly above this `seq` are considered. */
    readonly afterSeq: number;
    /** Events up to and including this `seq` are considered. */
    readonly throughSeq: number;
    /** Written as `next_attempt_at`: the delivery is due at once. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationDeliveryModel.claimDue}. */
export interface ClaimDueIntegrationDeliveriesInput {
    /** Rows due at or before this instant are claimed. */
    readonly now: Date;
    /** Written as `locked_until`. */
    readonly leaseUntil: Date;
    readonly limit: number;
    readonly tx?: DrizzleClient;
}

/** A claimed delivery: what the sender needs to attempt it. */
export interface ClaimedIntegrationDelivery {
    readonly id: string;
    readonly clientId: string;
    readonly eventId: string;
    /** Attempts made before this one. */
    readonly attempts: number;
    readonly firstAttemptAt: Date | null;
}

/** The outcome of one attempt, as {@link IntegrationDeliveryModel.recordAttempt} writes it. */
export interface IntegrationDeliveryAttemptOutcome {
    readonly status: Exclude<IntegrationDeliveryStatus, 'pending'>;
    readonly attempts: number;
    readonly firstAttemptAt: Date;
    readonly nextAttemptAt: Date;
    readonly lastHttpStatus: number | null;
    /** A class and a short message, never a response body. */
    readonly lastError: string | null;
    readonly deliveredAt: Date | null;
}

/** Input of {@link IntegrationDeliveryModel.recordAttempt}. */
export interface RecordIntegrationDeliveryAttemptInput {
    readonly id: string;
    /**
     * The `leaseUntil` of the claim that took the row. The write applies only while
     * the row still carries that lease: a run that outlived its lease never
     * overwrites what a later claim wrote.
     */
    readonly leaseUntil: Date;
    readonly outcome: IntegrationDeliveryAttemptOutcome;
    /** Written as `updated_at`. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationDeliveryModel.releaseLeases}. */
export interface ReleaseIntegrationDeliveryLeasesInput {
    readonly ids: readonly string[];
    /** The `leaseUntil` of the claim: only rows still under it are released. */
    readonly leaseUntil: Date;
    /**
     * When set, the released rows become due at this instant instead of at once
     * (`attempts` untouched): used for rows that cannot be sent yet, so they stop
     * heading every claim.
     */
    readonly deferUntil?: Date;
    readonly tx?: DrizzleClient;
}

/** A timestamp column read through raw SQL: node-postgres may hand back a Date or a string. */
function toDate(value: Date | string): Date {
    return value instanceof Date ? value : new Date(value);
}

/** Model for `integration_delivery`. */
export class IntegrationDeliveryModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Lists the deliveries of one event, oldest first.
     *
     * @param input - The event id and an optional transaction.
     * @returns The deliveries.
     * @throws DbError if the query fails.
     */
    async listByEvent(
        input: ListIntegrationDeliveriesByEventInput
    ): Promise<readonly SelectIntegrationDelivery[]> {
        try {
            return await this.client(input.tx)
                .select()
                .from(integrationDeliveries)
                .where(eq(integrationDeliveries.eventId, input.eventId))
                .orderBy(asc(integrationDeliveries.createdAt));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'listByEvent',
                context: { eventId: input.eventId },
                error
            });
        }
    }

    /**
     * Creates one pending delivery per event of the window `(afterSeq, throughSeq]`
     * whose type the client subscribes to, skipping historical and quarantined events
     * (spec 7.6, AC-15). The client's subscription is read from its row inside the
     * statement, so the types are never bound as a JS array. Idempotent through the
     * `(client_id, event_id)` UNIQUE.
     *
     * @param input - The client, the window, the due instant and an optional transaction.
     * @returns How many deliveries were created.
     * @throws DbError if the insert fails.
     */
    async fanOutForClient(input: FanOutIntegrationDeliveriesInput): Promise<number> {
        try {
            const result = await this.client(input.tx).execute<{ id: string }>(sql`
                INSERT INTO integration_delivery (client_id, event_id, next_attempt_at)
                SELECT c.id, e.id, ${input.now}
                FROM integration_client c
                JOIN integration_event e ON e.type = ANY(c.event_types)
                WHERE c.id = ${input.clientId}
                  AND e.seq > ${input.afterSeq}
                  AND e.seq <= ${input.throughSeq}
                  AND e.historical = false
                  AND e.quarantined_at IS NULL
                ON CONFLICT ON CONSTRAINT integration_delivery_client_event_unique DO NOTHING
                RETURNING id
            `);
            return result.rows.length;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'fanOutForClient',
                context: {
                    clientId: input.clientId,
                    afterSeq: input.afterSeq,
                    throughSeq: input.throughSeq
                },
                error
            });
        }
    }

    /**
     * Claims up to `limit` due deliveries (spec 7.6): `pending` or `failed`, due at or
     * before `now`, not leased or whose lease expired (a crashed run's rows), of a
     * live active client with a webhook that still subscribes to the event's type.
     * Rows locked by an overlapping claim are skipped, never waited on.
     *
     * Rows of an inactive client, or of a type the client no longer subscribes to, are
     * LEFT ALONE (not claimed, not marked terminal): the edit is reversible, and a
     * re-subscription or re-activation makes them due again. They never head the
     * claim, so they cannot starve other rows.
     *
     * @param input - The instant, the lease end, the batch size and an optional transaction.
     * @returns The claimed deliveries, earliest due first.
     * @throws DbError if the claim fails.
     */
    async claimDue(
        input: ClaimDueIntegrationDeliveriesInput
    ): Promise<readonly ClaimedIntegrationDelivery[]> {
        try {
            const result = await this.client(input.tx).execute<{
                id: string;
                client_id: string;
                event_id: string;
                attempts: number;
                first_attempt_at: Date | string | null;
                next_attempt_at: Date | string;
            }>(sql`
                UPDATE integration_delivery d
                SET locked_until = ${input.leaseUntil}, updated_at = ${input.now}
                WHERE d.id IN (
                    SELECT dd.id
                    FROM integration_delivery dd
                    JOIN integration_client c ON c.id = dd.client_id
                    JOIN integration_event e ON e.id = dd.event_id
                    WHERE dd.status IN ('pending', 'failed')
                      AND dd.next_attempt_at <= ${input.now}
                      AND (dd.locked_until IS NULL OR dd.locked_until <= ${input.now})
                      AND c.active = true
                      AND c.deleted_at IS NULL
                      AND c.webhook_url IS NOT NULL
                      AND e.type = ANY(c.event_types)
                    ORDER BY dd.next_attempt_at
                    LIMIT ${input.limit}
                    FOR UPDATE OF dd SKIP LOCKED
                )
                RETURNING d.id, d.client_id, d.event_id, d.attempts, d.first_attempt_at, d.next_attempt_at
            `);
            return [...result.rows]
                .sort(
                    (left, right) =>
                        toDate(left.next_attempt_at).getTime() -
                        toDate(right.next_attempt_at).getTime()
                )
                .map((row) => ({
                    id: row.id,
                    clientId: row.client_id,
                    eventId: row.event_id,
                    attempts: Number(row.attempts),
                    firstAttemptAt:
                        row.first_attempt_at === null ? null : toDate(row.first_attempt_at)
                }));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'claimDue',
                context: { limit: input.limit },
                error
            });
        }
    }

    /**
     * Writes the outcome of one attempt and releases the lease, only while the row
     * still carries the claim's lease (a stale writer changes nothing).
     *
     * @param input - The delivery, the claim's lease, its outcome, the instant and an optional transaction.
     * @returns Whether the outcome was written.
     * @throws DbError if the update fails.
     */
    async recordAttempt(input: RecordIntegrationDeliveryAttemptInput): Promise<boolean> {
        try {
            const written = await this.client(input.tx)
                .update(integrationDeliveries)
                .set({
                    status: input.outcome.status,
                    attempts: input.outcome.attempts,
                    firstAttemptAt: input.outcome.firstAttemptAt,
                    nextAttemptAt: input.outcome.nextAttemptAt,
                    lastHttpStatus: input.outcome.lastHttpStatus,
                    lastError: input.outcome.lastError,
                    deliveredAt: input.outcome.deliveredAt,
                    lockedUntil: null,
                    updatedAt: input.now
                })
                .where(
                    and(
                        eq(integrationDeliveries.id, input.id),
                        eq(integrationDeliveries.lockedUntil, input.leaseUntil)
                    )
                )
                .returning({ id: integrationDeliveries.id });
            return written.length > 0;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'recordAttempt',
                context: { id: input.id, status: input.outcome.status },
                error
            });
        }
    }

    /**
     * Releases the lease of claimed rows that were not attempted (the run ran out of
     * time, or a row cannot be sent yet), so the next run takes them without waiting
     * for the lease to expire. Only rows still under the claim's lease are touched.
     * With `deferUntil` they become due then, `attempts` untouched.
     *
     * @param input - The ids, the claim's lease, an optional deferral and transaction.
     * @throws DbError if the update fails.
     */
    async releaseLeases(input: ReleaseIntegrationDeliveryLeasesInput): Promise<void> {
        if (input.ids.length === 0) return;
        try {
            await this.client(input.tx)
                .update(integrationDeliveries)
                .set({
                    lockedUntil: null,
                    ...(input.deferUntil ? { nextAttemptAt: input.deferUntil } : {})
                })
                .where(
                    and(
                        inArray(integrationDeliveries.id, [...input.ids]),
                        eq(integrationDeliveries.lockedUntil, input.leaseUntil)
                    )
                );
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'releaseLeases',
                context: { count: input.ids.length },
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationDeliveryModel}. */
export const integrationDeliveryModel = new IntegrationDeliveryModel();
