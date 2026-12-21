/**
 * @file experience-initial-values.ts
 * Maps the experience read response onto the shape the edit form fields expect (HOS-2640).
 */

/** Shape of one additional destination in the admin read response. */
type AdditionalDestinationSummary = { readonly id: string };

/**
 * Seeds the `additionalDestinationIds` form field from the read API's
 * `additionalDestinations: {id, name, slug}[]` relation array.
 *
 * The read response never carries the write-path key, so the form would open
 * empty (and a save would then clear the relation). A value already present on
 * the entity (e.g. after a failed save retry) is kept untouched.
 *
 * @param params - Object with the raw `entity` from the detail query
 * @returns The entity with `additionalDestinationIds` populated, or `undefined` when no entity
 */
export const withAdditionalDestinationIds = <T extends object>({
    entity
}: {
    readonly entity: T | undefined;
}): (T & { additionalDestinationIds: string[] }) | undefined => {
    if (!entity) return undefined;
    const raw = entity as T & {
        additionalDestinations?: readonly AdditionalDestinationSummary[];
        additionalDestinationIds?: string[];
    };
    const additionalDestinationIds =
        raw.additionalDestinationIds ??
        (Array.isArray(raw.additionalDestinations)
            ? raw.additionalDestinations.map((d) => d.id)
            : []);
    return { ...entity, additionalDestinationIds };
};
