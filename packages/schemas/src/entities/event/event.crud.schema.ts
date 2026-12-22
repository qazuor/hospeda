import { z } from 'zod';
import { EventIdSchema } from '../../common/id.schema.js';
import { ModerationStatusEnumSchema } from '../../enums/index.js';
import { stripShapeDefaults } from '../../utils/utils.js';
import { EventSchema } from './event.schema.js';

/**
 * Event CRUD Schemas
 *
 * This file contains all schemas related to CRUD operations for events:
 * - Create (input/output)
 * - Update (input/output)
 * - Patch (input)
 * - Delete (input/output)
 * - Restore (input/output)
 * - Publish/Unpublish (input/output)
 */

// ============================================================================
// CREATE SCHEMAS
// ============================================================================

/**
 * Rejects an event whose date range ends before it starts.
 *
 * `end` is optional on {@link EventDateSchema}, so an event with only a start
 * is always valid; the check only fires when both bounds are present.
 *
 * WHY IT LIVES ON THE WRITE SCHEMAS AND NOT ON `EventDateSchema` (HOS-374):
 * `EventSchema` is also the READ contract — `EventProtectedSchema` /
 * `EventAdminSchema` derive from it and `stripWithSchema` re-parses every
 * response against them, throwing INTERNAL_ERROR (HTTP 500) on a mismatch.
 * Tightening the shared date subtype would therefore turn any already-stored
 * inverted row into a 500 on its own detail page, which is exactly the kind of
 * retroactive tightening the schema compatibility policy forbids. Constraining
 * only the create/update inputs blocks new bad data without making old data
 * unreadable.
 */
const isDateRangeOrdered = (input: {
    readonly date?: { readonly start: Date; readonly end?: Date };
}): boolean => {
    const range = input.date;
    if (!range?.end) return true;
    return range.end >= range.start;
};

/**
 * `.refine()` options for {@link isDateRangeOrdered}.
 *
 * A factory rather than a shared constant: Zod types `path` as a mutable
 * `PropertyKey[]`, so an `as const` object is rejected outright, and handing the
 * same array to two schemas would leave it aliased between them.
 */
const dateRangeOrderIssue = () => ({
    message: 'zodError.event.date.end.beforeStart',
    path: ['date', 'end']
});

/**
 * Schema for creating a new event
 * Omits auto-generated fields like id and audit fields
 * Makes slug optional since it can be auto-generated
 * Allows moderationState and tags for seed data
 * Makes moderationState optional (will default to PENDING if not provided)
 *
 * Carries the date-order refinement, so it is the single gate every writer
 * passes: both write surfaces reach it through `EventService.create`
 * (`createSchema`) — the protected route after `httpToDomainEventCreate`
 * flattens the HTTP body into the domain shape, the admin route after
 * `adminBodyToDomainEventCreate` stamps the actor onto the admin body.
 *
 * NOT a request body itself: it requires `authorId`, which no client can
 * supply (HOS-374 D-2, HOS-998). Admin routes declare
 * {@link EventAdminCreateBodySchema}.
 *
 * NOTE (Zod 4): `.pick()`, `.omit()` and `.partial()` THROW on a schema that
 * carries a refinement. Derive from `EventSchema` instead of from this schema.
 */
export const EventCreateInputSchema = EventSchema.omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    createdById: true,
    updatedById: true,
    deletedAt: true,
    deletedById: true
})
    .extend({
        slug: z.string().min(1, { message: 'zodError.event.slug.min' }).optional(),
        // Make moderationState optional for creation
        moderationState: ModerationStatusEnumSchema.optional()
    })
    .refine(isDateRangeOrdered, dateRangeOrderIssue());

/**
 * Request body for the ADMIN create-event endpoint.
 *
 * Identical to {@link EventCreateInputSchema} except that `authorId` is absent,
 * because it is not something a client can know: it is the authenticated actor
 * (HOS-374 D-2), stamped server-side by {@link adminBodyToDomainEventCreate}.
 *
 * WHY THIS EXISTS (HOS-998): the admin route used to declare the DOMAIN schema
 * as its request body. Route validation runs BEFORE the handler, so a required
 * `authorId` was demanded of a panel that has no field for it and no way to
 * acquire one — measured on staging at `a8ea95f04`, a fully completed "Nuevo
 * Evento" form came back with exactly one error, `authorId`, and the admin
 * alta could not be completed by any route. The protected tier had already
 * solved this with an author-free body plus a mapper; this is that same
 * arrangement for the admin tier's DOMAIN-shaped payload, which carries
 * `summary`, `tags`, `media` and `seo` that `EventCreateHttpSchema` has no
 * room for. Reusing the HTTP schema here would have traded one broken alta for
 * another.
 *
 * Derived from `EventSchema` rather than from `EventCreateInputSchema` because
 * Zod 4 `.omit()` THROWS on a schema that carries a refinement.
 */
