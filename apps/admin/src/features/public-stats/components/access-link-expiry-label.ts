/** The two plural forms of the expiry option on the access-links screen (HOS-3225). */
export interface ExpiryCopy {
    readonly expiryOption_one: string;
    readonly expiryOption_other: string;
}

/**
 * Picks the singular or plural expiry label for a day count.
 *
 * @param input.copy - The links screen copy
 * @param input.count - Days until the link expires
 * @returns The label with the count filled in
 */
export const expiryLabel = (input: { readonly copy: ExpiryCopy; readonly count: number }): string =>
    (input.count === 1 ? input.copy.expiryOption_one : input.copy.expiryOption_other).replace(
        '{{count}}',
        String(input.count)
    );
