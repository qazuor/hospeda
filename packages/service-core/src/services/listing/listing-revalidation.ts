/**
 * Shared edge-cache revalidation for listings (HOS-389 §4).
 *
 * `BaseListingService` already owned this logic as a private method,
 * reachable only from create/update. The gallery mutations live in standalone
 * modules (`venue.media.ts`, `experience.media.ts`) that receive a model
 * rather than the service, so they could not call it — which is why a photo
 * change never purged the public page.
 *
 * The mechanism moves here so BOTH callers share ONE implementation. Copying it
 * into the two media modules would have produced three copies of a best-effort
 * side effect, which is exactly how the halves drift apart: one gets a fix the
 * others never see.
 *
 * @module services/listing/listing-revalidation
 */

import { DestinationModel } from '@repo/db';
import { createLogger } from '@repo/logger';
import { PublicationStatusEnum } from '@repo/schemas';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';

/** Logger for the media entry point, which has no service instance to borrow one from. */
const mediaRevalidationLogger = createLogger('listing-media-revalidation');

/**
 * The listing entity types that have a cached public detail page.
 *
 * Not exported: every consumer of {@link scheduleListingRevalidation}
 * and {@link scheduleListingMediaRevalidation} passes a literal directly rather
 * than importing this type — it exists only to name the parameter here.
 * `'accommodation'` is used by the changes to the units of a listing (HOS-55).
 */
type ListingRevalidationEntityType = 'accommodation' | 'venue' | 'experience';

/**
 * The listing fields a purge needs. Typed structurally rather than against a
 * concrete entity so both the service (generic over `TEntity`) and the media
 * modules can pass what they already hold.
 */
export interface RevalidatableListing {
    readonly id: string;
    readonly slug: string;
    readonly destinationId?: string | null;
    readonly publicationStatus?: string | null;
}

/** Minimal logger surface — avoids importing the service's own logger type. */
interface RevalidationLogger {
    warn(context: Record<string, unknown>, message: string): void;
}

/**
 * Whether a listing is visible to the public, and therefore worth purging.
 *
 * A listing is public iff its `publicationStatus` is `PUBLISHED` (AC:V5:5;
 * V6.9b replaced the old `lifecycleState`/`visibility` pair, HOS-1641). Reads
 * the field as a string because `ListingEntity` types it as `string | null`,
 * and compares against the enum rather than a string literal so a renamed enum
 * value is a compile error rather than a silent always-false.
 *
 * @param entity - The listing to test.
 * @returns `true` when the listing has a public page.
 */
export function isListingPubliclyVisible(entity: RevalidatableListing): boolean {
    return entity.publicationStatus === PublicationStatusEnum.PUBLISHED;
}

/**
 * Schedules a cache purge for one listing.
 *
 * Two rules, both inherited from the accommodation side:
 *
 * 1. **Only when publicly visible.** A listing that is not PUBLISHED has no public
 *    footprint, so purging its (nonexistent) pages is waste, and produced
 *    spurious 404s in production under HOS-203.
 * 2. **Never blocking.** A Cloudflare outage must not fail the write that
 *    triggered it — including a photo upload.
 *
 * The parent destination is resolved to a slug because the destination detail
 * page surfaces its listings, so it goes stale too. Resolution failure
 * degrades to purging the listing's own tags rather than throwing: a partial
 * purge beats a failed write.
 *
 * @param entityType - `'accommodation'`, `'venue'` or `'experience'`.
 * @param entity - The listing a public footprint is being purged for.  That
 *   is the POST-write row when the write published the listing or kept it
 *   public, and the PRE-write row when the write UNPUBLISHED it (HOS-1337):
 *   the post-write row is PRIVATE and the guard below would skip it, but the
 *   cached PUBLIC pages are exactly what must be evicted — the same rule the
 *   accommodation `_afterUpdate` path applies to an ACTIVE→DRAFT unpublish.
 *   In both cases the row passed satisfies the publicly-visible guard.
 * @param resolveDestinationSlug - Resolver for the parent destination's slug.
 * @param logger - Where a scheduling failure is reported.
 */
export async function scheduleListingRevalidation({
    entityType,
    entity,
    resolveDestinationSlug,
    logger
}: {
    readonly entityType: ListingRevalidationEntityType;
    readonly entity: RevalidatableListing;
    readonly resolveDestinationSlug: (destinationId: string) => Promise<string | undefined>;
    readonly logger: RevalidationLogger;
}): Promise<void> {
    if (!isListingPubliclyVisible(entity)) return;

    try {
        const destinationSlug = entity.destinationId
            ? await resolveDestinationSlug(entity.destinationId)
            : undefined;

        getRevalidationService()?.scheduleRevalidation({
            entityType,
            id: entity.id,
            slug: entity.slug,
            destinationSlug
        });
    } catch (error) {
        logger.warn({ error, entityType }, 'Revalidation scheduling failed (non-blocking)');
    }
}

// ---------------------------------------------------------------------------
// Standalone entry points (no service instance in hand)
// ---------------------------------------------------------------------------

/**
 * Looks a destination's slug up for a caller that holds no `DestinationModel`.
 *
 * Extracted (HOS-1286) so the media path and the billing-driven featured sync
 * share ONE lookup instead of two copies of the same best-effort try/catch —
 * the failure this module's own header describes ("three copies of a
 * best-effort side effect… one gets a fix the others never see").
 *
 * @param destinationId - The listing's parent destination.
 * @returns The destination's slug, or `undefined` when it cannot be resolved.
 *   Never throws: a partial purge beats a failed write.
 */
export async function resolveListingDestinationSlug(
    destinationId: string
): Promise<string | undefined> {
    try {
        const destination = await new DestinationModel().findById(destinationId);
        const slug = (destination as { slug?: unknown } | null)?.slug;
        return typeof slug === 'string' && slug.length > 0 ? slug : undefined;
    } catch {
        // Best-effort enrichment: a partial purge beats a failed write.
        return undefined;
    }
}

/** Logger reused by every standalone entry point in this module. */
export const standaloneListingRevalidationLogger = mediaRevalidationLogger;

/**
 * Purges a listing after one of its gallery mutations (HOS-389 §4).
 *
 * The gallery functions are standalone modules that hold a model, not the
 * service, so they cannot reach `_scheduleListingRevalidation`. This is their
 * door into the same mechanism — one implementation, two entry points.
 *
 * It resolves the destination slug itself through
 * {@link resolveListingDestinationSlug}, since the media modules have no
 * `DestinationModel` dependency of their own; a lookup failure degrades to
 * purging the listing's own tags rather than throwing, matching every other
 * revalidation path.
 *
 * @param entityType - `'venue'` or `'experience'`.
 * @param listing - The listing whose gallery just changed.
 */
export async function scheduleListingMediaRevalidation({
    entityType,
    listing
}: {
    readonly entityType: ListingRevalidationEntityType;
    readonly listing: RevalidatableListing;
}): Promise<void> {
    await scheduleListingRevalidation({
        entityType,
        entity: listing,
        resolveDestinationSlug: resolveListingDestinationSlug,
        logger: mediaRevalidationLogger
    });
}
