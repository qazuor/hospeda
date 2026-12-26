/**
 * accommodation.media-read.ts
 *
 * Async read-side glue that loads `accommodation_media` rows and attaches the
 * composed `Media` shape onto accommodation entities (SPEC-204, T-013).
 *
 * Read switch:
 *  - `featuredImage`, `gallery`, and `archivedGallery` are READ from the
 *    relational table via {@link composeAccommodationMedia}.
 *  - `videos` come from the entity's own `videos` column (HOS-372). They were
 *    never migrated to the relational table — a video is an external YouTube/Vimeo
 *    URL rather than an uploaded asset — but the `media` JSONB blob that used to
 *    hold them is gone, so reading `entity.media.videos` yields `undefined` and
 *    silently strips every video from the response.
 *  - Writes still go to BOTH stores (write-both stays on until P3), so the JSONB
 *    column remains consistent for the raw-JSONB readers not yet migrated
 *    (search cover-image, bookmark enrichment, billing limit/downgrade) — those
 *    move to the table in P3 (T-024 cutover).
 *
 * Both helpers use the batch finder `findByAccommodations` (one `IN` query) so
 * list/search composition does not incur an N+1.
 *
 * Empty-composition fidelity: when an accommodation has no photos and no videos,
 * the composed object is `{}`. To avoid a `null → {}` shape drift that would
 * break the T-015 golden shape-stability test, the original `media` value is
 * preserved in that case.
 *
 * Fail-hard contract: a DB error from `findByAccommodations` propagates (no catch,
 * no JSONB fallback). In P2 the relational table is the read source of truth, so a
 * failure to read it SHOULD surface rather than silently serve a stale JSONB blob.
 *
 * Scope (T-013): only the standard service read chokepoints route through these
 * helpers — `_afterGetByField` (getById/slug/name/adminGetById), `_afterList`,
 * `_afterSearch`, and `getSummary`. Read paths that bypass those hooks and still
 * read JSONB directly are DEFERRED to P3 (T-024 cutover), and are safe in P2
 * because write-both keeps the JSONB column in sync:
 *   - `getByDestination`, `getByOwner`, `getTopRated`, `getTopRatedByDestination`
 *     (build their response without the list hooks).
 *   - raw-JSONB readers outside this service: search cover-image, bookmark
 *     enrichment, billing limit/downgrade services.
 *
 * Direct consumers: routes/services that bypass `AccommodationService` entirely
 * (their own raw `getDb()` query, not `.search()`/`.findAll()`) cannot go through
 * the chokepoints above either, but — unlike the deferred list — DO need composed
 * media, so they call {@link composeAccommodationMedia} (or the batch model finder
 * `findByAccommodations` + the composer) directly instead of these attach helpers,
 * which expect a full `Accommodation` entity. Known direct consumers:
 *   - `SocialPublicDataService.fetchAccommodations` (HOS-66 T-024).
 *   - `apps/api/src/routes/accommodation/public/similar.ts` (HOS-963 — this route
 *     was overlooked in the original P2 migration, not deliberately deferred; its
 *     raw query never read the (dropped) `media` JSONB column at all).
 *
 * @module accommodation.media-read
 */

import type { AccommodationMediaModel, DrizzleClient } from '@repo/db';
import type { Accommodation, AccommodationMedia } from '@repo/schemas';
import { composeAccommodationMedia } from './accommodation.media-compose';

// ---------------------------------------------------------------------------
// Private helper
// ---------------------------------------------------------------------------

/**
 * Returns the entity with its `media` rebuilt from the supplied rows, preserving
 * the original `media` value when there is nothing to compose (see module note).
 */
function withComposedMedia<T extends Accommodation>(
    entity: T,
    rows: readonly AccommodationMedia[]
): T {
    const composed = composeAccommodationMedia({ rows, videos: entity.videos });
    const hasContent = Object.keys(composed).length > 0;
    return { ...entity, media: hasContent ? composed : entity.media } as T;
}

// ---------------------------------------------------------------------------
// Public attach helpers
// ---------------------------------------------------------------------------

/**
 * Loads the media rows for a single accommodation and attaches the composed
 * `Media` shape. No-op for `null` (single-read miss).
 *
 * @param input.entity     - The accommodation (or `null`).
 * @param input.mediaModel - The `accommodation_media` model.
 * @param input.tx         - Optional active transaction client.
 */
export async function attachComposedMedia<T extends Accommodation>(input: {
    entity: T | null;
    mediaModel: AccommodationMediaModel;
    tx?: DrizzleClient;
}): Promise<T | null> {
    const { entity, mediaModel, tx } = input;
    if (!entity) return entity;
    const grouped = await mediaModel.findByAccommodations({
        accommodationIds: [entity.id],
        owner: 'listing',
        tx
    });
    return withComposedMedia(entity, grouped.get(entity.id) ?? []);
}

/**
 * Loads the media rows for a list of accommodations in a single batch query and
 * attaches the composed `Media` shape to each. No-op for an empty list.
 *
 * @param input.items      - The accommodation list.
 * @param input.mediaModel - The `accommodation_media` model.
 * @param input.tx         - Optional active transaction client.
 */
export async function attachComposedMediaList<T extends Accommodation>(input: {
    items: readonly T[];
    mediaModel: AccommodationMediaModel;
    tx?: DrizzleClient;
}): Promise<T[]> {
    const { items, mediaModel, tx } = input;
    if (!items || items.length === 0) return [...items];
    const grouped = await mediaModel.findByAccommodations({
        accommodationIds: items.map((i) => i.id),
        owner: 'listing',
        tx
    });
    return items.map((item) => withComposedMedia(item, grouped.get(item.id) ?? []));
}
