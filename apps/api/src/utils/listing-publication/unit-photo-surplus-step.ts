/**
 * Archives the unit group photos an owner's plan no longer has room for, after a coverage notice
 * (HOS-55, AC-16.10).
 *
 * Everything is read now, never from the notice, which may arrive late or twice: the coverage, and
 * the `max_photos_per_unit` of each listing, resolved from the database and not from the cache.
 *
 * @module utils/listing-publication/unit-photo-surplus-step
 */
import { planCatalogModel } from '@repo/db';
import { LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import { archiveUnitPhotoSurplus, type UnitPhotoSurplusResult } from '@repo/service-core';
import {
    type EffectiveSetSnapshot,
    foldListingDelta,
    rehydrateEffectiveSet,
    resolveEffectiveSet
} from '@repo/verticals';
import { createBootstrapCoverageReader } from '../listing-access/bootstrap-coverage-reader';
import { getListingAccessPorts } from '../listing-access/ports';

/**
 * Brings the unit group photos of one owner within their plan. It does nothing without coverage.
 *
 * @param input.userId - The owner the notice is about
 * @returns How many photos were archived
 */
export async function archiveOwnerUnitPhotoSurplus({
    userId
}: {
    readonly userId: string;
}): Promise<UnitPhotoSurplusResult> {
    const access = getListingAccessPorts();
    const vertical = VerticalEnum.ACCOMMODATION;
    const key = LimitKeyEnum.MAX_PHOTOS_PER_UNIT;
    const trials = createBootstrapCoverageReader();
    return archiveUnitPhotoSurplus({
        ownerId: userId,
        // The number an upload is judged with: the plan plus the listing's own add-ons.
        // Asked only for a complex or hotel, so an owner without one reads nothing of the plan.
        readLimit: async ({ accommodationId }) => {
            const { covered } = await access.billing.coverage({ userId, vertical });
            // Without coverage there is no cap to apply: nothing is archived.
            if (!covered) return 0;
            const { limits } = rehydrateEffectiveSet({
                version: 1,
                ...(await resolveEffectiveSet({
                    reader: planCatalogModel,
                    billing: access.billing,
                    trials,
                    userId,
                    vertical
                }))
            } satisfies EffectiveSetSnapshot);
            const limit = foldListingDelta({
                key,
                base: limits.get({ key, userId, vertical }),
                deltas: await access.listingLimitDelta({
                    userId,
                    vertical,
                    listingId: accommodationId,
                    key
                })
            });
            // A plan without the key archives nothing, like a cap of 0.
            return limit ?? 0;
        }
    });
}
