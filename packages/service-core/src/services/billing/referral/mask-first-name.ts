/**
 * @file mask-first-name.ts
 *
 * How a referee is named to anyone but themselves (HOS-3054 spec §7.5): the
 * first given name only. Never the email, never the surname. Shared by the Mi
 * Cuenta referrals list (HOS-3058) and the reward engine (HOS-3060).
 */

/**
 * Reduces a stored first name to the first given name.
 *
 * - Trims, and keeps only the first whitespace-separated word, so a compound
 *   value (`"María José"`, or a full name typed into the first-name field)
 *   never reveals more than one word.
 * - A value that holds an `@` is treated as an email typed into the field and
 *   yields `null`: an email is never shown.
 * - An empty, blank or absent value yields `null`.
 *
 * @param input.firstName - The stored `users.first_name`
 * @returns The `displayName` to show, or `null` when there is nothing safe to show
 */
export function maskFirstName(input: { readonly firstName: string | null | undefined }): {
    readonly displayName: string | null;
} {
    const first = input.firstName?.trim().split(/\s+/u)[0] ?? '';
    if (first.length === 0 || first.includes('@')) {
        return { displayName: null };
    }
    return { displayName: first };
}