export const EventAdminCreateBodySchema = EventSchema.omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    createdById: true,
    updatedById: true,
    deletedAt: true,
    deletedById: true,
    authorId: true,
    // HOS-3201: `seoI18n` is written only through the SeoEditor PATCH/PUT,
    // which records who wrote each translated SEO pair. An alta never carries it.
    seoI18n: true
})
    .extend({
        slug: z.string().min(1, { message: 'zodError.event.slug.min' }).optional(),
        // Make moderationState optional for creation
        moderationState: ModerationStatusEnumSchema.optional()
    })
    .refine(isDateRangeOrdered, dateRangeOrderIssue());

/** Inferred type for {@link EventAdminCreateBodySchema}. */
export type EventAdminCreateBody = z.infer<typeof EventAdminCreateBodySchema>;

/**
 * Turns an admin create body into the domain create input, stamping authorship
 * from the authenticated actor.
 *
 * Mirrors `httpToDomainEventCreate` on the protected tier: the two surfaces
 * differ in payload SHAPE, never in where authorship comes from. A body that
 * carries an `authorId` anyway loses to the actor — the spread puts `authorId`
 * last on purpose.
 *
 * @param body - The validated admin request body
 * @param authorId - The authenticated actor's id
 * @returns The domain create input accepted by `EventService.create`
 */
export const adminBodyToDomainEventCreate = (
    body: EventAdminCreateBody,
    authorId: string
): EventCreateInput =>
    ({
        ...body,
        authorId
    }) as EventCreateInput;

/**
 * Schema for event creation response
 * Returns the complete event object
 */
export const EventCreateOutputSchema = EventSchema;

// ============================================================================
// UPDATE SCHEMAS
// ============================================================================

/**
 * Schema for updating an event (PUT - complete replacement)
 * Omits auto-generated fields and makes all fields partial
 */
// Zod 4 .partial() keeps .default(); strip them so absent keys = no change (SPEC-217).
export const EventUpdateInputSchema = z
    .object(
        stripShapeDefaults(
            EventSchema.omit({
                id: true,
                createdAt: true,
                updatedAt: true,
                createdById: true,
                updatedById: true,
                deletedAt: true,
                deletedById: true,
                // HOS-374 §7.6.4 — the three state fields leave the generic update
                // payload. They now travel through dedicated single-purpose endpoints
                // (/moderate, /publish-state, /lifecycle-state), each gated by its own
                // permission. While they rode this payload, any actor holding
                // EVENT_UPDATE could approve and publish their own content, which made
                // every publication gate in the model bypassable by editing the field
                // directly. The previous comment here documented the opposite decision
                // (moderationState kept editable for the admin list) — that inline
                // widget now calls the dedicated endpoint instead.
                moderationState: true,
                visibility: true,
                lifecycleState: true,
                tags: true
            }).shape
        )
    )
    .partial()
    .strict()
    // Applies whenever the payload carries a `date`, which is always the whole
    // subobject (`start` + optional `end`) — there is no way to PATCH `end`
    // alone past this check.
    .refine(isDateRangeOrdered, dateRangeOrderIssue());

/**
 * Schema for partial event updates (PATCH)
 * Same as update but explicitly named for clarity
 */
export const EventPatchInputSchema = EventUpdateInputSchema;

/**
 * Schema for event update response
 * Returns the complete updated event object
 */
export const EventUpdateOutputSchema = EventSchema;

// ============================================================================
// DELETE SCHEMAS
// ============================================================================

/**
 * Schema for event deletion input
 * Requires ID and optional force flag for hard delete
 */
export const EventDeleteInputSchema = z.object({
    id: EventIdSchema,
    force: z
        .boolean({
            message: 'zodError.event.delete.force.invalidType'
        })
        .optional()
        .default(false)
});

/**
 * Schema for event deletion response
 * Returns success status and deletion timestamp
 */
