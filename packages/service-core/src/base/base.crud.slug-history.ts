import type { SlugRedirectEntityTypeEnum } from '@repo/schemas';

/**
 * One retired slug, ready to be written to `entity_slug_history` (HOS-3080).
 */
export interface RetiredSlug {
    /** Which slug-addressed entity the slug belonged to. */
    readonly entityType: SlugRedirectEntityTypeEnum;
    /** The entity that stopped answering to `oldSlug`. */
    readonly entityId: string;
    /** The slug the entity had before the update. */
    readonly oldSlug: string;
}

/**
 * Decides whether an update retires the entity's current slug.
 *
 * Reads the slug from the FINAL update payload — the one about to be written,
 * after normalizers and `_beforeUpdate` have run — rather than from the caller's
 * input. That is what catches the renames nobody asked for explicitly: the
 * listing services regenerate the slug inside `_beforeUpdate` when the name
 * changes (`shouldRegenerateSlugOnListingChange`), so the input never carries a
 * `slug` at all.
 *
 * Reading the payload rather than the row the database returns is also what
 * keeps the decision honest: the slug written is exactly the slug in the
 * payload, so the two agree in production, while the payload cannot be
 * contradicted by a test double returning an unrelated row.
 *
 * @param params.entityType - The service's slug-history entity type; `undefined`
 *   for services whose entity has no slug-addressed public page.
 * @param params.previous - The entity as it was before the update.
 * @param params.payload - The final update payload.
 * @returns The slug to record, or `null` when the slug does not change.
 */
export function resolveRetiredSlug({
    entityType,
    previous,
    payload
}: {
    readonly entityType: SlugRedirectEntityTypeEnum | undefined;
    readonly previous: { readonly id: string };
    readonly payload: Readonly<Record<string, unknown>>;
}): RetiredSlug | null {
    if (entityType === undefined) return null;

    const oldSlug = (previous as { readonly slug?: unknown }).slug;
    const newSlug = payload.slug;
    if (typeof oldSlug !== 'string' || oldSlug.length === 0) return null;
    if (typeof newSlug !== 'string' || newSlug.length === 0) return null;
    if (newSlug === oldSlug) return null;

    return { entityType, entityId: previous.id, oldSlug };
}
