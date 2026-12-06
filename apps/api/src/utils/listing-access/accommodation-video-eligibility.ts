/**
 * Whether an accommodation may hold an own MP4 (HOS-2033).
 *
 * The right comes from `can_upload_accommodation_video`, granted by the OWNER's plan
 * (Professional, Premium) or by a live LISTING-scoped add-on that targets this exact
 * listing (Basico). Owner-derived, never viewer-derived: the public payload is
 * shared-cached. The free trial does not carry the key. Fails closed.
 *
 * @module utils/listing-access/accommodation-video-eligibility
 */
import { planCatalogModel } from '@repo/db';
import { EntitlementKeyEnum, VerticalEnum } from '@repo/schemas';
import { apiLogger } from '../logger';
import { ownerHasEntitlement } from './owner-has-entitlement';
import { getListingAccessPorts } from './ports';

const KEY = EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO;

/**
 * Tells whether the owner of an accommodation may host an own video on it.
 *
 * @param input.ownerId - Owner of the listing.
 * @param input.accommodationId - The listing.
 * @returns `{ eligible }`; `false` on any lookup failure.
 */
export async function canUploadAccommodationVideo(input: {
    readonly ownerId: string;
    readonly accommodationId: string;
}): Promise<{ readonly eligible: boolean }> {
    const { ownerId, accommodationId } = input;
    const byPlan = await ownerHasEntitlement({
        ownerId,
        vertical: VerticalEnum.ACCOMMODATION,
        key: KEY
    });
    if (byPlan.has) return { eligible: true };
    try {
        const coverage = await getListingAccessPorts().billing.coverage({
            userId: ownerId,
            vertical: VerticalEnum.ACCOMMODATION
        });
        for (const source of coverage.sources) {
            if (
                source.type !== 'ADDON' ||
                source.scope !== 'LISTING' ||
                source.target !== accommodationId ||
                source.reference.kind !== 'ADDON_VERSION'
            ) {
                continue;
            }
            const effects = await planCatalogModel.findAddonVersionEffects({
                id: source.reference.addonVersionId
            });
            if (effects.entitlements.some((entitlement) => entitlement.key === KEY)) {
                return { eligible: true };
            }
        }
    } catch (error) {
        apiLogger.warn(
            { accommodationId, error: error instanceof Error ? error.message : String(error) },
            'accommodation-video-eligibility: add-on lookup failed'
        );
    }
    return { eligible: false };
}