export const EventDeleteOutputSchema = z.object({
    success: z
        .boolean({
            message: 'zodError.event.delete.success.required'
        })
        .default(true),
    deletedAt: z
        .date({
            message: 'zodError.event.delete.deletedAt.invalidType'
        })
        .optional()
});

// ============================================================================
// RESTORE SCHEMAS
// ============================================================================

/**
 * Schema for event restoration input
 * Requires only the event ID
 */
export const EventRestoreInputSchema = z.object({
    id: EventIdSchema
});

/**
 * Schema for event restoration response
 * Returns the complete restored event object
 */
export const EventRestoreOutputSchema = EventSchema;

// ============================================================================
// PUBLISH/UNPUBLISH SCHEMAS
// ============================================================================

/**
 * Schema for event publish input
 * Requires event ID and optional publish date
 */
export const EventPublishInputSchema = z.object({
    id: EventIdSchema,
    publishedAt: z
        .date({
            message: 'zodError.event.publish.publishedAt.invalidType'
        })
        .optional()
});

/**
 * Schema for event unpublish input
 * Requires only the event ID
 */
export const EventUnpublishInputSchema = z.object({
    id: EventIdSchema
});

/**
 * Schema for event publish/unpublish response
 * Returns the updated event object
 */
export const EventPublishOutputSchema = EventSchema;

// ============================================================================
// FEATURE TOGGLE SCHEMAS
// ============================================================================

/**
 * Schema for event feature toggle input
 * Requires event ID and feature status
 */
export const EventFeatureToggleInputSchema = z.object({
    id: EventIdSchema,
    isFeatured: z.boolean({
        message: 'zodError.event.featureToggle.isFeatured.required'
    })
});

/**
 * Schema for event feature toggle response
 * Returns the updated event object
 */
export const EventFeatureToggleOutputSchema = EventSchema;

// ============================================================================
// CANCEL/RESCHEDULE SCHEMAS
// ============================================================================

/**
 * Schema for event cancellation input
 * Requires event ID and optional cancellation reason
 */
export const EventCancelInputSchema = z.object({
    id: EventIdSchema,
    cancellationReason: z
        .string({
            message: 'zodError.event.cancel.cancellationReason.invalidType'
        })
        .min(1, { message: 'zodError.event.cancel.cancellationReason.min' })
        .max(500, { message: 'zodError.event.cancel.cancellationReason.max' })
        .optional(),
    notifyAttendees: z
        .boolean({
            message: 'zodError.event.cancel.notifyAttendees.invalidType'
        })
        .optional()
        .default(true)
});

/**
 * Schema for event reschedule input
 * Requires event ID and new dates
 */
export const EventRescheduleInputSchema = z.object({
    id: EventIdSchema,
    newStartDate: z.date({
        message: 'zodError.event.reschedule.newStartDate.required'
    }),
    newEndDate: z
        .date({
            message: 'zodError.event.reschedule.newEndDate.invalidType'
        })
        .optional(),
    rescheduleReason: z
        .string({
            message: 'zodError.event.reschedule.rescheduleReason.invalidType'
        })
        .min(1, { message: 'zodError.event.reschedule.rescheduleReason.min' })
        .max(500, { message: 'zodError.event.reschedule.rescheduleReason.max' })
        .optional(),
    notifyAttendees: z
        .boolean({
            message: 'zodError.event.reschedule.notifyAttendees.invalidType'
        })
        .optional()
        .default(true)
});

/**
 * Schema for event cancel/reschedule response
 * Returns the updated event object
 */
export const EventCancelRescheduleOutputSchema = EventSchema;

// ============================================================================
// DUPLICATE SCHEMAS
// ============================================================================

/**
 * Schema for event duplication input
 * Requires event ID and optional new details
 */
export const EventDuplicateInputSchema = z.object({
    id: EventIdSchema,
    name: z
        .string({
            message: 'zodError.event.duplicate.name.invalidType'
        })
        .min(1, { message: 'zodError.event.duplicate.name.min' })
        .max(200, { message: 'zodError.event.duplicate.name.max' })
        .optional(),
    slug: z
        .string({
            message: 'zodError.event.duplicate.slug.invalidType'
        })
        .min(1, { message: 'zodError.event.duplicate.slug.min' })
        .max(200, { message: 'zodError.event.duplicate.slug.max' })
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
            message: 'zodError.event.duplicate.slug.pattern'
        })
        .optional(),
    startDate: z
        .date({
            message: 'zodError.event.duplicate.startDate.invalidType'
        })
        .optional(),
    endDate: z
        .date({
            message: 'zodError.event.duplicate.endDate.invalidType'
        })
        .optional(),
    isDraft: z
        .boolean({
            message: 'zodError.event.duplicate.isDraft.invalidType'
        })
        .optional()
        .default(true)
});

