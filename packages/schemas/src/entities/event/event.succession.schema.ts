import { z } from 'zod';
import { EventIdSchema } from '../../common/id.schema.js';

/**
 * Edition succession of a recurring event (HOS-3086).
 *
 * An event may name, by hand in the admin, the event that continues it
 * (`succeededByEventId`, e.g. "Fiesta 2027" → "Fiesta 2028"). Once the chain
 * that starts at an edition reaches a PUBLISHED edition, the older edition's
 * public page answers a 301 to it. The link is never inferred from the slug.
 */

/**
 * The longest chain of editions, in hops (links), the model allows. A real
 * chain is one hop per year. Enforced on every write (a link that would make
 * any chain longer is refused with {@link EventSuccessionErrorReason.TOO_DEEP})
 * and fail-closed on every read (a chain longer than this resolves to nothing).
 */
export const EVENT_SUCCESSION_MAX_DEPTH = 20;

/**
 * Machine-readable `reason` of the 400 a write answers when the succession
 * link it carries is not acceptable. Travels as `error.reason` in the API
 * response, next to `error.code: 'VALIDATION_ERROR'`.
 */
export const EventSuccessionErrorReason = {
    /** The event names itself as its own successor. */
    SELF_LINK: 'EVENT_SUCCESSION_SELF_LINK',
    /** Following the successor's own chain leads back to this event. */
    CYCLE: 'EVENT_SUCCESSION_CYCLE',
    /** The named successor does not exist or is deleted. */
    TARGET_NOT_FOUND: 'EVENT_SUCCESSION_TARGET_NOT_FOUND',
    /** The link would make a chain longer than {@link EVENT_SUCCESSION_MAX_DEPTH}. */
    TOO_DEEP: 'EVENT_SUCCESSION_TOO_DEEP'
} as const;

/** Union of {@link EventSuccessionErrorReason} values. */
export type EventSuccessionErrorReasonValue =
    (typeof EventSuccessionErrorReason)[keyof typeof EventSuccessionErrorReason];

/**
 * The successor a PUBLIC event payload carries: the LAST published edition of
 * the chain that starts at this event, resolved server-side so the web answers
 * one single 301 hop.
 *
 * Absent (or `null`) when the event has no successor or none of the chain is
 * published. An unpublished successor is never exposed, not even its id.
 */
export const EventSuccessorPublicSchema = z.object({
    /** Id of the published successor edition (used for its cache tag). */
    id: EventIdSchema,
    /** Current slug of the published successor edition. */
    slug: z.string().min(1)
});

/** Inferred type of {@link EventSuccessorPublicSchema}. */
export type EventSuccessorPublic = z.infer<typeof EventSuccessorPublicSchema>;
