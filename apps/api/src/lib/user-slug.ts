/**
 * @file user-slug.ts
 * @description Slug of a new account, from its name or its email. Shared by the sign-up hook
 * and by the accounts an operator creates (HOS-354).
 */

/**
 * Builds a unique slug for an account.
 *
 * @param input.name - Display name, when there is one.
 * @param input.email - Email; its local part is the fallback.
 */
export function buildUserSlug(input: {
    readonly name?: string | null;
    readonly email?: string | null;
}): string {
    const baseName = (input.name || input.email?.split('@')[0] || 'user')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return `${baseName}-${crypto.randomUUID().slice(0, 8)}`;
}
