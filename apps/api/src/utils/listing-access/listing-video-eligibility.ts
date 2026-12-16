/**
 * Whether a listing of any vertical may hold an own MP4 (HOS-2033, HOS-3066).
 *
 * Each vertical has its own catalog key (`can_upload_<vertical>_video`), granted by the
 * OWNER's plan of that vertical (Professional, Premium) or by a live LISTING-scoped add-on
 * that targets this exact listing (Basico). Owner-derived, never viewer-derived: the public
 * payload is shared-cached. The free trial does not carry the key. Fails closed.
 *
 * @module utils/listing-access/listing-video-eligibility
 */
import { planCatalogModel } from '@repo/db';
import { EntitlementKeyEnum, VerticalEnum } from '@repo/schemas';
import { apiLogger } from '../logger';
import { ownerHasEntitlement } from './owner-has-entitlement';
import { getListingAccessPorts } from './ports';

/** The three listing verticals that can host an own MP4. */
export type ListingVideoVertical =
    | VerticalEnum.ACCOMMODATION
    | VerticalEnum.VENUE
    | VerticalEnum.EXPERIENCE;

/** The upload key of each vertical. One key per vertical, never a shared one (HOS-3066). */
export const LISTING_VIDEO_UPLOAD_KEY = {
    [VerticalEnum.ACCOMMODATION]: EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO,
    [VerticalEnum.VENUE]: EntitlementKeyEnum.CAN_UPLOAD_VENUE_VIDEO,
    [VerticalEnum.EXPERIENCE]: EntitlementKeyEnum.CAN_UPLOAD_EXPERIENCE_VIDEO
} as const satisfies Record<ListingVideoVertical, EntitlementKeyEnum>;

/**
 * Tells whether the owner of a listing may host an own video on it.
 *
 * @param input.vertical - The listing's vertical; picks the key and the coverage read.
 * @param input.ownerId - Owner of the listing.
 * @param input.listingId - The listing.
 * @returns `{ eligible }`; `false` on any lookup failure.
 */
export async function canUploadListingVideo(input: {
    readonly vertical: ListingVideoVertical;
    readonly ownerId: string;
    readonly listingId: string;
}): Promise<{ readonly eligible: boolean }> {
    const { vertical, ownerId, listingId } = input;
    const key = LISTING_VIDEO_UPLOAD_KEY[vertical];
    const byPlan = await ownerHasEntitlement({ ownerId, vertical, key });
    if (byPlan.has) return { eligible: true };
    try {
        const coverage = await getListingAccessPorts().billing.coverage({
            userId: ownerId,
            vertical
        });
        for (const source of coverage.sources) {
            if (
                source.type !== 'ADDON' ||
                source.scope !== 'LISTING' ||
                source.target !== listingId ||
                source.reference.kind !== 'ADDON_VERSION'
            ) {
                continue;
            }
            const effects = await planCatalogModel.findAddonVersionEffects({
                id: source.reference.addonVersionId
            });
            if (effects.entitlements.some((entitlement) => entitlement.key === key)) {
                return { eligible: true };
            }
        }
    } catch (error) {
        apiLogger.warn(
            { vertical, listingId, error: error instanceof Error ? error.message : String(error) },
            'listing-video-eligibility: add-on lookup failed'
        );
    }
    return { eligible: false };
}
