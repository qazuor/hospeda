/** Converts an Argentina wall-clock input to ISO with the explicit Argentina offset. */
export function banExpiry({ value }: { readonly value: string }): string | undefined {
    if (!value) return undefined;
    return `${value}${value.length === 16 ? ':00' : ''}-03:00`;
}

/** Reads the effective ban from the user detail, excluding expired bans. */
export function isUserBanned({ entity }: { readonly entity: Record<string, unknown> }): boolean {
    if (entity.banned !== true) return false;
    const expiry = entity.banExpires;
    if (expiry == null) return true;
    const instant =
        expiry instanceof Date
            ? expiry.getTime()
            : typeof expiry === 'string'
              ? Date.parse(expiry)
              : NaN;
    return instant > Date.now();
}
