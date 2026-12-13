/**
 * Venue WhatsApp contact: what the public page may publish, and what a signed-in
 * visitor may be told (HOS-2709, superseding HOS-2256 section 7.8).
 *
 * The number lives in `contact_info.whatsapp` (JSONB). Owner decision
 * 2026-11-29: ANY signed-in account may read it, and anonymous visitors never
 * receive it. The `whatsapp_visibility` column survives only for historic
 * compatibility (its removal is a later structural contract); no reader or
 * serializer consults it any more and no write may store `PUBLIC`.
 *
 * - {@link resolveVenuePublicWhatsapp} (pure) decides what the PUBLIC, edge-cached
 *   payload carries: the number-free marker `{ mode: 'LOGGED_IN_ONLY' }` when a
 *   number is configured, nothing otherwise. The number is NEVER emitted.
 * - {@link getVenueWhatsappForViewer} backs the protected endpoint a signed-in
 *   visitor calls. It never answers for an unpublished, deleted or unknown
 *   venue (all NOT_FOUND, indistinguishable).
 * - {@link resolveDefaultWhatsappVisibility} normalizes the legacy column on
 *   write so a `PUBLIC` value can never be stored again.
 *
 * `VenuePublicContactInfoSchema` is untouched by design: it stays an allow-list
 * that never names the number (HOS-1076 / HOS-2042).
 *
 * @module services/venue/venue.whatsapp
 */

import type { VenueModel } from '@repo/db';
import {
    ServiceErrorCode,
    type VenuePublicWhatsapp,
    VenueWhatsappVisibilityEnum
} from '@repo/schemas';
import type { ServiceOutput } from '../../types';
import { buildEntityNotFoundMessage } from '../../utils/not-found';
import {
    readConfiguredWhatsappNumber,
    resolveListingWhatsappForViewer
} from '../listing/listing-whatsapp';

/** Reads a non-empty trimmed WhatsApp number out of a `contact_info` blob, or `null`. */
export function readVenueWhatsappNumber({
    contactInfo
}: {
    readonly contactInfo: unknown;
}): string | null {
    if (contactInfo === null || typeof contactInfo !== 'object') return null;
    const raw = (contactInfo as { whatsapp?: unknown }).whatsapp;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Normalizes the legacy WhatsApp visibility column on a write (HOS-2709).
 *
 * The public option is gone, so the column only ever holds `LOGGED_IN_ONLY`:
 * - a write that requests `PUBLIC` is stored as `LOGGED_IN_ONLY`, never public;
 * - a write that sets a number with no choice requested and nothing stored
 *   defaults to `LOGGED_IN_ONLY`;
 * - a stored legacy `PUBLIC` is rewritten to `LOGGED_IN_ONLY` by any write that
 *   does not request a value;
 * - an explicit `null` and an existing `LOGGED_IN_ONLY` are left alone.
 *
 * Single source for every write path (editor, API, MCP tools).
 *
 * @param params.contactInfo - The `contact_info` of the write, if it carries one.
 * @param params.requested - The visibility the write requests (`undefined` when absent).
 * @param params.stored - The stored visibility; `null` for a create or an undecided row.
 * @returns `{ whatsappVisibility: LOGGED_IN_ONLY }` to merge into the patch, or `{}`.
 */
export function resolveDefaultWhatsappVisibility({
    contactInfo,
    requested,
    stored
}: {
    readonly contactInfo: unknown;
    readonly requested: VenueWhatsappVisibilityEnum | null | undefined;
    readonly stored: VenueWhatsappVisibilityEnum | null | undefined;
}): { readonly whatsappVisibility?: VenueWhatsappVisibilityEnum } {
    const signedInOnly = { whatsappVisibility: VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY };
    if (requested === VenueWhatsappVisibilityEnum.PUBLIC) return signedInOnly;
    if (requested !== undefined) return {};
    if (stored === VenueWhatsappVisibilityEnum.PUBLIC) return signedInOnly;
    if ((stored ?? null) !== null) return {};
    if (readVenueWhatsappNumber({ contactInfo }) === null) return {};
    return signedInOnly;
}

/**
 * Decides the WhatsApp block of the PUBLIC venue payload.
 *
 * Never carries the number, whatever the stored visibility (HOS-2709): the
 * payload is shared-cached with no auth in the key.
 *
 * @param params.contactInfo - The stored `contact_info` blob.
 * @returns `{ mode: 'LOGGED_IN_ONLY' }` when a number is configured, else `undefined` (no button).
 */
export function resolveVenuePublicWhatsapp({
    contactInfo
}: {
    readonly contactInfo: unknown;
}): VenuePublicWhatsapp | undefined {
    return readConfiguredWhatsappNumber({ contactInfo }) === null
        ? undefined
        : { mode: 'LOGGED_IN_ONLY' };
}

/**
 * Returns the number to a SIGNED-IN visitor of a published venue.
 *
 * The caller (the protected route) has already rejected guests with 401. Every
 * other refusal is the same NOT_FOUND, so the answer is no oracle for "this id
 * exists but is a draft".
 *
 * @param model - VenueModel instance.
 * @param params.venueId - The venue id.
 * @returns `{ number }`, with `number: null` when the owner stores no number.
 */
export async function getVenueWhatsappForViewer(
    model: VenueModel,
    { venueId }: { readonly venueId: string }
): Promise<ServiceOutput<{ readonly number: string | null }>> {
    const venue = await model.findOne({ id: venueId });
    const outcome = resolveListingWhatsappForViewer({ listing: venue ?? null });
    if (!outcome.found) {
        return {
            error: {
                code: ServiceErrorCode.NOT_FOUND,
                message: buildEntityNotFoundMessage({ entityName: 'venue' })
            }
        };
    }
    return { data: { number: outcome.number } };
}
