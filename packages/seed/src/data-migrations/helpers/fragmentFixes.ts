/**
 * @fileoverview Fragment replacement shared by the text-correction data-migrations
 * (0240 HOS-3151, 0248 HOS-3187).
 *
 * A migration reads a field once, replaces in memory every frozen old fragment the field
 * still contains, and writes it once, only if something changed. Fragments an operator
 * already rewrote are simply not found, so their edit survives.
 */

/** A frozen fragment replacement: the seeded text and its corrected replacement. */
export interface FragmentFix {
    readonly from: string;
    readonly to: string;
}

/**
 * Replaces every old fragment still present in `value`.
 *
 * @param input - The current text and the fragment changes for that field.
 * @returns The patched text and how many fragments were found.
 */
export function applyFragmentFixes({
    value,
    fixes
}: {
    readonly value: string;
    readonly fixes: readonly FragmentFix[];
}): { readonly value: string; readonly applied: number } {
    let next = value;
    let applied = 0;
    for (const { from, to } of fixes) {
        if (!next.includes(from)) continue;
        next = next.split(from).join(to);
        applied += 1;
    }
    return { value: next, applied };
}