/**
 * Schema for event duplication response
 * Returns the new duplicated event object
 */
export const EventDuplicateOutputSchema = EventSchema;

// ============================================================================
// BULK OPERATIONS SCHEMAS
// ============================================================================

/**
 * Schema for bulk event operations input
 * Requires array of event IDs and operation type
 */
export const EventBulkOperationInputSchema = z.object({
    ids: z
        .array(EventIdSchema, {
            message: 'zodError.event.bulkOperation.ids.required'
        })
        .min(1, { message: 'zodError.event.bulkOperation.ids.min' })
        .max(100, { message: 'zodError.event.bulkOperation.ids.max' }),
    operation: z.enum(
        ['delete', 'restore', 'publish', 'unpublish', 'feature', 'unfeature', 'cancel'],
        {
            message: 'zodError.event.bulkOperation.operation.enum'
        }
    ),
    force: z
        .boolean({
            message: 'zodError.event.bulkOperation.force.invalidType'
        })
        .optional()
        .default(false),
    publishedAt: z
        .date({
            message: 'zodError.event.bulkOperation.publishedAt.invalidType'
        })
        .optional(),
    cancellationReason: z
        .string({
            message: 'zodError.event.bulkOperation.cancellationReason.invalidType'
        })
        .min(1, { message: 'zodError.event.bulkOperation.cancellationReason.min' })
        .max(500, { message: 'zodError.event.bulkOperation.cancellationReason.max' })
        .optional(),
    notifyAttendees: z
        .boolean({
            message: 'zodError.event.bulkOperation.notifyAttendees.invalidType'
        })
        .optional()
        .default(true)
});

/**
 * Schema for bulk event operations response
 * Returns operation results for each event
 */
export const EventBulkOperationOutputSchema = z.object({
    success: z
        .boolean({
            message: 'zodError.event.bulkOperation.success.required'
        })
        .default(true),
    results: z.array(
        z.object({
            id: EventIdSchema,
            success: z.boolean(),
            error: z.string().optional()
        })
    ),
    summary: z.object({
        total: z.number().int().min(0),
        successful: z.number().int().min(0),
        failed: z.number().int().min(0)
    })
});

// ============================================================================
// TYPE EXPORTS
// ============================================================================

export type EventCreateInput = z.infer<typeof EventCreateInputSchema>;
export type EventCreateOutput = z.infer<typeof EventCreateOutputSchema>;
export type EventUpdateInput = z.infer<typeof EventUpdateInputSchema>;
export type EventPatchInput = z.infer<typeof EventPatchInputSchema>;
export type EventUpdateOutput = z.infer<typeof EventUpdateOutputSchema>;
export type EventDeleteInput = z.infer<typeof EventDeleteInputSchema>;
export type EventDeleteOutput = z.infer<typeof EventDeleteOutputSchema>;
export type EventRestoreInput = z.infer<typeof EventRestoreInputSchema>;
export type EventRestoreOutput = z.infer<typeof EventRestoreOutputSchema>;
export type EventPublishInput = z.infer<typeof EventPublishInputSchema>;
export type EventUnpublishInput = z.infer<typeof EventUnpublishInputSchema>;
export type EventPublishOutput = z.infer<typeof EventPublishOutputSchema>;
export type EventFeatureToggleInput = z.infer<typeof EventFeatureToggleInputSchema>;
export type EventFeatureToggleOutput = z.infer<typeof EventFeatureToggleOutputSchema>;
export type EventCancelInput = z.infer<typeof EventCancelInputSchema>;
export type EventRescheduleInput = z.infer<typeof EventRescheduleInputSchema>;
export type EventCancelRescheduleOutput = z.infer<typeof EventCancelRescheduleOutputSchema>;
export type EventDuplicateInput = z.infer<typeof EventDuplicateInputSchema>;
export type EventDuplicateOutput = z.infer<typeof EventDuplicateOutputSchema>;
export type EventBulkOperationInput = z.infer<typeof EventBulkOperationInputSchema>;
export type EventBulkOperationOutput = z.infer<typeof EventBulkOperationOutputSchema>;
