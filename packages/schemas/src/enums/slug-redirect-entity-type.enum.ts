/**
 * Slug Redirect Entity Type Enum (HOS-3080)
 *
 * The content entities whose public detail URL is built from a slug, and whose
 * retired slugs are therefore recorded in `entity_slug_history` so the old URL
 * can answer `301` to the current one instead of `404`.
 *
 * The values are lowercase on purpose: they are the same names the cache-tag
 * vocabulary (`@repo/cache-tags`) and the web app's public-path map
 * (`ENTITY_PUBLIC_PATHS`) already use for these six entities, so a value can
 * cross all three layers without a mapping table that could drift.
 */
export enum SlugRedirectEntityTypeEnum {
    ACCOMMODATION = 'accommodation',
    DESTINATION = 'destination',
    EVENT = 'event',
    POST = 'post',
    VENUE = 'venue',
    EXPERIENCE = 'experience'
}
