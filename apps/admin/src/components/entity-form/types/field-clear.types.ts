/**
 * What the generic edit form sends for a field the user cleared (HOS-3086).
 *
 * Kept out of `field-config.types.ts`, which is at its size limit;
 * `FieldConfig` includes it.
 */
export type FieldClearBehaviour = {
    /**
     * When a field that had a stored value is cleared, send `null` on save
     * instead of omitting the key. The edit form sends only changed fields and
     * skips an `undefined` one, so without this a cleared nullable reference
     * (an unlinked successor) would silently stay linked.
     *
     * Works for dotted ids too (`profile.website`): the rest of the group that
     * the form shows travels with the `null`. The form also validates the empty
     * value as `null`, so the field must be nullable in the update schema.
     * Entries of `contactInfo` and `socialNetworks` do not need it: they always
     * travel as `null` (`nullifyClearedContactBlocks`).
     */
    readonly sendNullWhenCleared?: boolean;
};
