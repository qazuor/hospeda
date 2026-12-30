/**
 * What happens to each new unit of a conversion, and whether its listing ends up shown (HOS-55,
 * U13.12). The preview tells it and the application writes it, so both say the same. Pure.
 *
 * @module services/accommodation-conversion/settle-units
 */
import {
    type ConversionPlan,
    PublicationStatusEnum,
    resolveMissingPublishRequirements,
    UNLIMITED_LIMIT_VALUE,
    type UnitStatus
} from '@repo/schemas';
import { allocateUnitSlots } from '@repo/verticals';
import { isOperativeUnit } from '../accommodation-unit/unit-derived-fields';
import { findIncompletePlanGroups } from './conversion-impediments';
import {
    type ConversionListing,
    type ConversionSource,
    isPublishedByOwner
} from './conversion-source-reader';
import { finalCoverId } from './photo-placement';

/** Input of {@link settleConversionUnits}. */
export interface SettleConversionUnitsInput {
    readonly source: ConversionSource;
    readonly plan: ConversionPlan;
    /** The cap of units of the family in the owner's plan. */
    readonly maxUnits: number;
    /** Units of the owner's other listings of the family that already use it. */
    readonly unitsInUse: number;
}

/** What {@link settleConversionUnits} answers. */
export interface SettledConversionUnits {
    /** The status of a unit of the plan. */
    readonly statusOf: (unitId: string) => UnitStatus;
    /** Ids of the units that are stored, in the order they would come back. */
    readonly storedUnitIds: readonly string[];
    /** Whether guests see the listing at the end. */
    readonly isShown: boolean;
}

/**
 * Whether a listing the system took down can be shown again: what it lacks, or somebody at its
 * address, would keep it hidden whatever the plan covers.
 */
function canComeBack(target: ConversionListing, { source, plan }: SettleConversionUnitsInput) {
    const coverId = finalCoverId({ source, plan });
    const hasMainImage = source.listings.some(({ photos }) =>
        photos.some(({ id, isApproved }) => id === coverId && isApproved)
    );
    const missing = resolveMissingPublishRequirements({
        input: {
            description: source.listings.find(({ id }) => id === plan.texts.description)
                ?.description,
            minNights: target.policies?.minNights ?? undefined,
            hasMainImage,
            family: plan.family,
            hasReadyUnit: true
        }
    });
    return missing.length === 0 && !source.isTargetAddressTaken;
}

/**
 * Decides the status of each new unit. Only the one of a listing the owner has published, with a
 * complete group, is published, and only while it fits: the rest of those are stored, in the order
 * the publication uses. Every other unit is a draft.
 *
 * - A listing the system took down for lack of coverage is not visible today, so its unit competes
 *   as a stored one: however old, it never takes the place of the unit of a visible listing.
 * - The published units a target already has keep their places: the new ones only take free ones.
 * - Nothing is published in a listing its owner has as a draft: the new units stay drafts too.
 * - In a hidden listing that cannot be shown again they are all stored, and use no place.
 *
 * @param input - {@link SettleConversionUnitsInput}
 */
export function settleConversionUnits(input: SettleConversionUnitsInput): SettledConversionUnits {
    const { source, plan, maxUnits, unitsInUse } = input;
    const target = source.listings.find(({ id }) => id === source.targetId);
    if (!target || !isPublishedByOwner(target)) {
        return { statusOf: () => 'DRAFT', storedUnitIds: [], isShown: false };
    }
    const incomplete = findIncompletePlanGroups({ source, plan });
    const candidates = plan.units.flatMap(({ id, groupId, sourceListingId }) => {
        const listing = source.listings.find((candidate) => candidate.id === sourceListingId);
        if (!listing || !isPublishedByOwner(listing) || incomplete.has(groupId)) return [];
        const status =
            listing.publicationStatus === PublicationStatusEnum.PUBLISHED
                ? ('PUBLISHED' as const)
                : ('STORED' as const);
        return [{ id, status, firstPublishedAt: listing.firstPublishedAt }];
    });
    const kept = target.units.filter(({ status }) => status === 'PUBLISHED');
    const free =
        maxUnits === UNLIMITED_LIMIT_VALUE
            ? candidates.length
            : maxUnits - unitsInUse - kept.length;
    const isVisible = target.publicationStatus === PublicationStatusEnum.PUBLISHED;
    const { published, stored } = allocateUnitSlots({
        units: candidates,
        slots: isVisible || canComeBack(target, input) ? free : 0
    });
    const publishedIds = new Set(published.map(({ id }) => id));
    const storedUnitIds = stored.map(({ id }) => id);
    return {
        statusOf: (id) =>
            publishedIds.has(id) ? 'PUBLISHED' : storedUnitIds.includes(id) ? 'STORED' : 'DRAFT',
        storedUnitIds,
        isShown:
            published.length > 0 ||
            (isVisible && kept.some((unit) => isOperativeUnit({ ...unit, deletedAt: null })))
    };
}
