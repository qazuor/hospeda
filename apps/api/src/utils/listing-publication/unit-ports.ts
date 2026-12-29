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
import { VerticalEnum } from '@repo/schemas';
import { recomputeUnitDerivedFields, resolveUnitGroupMissing } from '@repo/service-core';
import { UNIT_LIMIT_KEY_BY_FAMILY } from '../../../../../packages/verticals/src/publication/publication-types';
import type { UnitPublicationTransaction } from '../../../../../packages/verticals/src/publication/unit-publication-types';
import type { getListingAccessPorts } from '../listing-access/ports';

/**
 * The units of complexes and hotels for the publication rules (HOS-55). Everything reads and
 * writes with the publication transaction, except the plan, which is read as the listing cap is.
 *
 * @param args.tx - The locked publication transaction
 * @param args.effectiveSet - Reads what the owner's plan grants
 */
export function buildUnitPublicationPorts({
    tx,
    effectiveSet
}: {
    readonly tx: DrizzleClient;
    readonly effectiveSet: ReturnType<typeof getListingAccessPorts>['effectiveSet'];
}): UnitPublicationTransaction {
    return {
        async lockUnits({ listingId }) {
            // Lock order of the whole program: publication, listing, group, units by `id`.
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, listingId))
                .for('update');
            const groups = await tx
                .select()
                .from(accommodationUnitGroups)
                .where(
                    and(
                        eq(accommodationUnitGroups.accommodationId, listingId),
                        isNull(accommodationUnitGroups.deletedAt)
                    )
                )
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
            const missing = new Map(
                groups.map((group) => [
                    group.id,
                    resolveUnitGroupMissing({ group, hasVisiblePhoto: withPhoto.has(group.id) })
                ])
            );
            return units.map(({ id, status, outOfService, firstPublishedAt, unitGroupId }) => {
                const unitMissing = missing.get(unitGroupId);
                if (!unitMissing) throw new Error(`Unit ${id} is live and its group is not`);
                return { id, status, outOfService, firstPublishedAt, missing: unitMissing };
            });
        },
        countPublishedUnits: ({ ownerId, family, exceptListingId }) =>
            accommodationUnitModel.countUsingCap({
                ownerId,
                family,
                exceptAccommodationId: exceptListingId,
                tx
            }),
        async readUnitLimit({ userId, family }) {
            const vertical = VerticalEnum.ACCOMMODATION;
            const { limits } = await effectiveSet({ userId, vertical });
            return limits.get({ key: UNIT_LIMIT_KEY_BY_FAMILY[family], userId, vertical }) ?? 0;
        },
        writeUnitStatuses: (input) => accommodationUnitModel.setStatuses({ ...input, tx }),
        recomputeDerivedFields: ({ listingId }) =>
            recomputeUnitDerivedFields({ accommodationId: listingId, cause: 'COMPOSITION', tx })
    };
}
