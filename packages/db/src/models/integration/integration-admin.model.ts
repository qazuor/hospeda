/**
 * @file integration-admin.model.ts
 *
 * Admin reads and the requeue write of the outbound integrations outbox (HOS-2780
 * spec 7.9, section 9): the deliveries list, the per-client delivery counts, the
 * requeue of failed and dead deliveries, and the quarantined events list.
 *
 * It never selects a client's key hashes or encrypted secrets (AC-21), and it never
 * writes `integration_event`: the only event writer is `insertIntegrationEvents`
 * (`scripts/check-integration-outbox-writers.ts`, AC-20).
 */

import { and, desc, eq, inArray, isNotNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { integrationClients } from '../../schemas/integration/integration-client.dbschema.ts';
import {
    type IntegrationDeliveryStatus,
    integrationDeliveries
} from '../../schemas/integration/integration-delivery.dbschema.ts';
import { integrationEvents } from '../../schemas/integration/integration-event.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failIntegrationModel } from './integration-model-error.ts';

const ENTITY_NAME = 'integrationAdmin';

/** The two delivery states an admin may requeue. */
export type IntegrationRequeueableStatus = Extract<IntegrationDeliveryStatus, 'failed' | 'dead'>;

/** A page request. */
interface PageInput {
    readonly page: number;
    readonly pageSize: number;
    readonly tx?: DrizzleClient;
}

/** Input of {@link IntegrationAdminModel.listDeliveries}. */
export interface ListIntegrationDeliveriesAdminInput extends PageInput {
    readonly clientId?: string;
    readonly status?: IntegrationDeliveryStatus;
}

/** One row of the deliveries list. */
export interface IntegrationDeliveryAdminRow {
    readonly id: string;
    readonly clientId: string;
    readonly clientSlug: string;
    readonly clientName: string;
    readonly eventId: string;
    readonly eventSeq: number;
    readonly eventType: string;
    readonly status: IntegrationDeliveryStatus;
    readonly attempts: number;
    readonly lastHttpStatus: number | null;
    readonly lastError: string | null;
    readonly nextAttemptAt: Date;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

/** A page of rows and the total that matches the filters. */
export interface IntegrationAdminPage<T> {
    readonly items: readonly T[];
    readonly total: number;
}

/** Delivery count of one client in one state. */
export interface IntegrationDeliveryStatusCount {
    readonly clientId: string;
    readonly status: IntegrationDeliveryStatus;
    readonly count: number;
}

/** Input of {@link IntegrationAdminModel.requeueDeliveries}: explicit ids, or a client and a state. */
export type RequeueIntegrationDeliveriesModelInput = (
    | { readonly ids: readonly string[] }
    | { readonly clientId: string; readonly status: IntegrationRequeueableStatus }
) & {
    /** Written as `next_attempt_at` and `updated_at`; leases ending by then count as expired. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
};

/** One quarantined event. */
export interface IntegrationQuarantinedEventRow {
    readonly id: string;
    readonly seq: number;
    readonly type: string;
    readonly occurredAt: Date;
    readonly quarantinedAt: Date;
    readonly quarantineReason: string;
}

/** The SQL offset of a page. */
function offsetOf(input: PageInput): number {
    return (input.page - 1) * input.pageSize;
}

/** Admin reads and requeue of the integration outbox. */
export class IntegrationAdminModel {
    /** Resolves the transaction client when given, the shared client otherwise. */
    private client(tx?: DrizzleClient): DrizzleClient {
        return tx ?? getDb();
    }

    /**
     * Lists deliveries, newest first, with their client (id, slug, name) and their
     * event (id, seq, type). Never selects a credential column of the client.
     *
     * @param input - Optional client and state filters, the page and an optional transaction.
     * @returns The page and the total.
     * @throws DbError if the query fails.
     */
    async listDeliveries(
        input: ListIntegrationDeliveriesAdminInput
    ): Promise<IntegrationAdminPage<IntegrationDeliveryAdminRow>> {
        const filters: SQL[] = [];
        if (input.clientId) filters.push(eq(integrationDeliveries.clientId, input.clientId));
        if (input.status) filters.push(eq(integrationDeliveries.status, input.status));
        const where = filters.length > 0 ? and(...filters) : undefined;
        try {
            const db = this.client(input.tx);
            const rows = await db
                .select({
                    id: integrationDeliveries.id,
                    clientId: integrationDeliveries.clientId,
                    clientSlug: integrationClients.slug,
                    clientName: integrationClients.name,
                    eventId: integrationDeliveries.eventId,
                    eventSeq: integrationEvents.seq,
                    eventType: integrationEvents.type,
                    status: integrationDeliveries.status,
                    attempts: integrationDeliveries.attempts,
                    lastHttpStatus: integrationDeliveries.lastHttpStatus,
                    lastError: integrationDeliveries.lastError,
                    nextAttemptAt: integrationDeliveries.nextAttemptAt,
                    createdAt: integrationDeliveries.createdAt,
                    updatedAt: integrationDeliveries.updatedAt
                })
                .from(integrationDeliveries)
                .innerJoin(
                    integrationClients,
                    eq(integrationClients.id, integrationDeliveries.clientId)
                )
                .innerJoin(
                    integrationEvents,
                    eq(integrationEvents.id, integrationDeliveries.eventId)
                )
                .where(where)
                .orderBy(desc(integrationDeliveries.createdAt), desc(integrationDeliveries.id))
                .limit(input.pageSize)
                .offset(offsetOf(input));
            const [count] = await db
                .select({ total: sql<number>`count(*)::int` })
                .from(integrationDeliveries)
                .where(where);
            return { items: rows, total: Number(count?.total ?? 0) };
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'listDeliveries',
                context: { clientId: input.clientId, status: input.status },
                error
            });
        }
    }

    /**
     * Counts the `pending`, `failed` and `dead` deliveries of every client.
     *
     * @param input - An optional transaction.
     * @returns One entry per client and state that has at least one delivery.
     * @throws DbError if the query fails.
     */
    async countDeliveriesByClient(
        input: { readonly tx?: DrizzleClient } = {}
    ): Promise<readonly IntegrationDeliveryStatusCount[]> {
        try {
            const rows = await this.client(input.tx)
                .select({
                    clientId: integrationDeliveries.clientId,
                    status: integrationDeliveries.status,
                    count: sql<number>`count(*)::int`
                })
                .from(integrationDeliveries)
                .where(inArray(integrationDeliveries.status, ['pending', 'failed', 'dead']))
                .groupBy(integrationDeliveries.clientId, integrationDeliveries.status);
            return rows.map((row) => ({ ...row, count: Number(row.count) }));
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'countDeliveriesByClient',
                context: {},
                error
            });
        }
    }

    /**
     * Requeues `failed` and `dead` deliveries (spec 7.9): `status = 'pending'`,
     * `attempts = 0`, `next_attempt_at = now`, and `first_attempt_at = NULL`, which
     * is what anchors the 7-day window (`decideIntegrationDeliveryOutcome`), so the
     * next attempt starts a new one. `last_http_status` and `last_error` are kept
     * for diagnosis. A row still under a live lease (being sent right now) and a
     * row in any other state are left alone.
     *
     * @param input - The ids, or a client and a state; the instant and an optional transaction.
     * @returns How many deliveries were requeued.
     * @throws DbError if the update fails.
     */
    async requeueDeliveries(input: RequeueIntegrationDeliveriesModelInput): Promise<number> {
        const target =
            'ids' in input
                ? inArray(integrationDeliveries.id, [...input.ids])
                : and(
                      eq(integrationDeliveries.clientId, input.clientId),
                      eq(integrationDeliveries.status, input.status)
                  );
        if ('ids' in input && input.ids.length === 0) return 0;
        try {
            const rows = await this.client(input.tx)
                .update(integrationDeliveries)
                .set({
                    status: 'pending',
                    attempts: 0,
                    firstAttemptAt: null,
                    nextAttemptAt: input.now,
                    lockedUntil: null,
                    updatedAt: input.now
                })
                .where(
                    and(
                        target,
                        inArray(integrationDeliveries.status, ['failed', 'dead']),
                        or(
                            sql`${integrationDeliveries.lockedUntil} IS NULL`,
                            lte(integrationDeliveries.lockedUntil, input.now)
                        )
                    )
                )
                .returning({ id: integrationDeliveries.id });
            return rows.length;
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'requeueDeliveries',
                context: 'ids' in input ? { ids: input.ids.length } : { clientId: input.clientId },
                error
            });
        }
    }

    /**
     * Lists quarantined events, newest first.
     *
     * @param input - The page and an optional transaction.
     * @returns The page and the total.
     * @throws DbError if the query fails.
     */
    async listQuarantinedEvents(
        input: PageInput
    ): Promise<IntegrationAdminPage<IntegrationQuarantinedEventRow>> {
        const where = isNotNull(integrationEvents.quarantinedAt);
        try {
            const db = this.client(input.tx);
            const rows = await db
                .select({
                    id: integrationEvents.id,
                    seq: integrationEvents.seq,
                    type: integrationEvents.type,
                    occurredAt: integrationEvents.occurredAt,
                    quarantinedAt: integrationEvents.quarantinedAt,
                    quarantineReason: integrationEvents.quarantineReason
                })
                .from(integrationEvents)
                .where(where)
                .orderBy(desc(integrationEvents.seq))
                .limit(input.pageSize)
                .offset(offsetOf(input));
            const [count] = await db
                .select({ total: sql<number>`count(*)::int` })
                .from(integrationEvents)
                .where(where);
            return {
                // The CHECK pairs quarantined_at with quarantine_reason, and the filter
                // keeps only rows with the first: both are set.
                items: rows.map((row) => ({
                    ...row,
                    quarantinedAt: row.quarantinedAt ?? row.occurredAt,
                    quarantineReason: row.quarantineReason ?? ''
                })),
                total: Number(count?.total ?? 0)
            };
        } catch (error) {
            failIntegrationModel({
                entity: ENTITY_NAME,
                method: 'listQuarantinedEvents',
                context: { page: input.page },
                error
            });
        }
    }
}

/** Singleton instance of {@link IntegrationAdminModel}. */
export const integrationAdminModel = new IntegrationAdminModel();
