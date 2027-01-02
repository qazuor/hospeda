/**
 * Publishes an example listing with its units (HOS-55). The rules are the ones of the API:
 * `applyUnitVisibility` publishes and `writeUnitVisibility` stores, over the same ports.
 *
 * What differs from `apps/api/src/utils/listing-publication/unit-ports.ts`, which the seed cannot
 * import: the test users have no plan, so there is no cap to read, and nothing locks, because the
 * seed is the only writer of a listing it is still building.
 *
 * @module test-users/unitListings.publication
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMediaModel,
    accommodationUnitGroupModel,
    accommodationUnitModel,
    type DrizzleClient,
    listingPublicationModel,
    withTransaction
} from '@repo/db';
import { PublicationStatusEnum, UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { recomputeUnitDerivedFields, resolveUnitGroupMissing } from '@repo/service-core';
import type { PublicationTransaction } from '../../../verticals/src/publication/publication-types.js';
import {
    applyUnitVisibility,
    writeUnitVisibility
} from '../../../verticals/src/publication/unit-publication.js';
import type { UnitPublicationTransaction } from '../../../verticals/src/publication/unit-publication-types.js';

const vertical = VerticalEnum.ACCOMMODATION;

/** The reads and writes of units over one transaction. */
function buildSeedUnitPorts(tx: DrizzleClient): UnitPublicationTransaction {
    return {
        async lockUnits({ listingId }) {
            const groups = await accommodationUnitGroupModel.findByAccommodation({
                accommodationId: listingId,
                tx
            });
            const units = await accommodationUnitModel.findByAccommodation({
                accommodationId: listingId,
                tx
            });
            const photos = await accommodationMediaModel.findByAccommodations({
                accommodationIds: [listingId],
                owner: 'all',
                state: 'visible',
                tx
            });
            // TYPE-WORKAROUND: the row carries `unitGroupId`, absent from the entity schema.
            const rows = (photos.get(listingId) ?? []) as unknown as readonly {
                readonly unitGroupId: string | null;
            }[];
            const withPhoto = new Set(rows.map(({ unitGroupId }) => unitGroupId));
            const missing = new Map(
                groups.map((group) => [
                    group.id,
                    resolveUnitGroupMissing({ group, hasVisiblePhoto: withPhoto.has(group.id) })
                ])
            );
            return units.map((unit) => ({
                ...unit,
                missing: missing.get(unit.unitGroupId) ?? []
            }));
        },
        countPublishedUnits: async () => 0,
        readUnitLimit: async () => UNLIMITED_LIMIT_VALUE,
        writeUnitStatuses: (input) => accommodationUnitModel.setStatuses({ ...input, tx }),
        async recomputeDerivedFields({ listingId }) {
            await recomputeUnitDerivedFields({
                accommodationId: listingId,
                cause: 'COMPOSITION',
                tx
            });
        }
    };
}

/**
 * Takes a draft complex or hotel to `PUBLISHED` in one transaction: status, units, what the
 * listing shows from them and the event, so a cut run leaves it in draft and complete to retry.
 *
 * Every unit whose group is complete goes out, except the stored ones, which are stored.
 *
 * The listing clock (`inactive_since`) is left as the birth stamped it a moment before: its
 * writers are a closed list (GUARD:G-R6-B).
 *
 * @param input.listingId - The draft listing
 * @param input.ownerId - Its owner, who publishes it
 * @param input.storedUnitIds - The units that wait for room in the plan
 * @throws {Error} When the publication is refused. Nothing was written
 */
export async function publishSeedListing({
    listingId,
    ownerId,
    storedUnitIds
}: {
    readonly listingId: string;
    readonly ownerId: string;
    readonly storedUnitIds: ReadonlySet<string>;
}): Promise<void> {
    await withTransaction(async (tx) => {
        const now = new Date();
        const moved = await listingPublicationModel.setPublicationStatus({
            tx,
            vertical,
            listingId,
            from: PublicationStatusEnum.DRAFT,
            to: PublicationStatusEnum.PUBLISHED,
            actorId: ownerId
        });
        const listing = await listingPublicationModel.readListing({ tx, vertical, listingId });
        if (!moved || !listing) {
            throw new Error(`The example listing ${listingId} could not be published`);
        }
        const ports = buildSeedUnitPorts(tx);
        // TYPE-WORKAROUND: the unit rules only call the unit half of the publication port.
        const publication = ports as unknown as PublicationTransaction;
        const clock = { now: () => now };
        const units = await ports.lockUnits({ listingId });
        const result = await applyUnitVisibility({
            tx: publication,
            clock,
            listing,
            publish: units
                .filter(({ id, missing }) => missing.length === 0 && !storedUnitIds.has(id))
                .map(({ id }) => id),
            hide: []
        });
        if (!result.applied) {
            throw new Error(
                `The units of the example listing ${listingId} were refused: ${result.reason}`
            );
        }
        const store = units.filter(({ id }) => storedUnitIds.has(id));
        if (store.length > 0) {
            await writeUnitVisibility({
                tx: publication,
                clock,
                listingId,
                publish: [],
                hide: [],
                store
            });
        }
        await listingPublicationModel.insertStatusChangedEvent({
            tx,
            vertical,
            listingId,
            from: PublicationStatusEnum.DRAFT,
            to: PublicationStatusEnum.PUBLISHED,
            actorType: 'owner',
            actorId: ownerId,
            correlationId: randomUUID()
        });
    });
}
