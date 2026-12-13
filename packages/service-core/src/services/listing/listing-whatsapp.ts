/**
 * Shared policy for who may read the WhatsApp number of a public listing
 * (HOS-2709). One rule for accommodations, venues and experiences.
 *
 * Owner decision 2026-11-29: ANY signed-in account, free or VIP, may read the
 * number the owner configured; anonymous visitors never do. There is no plan,
 * role or owner entitlement check. The caller (the protected route) has already
 * rejected guests with 401, so this module only decides publication and number
 * validity.
 *
 * @module services/listing/listing-whatsapp
 */

import { PublicationStatusEnum } from '@repo/schemas';

/** Fewest digits a number may hold to be dialled (mirrors the web `wa.me` builder). */
export const WHATSAPP_MIN_DIGITS = 7;
/** Most digits a number may hold (ITU-T E.164). */
export const WHATSAPP_MAX_DIGITS = 15;

/**
 * Reads a valid, trimmed WhatsApp number out of a `contact_info` blob.
 *
 * Valid means a non-blank string of 7 to 15 digits once separators are removed;
 * anything else cannot become a `wa.me` link and is treated as absent.
 *
 * @param params.contactInfo - The stored `contact_info` blob (any shape).
 * @returns The trimmed number, or `null`.
 */
export function readConfiguredWhatsappNumber({
    contactInfo
}: {
    readonly contactInfo: unknown;
}): string | null {
    if (contactInfo === null || typeof contactInfo !== 'object') return null;
    const raw = (contactInfo as { whatsapp?: unknown }).whatsapp;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    const digits = trimmed.replace(/\D/g, '').length;
    return digits >= WHATSAPP_MIN_DIGITS && digits <= WHATSAPP_MAX_DIGITS ? trimmed : null;
}

/** Outcome of {@link resolveListingWhatsappForViewer}. */
export type ListingWhatsappForViewer =
    | { readonly found: false }
    | { readonly found: true; readonly number: string | null };

/**
 * Decides what a signed-in viewer may be told about a listing's WhatsApp.
 *
 * - Unknown, deleted or unpublished listing: `{ found: false }` (the route
 *   answers the same 404 for all three, so it is no existence oracle).
 * - Published listing: `{ found: true, number }`, `number` being `null` when
 *   the owner configured none (or an unusable one).
 *
 * @param params.listing - The row, or `null` when it does not exist.
 * @returns The viewer-safe outcome.
 */
export function resolveListingWhatsappForViewer({
    listing
}: {
    readonly listing: {
        readonly deletedAt?: Date | string | null;
        readonly publicationStatus?: string | null;
        readonly contactInfo?: unknown;
    } | null;
}): ListingWhatsappForViewer {
    if (
        !listing ||
        listing.deletedAt ||
        listing.publicationStatus !== PublicationStatusEnum.PUBLISHED
    ) {
        return { found: false };
    }
    return {
        found: true,
        number: readConfiguredWhatsappNumber({ contactInfo: listing.contactInfo })
    };
}
