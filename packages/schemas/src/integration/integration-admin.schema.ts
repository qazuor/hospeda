import { z } from 'zod';
import { IntegrationClientSchema } from './integration-client.schema.js';
import { IntegrationEventTypeSchema } from './integration-event-types.js';

/**
 * Admin DTOs of the outbound integrations outbox (HOS-2780 spec 7.9, 7.11, section 9):
 * the deliveries list and requeue, the quarantined events list, the client list
 * counts and the historical backfill. None of these shapes carries a key hash, an
 * encrypted secret or a plaintext credential (AC-21).
 */

/** States of one push delivery (spec 7.6). Mirrors `integration_delivery.status`. */
export const IntegrationDeliveryStatusSchema = z.enum(['pending', 'delivered', 'failed', 'dead']);

/** One delivery state. */
export type IntegrationDeliveryStatus = z.infer<typeof IntegrationDeliveryStatusSchema>;

/** Delivery states an admin can requeue: the two a push gave up on, for now or for good. */
export const IntegrationRequeueableDeliveryStatusSchema = z.enum(['failed', 'dead']);

/** One requeueable delivery state. */
export type IntegrationRequeueableDeliveryStatus = z.infer<
    typeof IntegrationRequeueableDeliveryStatusSchema
>;

/**
 * Filters of `GET /api/v1/admin/integrations/deliveries` (page and pageSize are
 * added by the admin list route factory).
 */
export const IntegrationDeliveryAdminFilterSchema = z.object({
    clientId: z.string().uuid().optional().describe('Only deliveries of this client'),
    status: IntegrationDeliveryStatusSchema.optional().describe('Only deliveries in this state')
});

/** Parsed delivery filters. */
export type IntegrationDeliveryAdminFilter = z.infer<typeof IntegrationDeliveryAdminFilterSchema>;

/** One row of the deliveries list: the delivery, its client and its event. */
export const IntegrationDeliveryAdminItemSchema = z
    .object({
        id: z.string().uuid(),
        client: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }).strict(),
        event: z
            .object({
                id: z.string().uuid(),
                seq: z.number().int().nonnegative(),
                type: IntegrationEventTypeSchema
            })
            .strict(),
        status: IntegrationDeliveryStatusSchema,
        attempts: z.number().int().nonnegative(),
        lastHttpStatus: z.number().int().nullable(),
        /** A class and a short message (`timeout`, `http_503`), never a response body. */
        lastError: z.string().nullable(),
        nextAttemptAt: z.date(),
        createdAt: z.date(),
        updatedAt: z.date()
    })
    .strict();

/** One delivery as the admin list shows it. */
export type IntegrationDeliveryAdminItem = z.infer<typeof IntegrationDeliveryAdminItemSchema>;

/**
 * Body of `POST /api/v1/admin/integrations/deliveries/requeue`: either explicit ids,
 * or every delivery of one client in one requeueable state.
 */
export const RequeueIntegrationDeliveriesInputSchema = z.union([
    z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).strict(),
    z
        .object({
            clientId: z.string().uuid(),
            status: IntegrationRequeueableDeliveryStatusSchema
        })
        .strict()
]);

/** Parsed requeue body. */
export type RequeueIntegrationDeliveriesInput = z.infer<
    typeof RequeueIntegrationDeliveriesInputSchema
>;

/** Result of a requeue: how many deliveries are pending again. */
export const RequeueIntegrationDeliveriesResultSchema = z
    .object({ requeued: z.number().int().nonnegative() })
    .strict();

/** Requeue result. */
export type RequeueIntegrationDeliveriesResult = z.infer<
    typeof RequeueIntegrationDeliveriesResultSchema
>;

/** One quarantined event: never delivered, kept for inspection (spec 7.4). */
export const IntegrationQuarantinedEventSchema = z
    .object({
        id: z.string().uuid(),
        seq: z.number().int().nonnegative(),
        type: IntegrationEventTypeSchema,
        occurredAt: z.date(),
        quarantinedAt: z.date(),
        /** Zod issue paths and codes, or `oversized`. Never values. */
        quarantineReason: z.string()
    })
    .strict();

/** One quarantined event. */
export type IntegrationQuarantinedEvent = z.infer<typeof IntegrationQuarantinedEventSchema>;

