/**
 * @file social-networks-payload.utils.ts
 * @description Save-payload normalisation for the shared `socialNetworks` and
 * `contactInfo` JSONB blocks, used by the admin's generic entity pages.
 */

/** Payload keys holding a contact block whose entries are all nullable. */
const CONTACT_BLOCK_KEYS = ['socialNetworks', 'contactInfo'] as const;

const isBlankText = (value: unknown): boolean => typeof value === 'string' && value.trim() === '';

/** Reads a contact block as an object, or `undefined` when there is none. */
const readBlock = (
    payload: Readonly<Record<string, unknown>>,
    key: string
): Record<string, unknown> | undefined => {
    const block = payload[key];
    return typeof block === 'object' && block !== null && !Array.isArray(block)
        ? (block as Record<string, unknown>)
        : undefined;
};

/**
 * Turns every CLEARED entry of the contact blocks (`socialNetworks` and
 * `contactInfo`) into an explicit `null`. For UPDATES.
 *
 * Both are shallow-MERGED JSONB columns (HOS-1262, HOS-375): a key omitted from
 * the patch is PRESERVED, so an emptied text input must travel as `null` to
 * remove the stored value. `SocialNetworkSchema` and `ContactInfoSchema` accept
 * `null` per key, while `''` fails their URL, email and phone checks, so an
 * empty string can neither clear the value nor pass validation.
 *
 * Only empty or whitespace-only strings inside those two objects are touched.
 * Entries with a value, other payload keys and a missing block are returned as
 * they came in.
 *
 * @param params - `{ payload }`, the nested save payload (RO-RO).
 * @returns A new payload; the input is never mutated.
 */
export function nullifyClearedContactBlocks({
    payload
}: {
    readonly payload: Readonly<Record<string, unknown>>;
}): Record<string, unknown> {
    const result: Record<string, unknown> = { ...payload };
    for (const key of CONTACT_BLOCK_KEYS) {
        const block = readBlock(payload, key);
        if (!block) continue;
        result[key] = Object.fromEntries(
            Object.entries(block).map(([entry, value]) => [
                entry,
                isBlankText(value) ? null : value
            ])
        );
    }
    return result;
}

/**
 * Drops every empty entry of the contact blocks. For CREATES, where there is
 * nothing stored to clear: a field typed and erased equals one never touched. A
 * block left without entries is dropped too.
 *
 * @param params - `{ payload }`, the nested create payload (RO-RO).
 * @returns A new payload; the input is never mutated.
 */
export function omitEmptyContactBlocks({
    payload
}: {
    readonly payload: Readonly<Record<string, unknown>>;
}): Record<string, unknown> {
    const result: Record<string, unknown> = { ...payload };
    for (const key of CONTACT_BLOCK_KEYS) {
        const block = readBlock(payload, key);
        if (!block) continue;
        const filled = Object.entries(block).filter(([, value]) => !isBlankText(value));
        if (filled.length > 0) result[key] = Object.fromEntries(filled);
        else delete result[key];
    }
    return result;
}
