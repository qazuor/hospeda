/**
 * Minimal rows of the tables that can belong to a unit, a group or an area (HOS-55).
 */

/** The listing a row belongs to and the user it is attributed to. */
export interface RowOwner {
    readonly accommodationId: string;
    readonly ownerId: string;
}

/** A minimal photo of a listing. */
export function photoValues({ accommodationId }: { readonly accommodationId: string }) {
    return { accommodationId, url: 'https://example.com/hos55.jpg', sortOrder: 0 };
}

/** A minimal manual occupancy of 2027-01-10. */
export function occupancyValues({ accommodationId, ownerId }: RowOwner) {
    return {
        accommodationId,
        createdById: ownerId,
        date: '2027-01-10',
        source: 'MANUAL' as const
    };
}

/** A minimal Airbnb calendar connection. The encrypted columns hold placeholders. */
export function syncValues({ accommodationId, ownerId }: RowOwner) {
    return {
        accommodationId,
        createdById: ownerId,
        provider: 'AIRBNB' as const,
        accessTokenCiphertext: 'opaque',
        accessTokenIv: 'opaque',
        accessTokenAuthTag: 'opaque'
    };
}

/** A minimal calendar export with a unique digest. */
export function exportValues({ accommodationId, ownerId }: RowOwner) {
    return { accommodationId, ownerId, tokenDigest: crypto.randomUUID() };
}