/** Deliveries of one client per non-final or failed state (section 9). */
export const IntegrationDeliveryCountsSchema = z
    .object({
        pending: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        dead: z.number().int().nonnegative()
    })
    .strict();

/** Delivery counts of one client. */
export type IntegrationDeliveryCounts = z.infer<typeof IntegrationDeliveryCountsSchema>;

/** One client of the admin list: the client view plus its delivery counts (additive). */
export const IntegrationClientListItemSchema = IntegrationClientSchema.extend({
    deliveryCounts: IntegrationDeliveryCountsSchema
});

/** One client of the admin list. */
export type IntegrationClientListItem = z.infer<typeof IntegrationClientListItemSchema>;

/**
 * Body of `GET /api/v1/admin/integrations/clients`. `items` keeps the PR 4 client
 * fields; `oldestUntranslatedFactAgeSeconds` is global (facts belong to no client):
 * the age of the oldest pending `integration_fact`, null when there is none.
 */
export const IntegrationClientListResponseSchema = z.object({
    items: z.array(IntegrationClientListItemSchema),
    oldestUntranslatedFactAgeSeconds: z.number().int().nonnegative().nullable()
});

/** The admin client list. */
export type IntegrationClientListResponse = z.infer<typeof IntegrationClientListResponseSchema>;

/** Body of `POST /api/v1/admin/integrations/clients/:id/backfill`. */
export const IntegrationBackfillInputSchema = z
    .object({ dryRun: z.boolean().optional().default(false) })
    .strict();

/** Parsed backfill body. */
export type IntegrationBackfillInput = z.infer<typeof IntegrationBackfillInputSchema>;

/** Inserted and skipped events of one type. */
export const IntegrationBackfillTypeCountSchema = z
    .object({
        type: IntegrationEventTypeSchema,
        inserted: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative()
    })
    .strict();

/** A source row the backfill could not translate: its table, id and the error code. */
export const IntegrationBackfillFailureSchema = z
    .object({
        table: z.string(),
        rowId: z.string(),
        /** An error name and code (`IntegrationFactUndecidedError:APPLIED_CHANGE_AMBIGUOUS`), never row values. */
        reason: z.string()
    })
    .strict();

/** One untranslatable source row. */
export type IntegrationBackfillFailure = z.infer<typeof IntegrationBackfillFailureSchema>;

/**
 * Report of a historical backfill (spec 7.11). With `dryRun` nothing is written:
 * `inserted` counts the events that WOULD be inserted. `skipped` events already
 * existed (same natural key, written live or by an earlier backfill). `deferred` rows
 * still had a captured change pending or failed: the live relay emits them.
 */
export const IntegrationBackfillReportSchema = z
    .object({
        clientId: z.string().uuid(),
        dryRun: z.boolean(),
        /** Synthetic facts built from the current rows and the recorded history. */
        facts: z.number().int().nonnegative(),
        inserted: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
        /** Inserted events stored quarantined (invalid payload or oversized). */
        quarantined: z.number().int().nonnegative(),
        /** Rows left to the live relay because a captured change was still pending or failed. */
        deferred: z.number().int().nonnegative(),
        byType: z.array(IntegrationBackfillTypeCountSchema),
        failures: z.array(IntegrationBackfillFailureSchema)
    })
    .strict();

/** A backfill report. */
export type IntegrationBackfillReport = z.infer<typeof IntegrationBackfillReportSchema>;

/**
 * Answer of a REAL backfill run from the admin route (HTTP 202): the run goes on in the
 * background of the API process, and its report is written to the audit log when it
 * ends. `runId` names that run in the logs and the audit entry.
 */
export const IntegrationBackfillStartedSchema = z
    .object({
        started: z.literal(true),
        runId: z.string().uuid()
    })
    .strict();

/** A started background backfill. */
export type IntegrationBackfillStarted = z.infer<typeof IntegrationBackfillStartedSchema>;

/**
 * Body of `POST /api/v1/admin/integrations/clients/:id/backfill`: the report of a dry run
 * (HTTP 200), or the started run of a real one (HTTP 202).
 */
export const IntegrationBackfillResponseSchema = z.union([
    IntegrationBackfillReportSchema,
    IntegrationBackfillStartedSchema
]);

/** The backfill route's answer. */
export type IntegrationBackfillResponse = z.infer<typeof IntegrationBackfillResponseSchema>;
