import {
    accommodationMediaModel,
    accommodations,
    accommodationUnitGroups,
    accommodationUnitModel,
    accommodationUnits,
    and,
    asc,
    type DrizzleClient,
    eq,
    isNull,
    type SelectAccommodationMedia
} from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { recomputeUnitDerivedFields, resolveUnitGroupMissing } from '@repo/service-core';
import { UNIT_LIMIT_KEY_BY_FAMILY } from '../../../../../packages/verticals/src/publication/publication-types';
import type {
    UnitFamily,
    UnitPublicationTransaction
} from '../../../../../packages/verticals/src/publication/unit-publication-types';
import { readIncompleteListingIds } from '../../services/listing-publication/listing-publish-completeness';
import type { getListingAccessPorts } from '../listing-access/ports';

/** The requirement a listing meets with a unit in service. Units in repair do not lack it here. */
const READY_UNIT_REQUIREMENT = 'readyUnit';

const liveGroupsOf = (listingId: string) =>
    and(
        eq(accommodationUnitGroups.accommodationId, listingId),
        isNull(accommodationUnitGroups.deletedAt)
    );

/** What each live group of a listing lacks to be published. */
async function readGroupsMissing({
    tx,
    listingId
}: {
    readonly tx: DrizzleClient;
    readonly listingId: string;
}) {
    const groups = await tx.select().from(accommodationUnitGroups).where(liveGroupsOf(listingId));
    const photos = await accommodationMediaModel.findByAccommodations({
        accommodationIds: [listingId],
        owner: 'all',
        state: 'visible',
        tx
    });
    // TYPE-WORKAROUND: the row carries `unitGroupId`, which the entity schema does not declare.
    const rows = (photos.get(listingId) ?? []) as unknown as readonly Pick<
        SelectAccommodationMedia,
        'unitGroupId'
    >[];
    const withPhoto = new Set(rows.map(({ unitGroupId }) => unitGroupId));
    return new Map(
        groups.map((group) => [
            group.id,
            resolveUnitGroupMissing({ group, hasVisiblePhoto: withPhoto.has(group.id) })
        ])
    );
}

/**
 * The places of a family the owner's listings hold, counted as the distribution of the cap does
 * (HOS-55): a hidden listing that cannot come back, because it or the group of the unit lacks
 * something, holds none.
 *
 * @param args.tx - The transaction to read the units and groups with
 * @param args.exceptListingId - A listing to leave out, when there is one
 */
export async function countPlacesInUse({
    tx,
    ownerId,
    family,
    exceptListingId
}: {
    readonly tx: DrizzleClient;
    readonly ownerId: string;
    readonly family: UnitFamily;
    readonly exceptListingId?: string;
}): Promise<number> {
    const units = (await accommodationUnitModel.findUsingCap({ ownerId, tx })).filter(
        (unit) => unit.family === family && unit.accommodationId !== exceptListingId
    );
    const isHidden = ({ publicationStatus }: (typeof units)[number]) =>
        publicationStatus !== PublicationStatusEnum.PUBLISHED;
    const hiddenIds = [...new Set(units.filter(isHidden).map((unit) => unit.accommodationId))];
    if (hiddenIds.length === 0) return units.length;

    const incomplete = await readIncompleteListingIds({
        vertical: VerticalEnum.ACCOMMODATION,
        listingIds: hiddenIds
    });
    const missingByGroup = new Map<string, readonly string[]>();
    const lacking = new Set<string>();
    for (const listingId of hiddenIds) {
        if ((incomplete.get(listingId) ?? []).some((one) => one !== READY_UNIT_REQUIREMENT)) {
            lacking.add(listingId);
            continue;
        }
        for (const [groupId, missing] of await readGroupsMissing({ tx, listingId }))
            missingByGroup.set(groupId, missing);
    }
    return units.filter(
        (unit) =>
            !isHidden(unit) ||
            (!lacking.has(unit.accommodationId) &&
                missingByGroup.get(unit.unitGroupId)?.length === 0)
    ).length;
}

/**
 * The units of complexes and hotels for the publication rules (HOS-55). Everything reads and
 * writes with the publication transaction, except the plan, which is read as the listing cap is.
 *
 * @param args.tx - The locked publication transaction
 * @param args.effectiveSet - Reads what the owner's plan grants
 */
export function buildUnitPublicationPorts({
    tx,
    effectiveSet,
    liveUnitLimit
}: {
    readonly tx: DrizzleClient;
    readonly effectiveSet: ReturnType<typeof getListingAccessPorts>['effectiveSet'];
    /** Reads the cap from the plan in force instead of the cached set (the daily reconciler). */
    readonly liveUnitLimit?: (input: {
        readonly userId: string;
        readonly family: UnitFamily;
    }) => Promise<number>;
}): UnitPublicationTransaction {
    return {
        async lockUnits({ listingId }) {
            // Lock order of the whole program: publication, listing, group, units by `id`.
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, listingId))
                .for('update');
            await tx
                .select({ id: accommodationUnitGroups.id })
                .from(accommodationUnitGroups)
                .where(liveGroupsOf(listingId))
                .orderBy(asc(accommodationUnitGroups.id))
                .for('update');
            const units = await tx
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        eq(accommodationUnits.accommodationId, listingId),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.id))
                .for('update');
            const missing = await readGroupsMissing({ tx, listingId });
            return units.map(({ id, status, outOfService, firstPublishedAt, unitGroupId }) => {
                const unitMissing = missing.get(unitGroupId);
                if (!unitMissing) throw new Error(`Unit ${id} is live and its group is not`);
                return { id, status, outOfService, firstPublishedAt, missing: unitMissing };
            });
        },
        countPublishedUnits: (input) => countPlacesInUse({ ...input, tx }),
        async readUnitLimit({ userId, family }) {
            if (liveUnitLimit) return liveUnitLimit({ userId, family });
            const vertical = VerticalEnum.ACCOMMODATION;
            const { limits } = await effectiveSet({ userId, vertical });
            return limits.get({ key: UNIT_LIMIT_KEY_BY_FAMILY[family], userId, vertical }) ?? 0;
        },
        writeUnitStatuses: (input) => accommodationUnitModel.setStatuses({ ...input, tx }),
        recomputeDerivedFields: async ({ listingId }) => {
            await recomputeUnitDerivedFields({
                accommodationId: listingId,
                cause: 'COMPOSITION',
                tx
            });
        }
    };
}
