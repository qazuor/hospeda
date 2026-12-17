/**
 * Cache purge of an event's public page and of the pages that 301 to it.
 *
 * Every write hook of `EventService` used to repeat the same best-effort
 * `scheduleRevalidation` block; it lives here once. Since HOS-3086 a change to
 * an edition can also flip the answer of its PREDECESSORS between 301 and 200
 * (publishing the successor, hiding it, deleting it, relinking), so those
 * pages are purged too.
 */
import { createLogger } from '@repo/logger';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import { collectPredecessors, type EventSuccessionReader } from './event.succession';

const logger = createLogger('event-revalidation');

/**
 * Purges the cached public pages of every edition whose chain passes through
 * `eventId`.
 *
 * Traversal and purging are separate on purpose: the walk goes THROUGH
 * soft-deleted editions, exactly as the public resolver does (A → B(deleted)
 * → C still makes A answer 301 to C), while only the editions that are not
 * deleted are purged, since a deleted edition has no public page to refresh.
 * Best-effort: a failure is logged and never thrown.
 *
 * @param input.eventId - The edition that changed.
 * @param input.reader - Database port of the succession chain.
 */
export async function schedulePredecessorRevalidation({
    eventId,
    reader
}: {
    readonly eventId: string;
    readonly reader: EventSuccessionReader;
}): Promise<void> {
    const service = getRevalidationService();
    if (!service) return;
    try {
        const { rows } = await collectPredecessors({ eventId, reader });
        for (const row of rows) {
            if (row.deletedAt !== null) continue;
            service.scheduleRevalidation({ entityType: 'event', slug: row.slug, id: row.id });
        }
    } catch (error) {
        logger.warn(
            { error, entityType: 'event', eventId },
            'Predecessor revalidation failed (non-blocking)'
        );
    }
}

/**
 * Purges an event's cached public page and, when `reader` is given, the pages
 * of its predecessors (fire-and-forget, see
 * {@link schedulePredecessorRevalidation}). Never throws: a revalidation
 * failure must not undo a committed write.
 *
 * @param input.slug - The event's slug, when known.
 * @param input.id - The event's id, when known.
 * @param input.reader - Succession port; omit it when the event can have no
 *   predecessors (a fresh create) or they were already handled.
 */
export function scheduleEventRevalidation({
    slug,
    id: eventId,
    reader
}: {
    readonly slug: string | undefined;
    readonly id: string | undefined;
    readonly reader?: EventSuccessionReader;
}): void {
    try {
        getRevalidationService()?.scheduleRevalidation({ entityType: 'event', slug, id: eventId });
    } catch (error) {
        logger.warn(
            { error, entityType: 'event' },
            'Revalidation scheduling failed (non-blocking)'
        );
    }
    if (eventId && reader) void schedulePredecessorRevalidation({ eventId, reader });
}
