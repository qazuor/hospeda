import { accommodationModel, type DrizzleClient } from '@repo/db';
import { LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import { AccommodationService, type ApplyConversionPorts } from '@repo/service-core';
import { withPublicationLock } from '../../../../../packages/verticals/src/publication/publication-lock';
import type { PublicationTransaction } from '../../../../../packages/verticals/src/publication/publication-types';
import { readListingPhotoCap } from '../listing-access/photo-allowance';
import { getListingPublicationPorts } from './ports';

/**
 * Reads what each listing still needs to be shown, with the transaction of the conversion: outside
 * of it the listing is still the common one it was.
 */
function readIncompleteIn(tx: DrizzleClient): PublicationTransaction['readIncompleteListingIds'] {
    return async ({ listingIds }) => {
        const service = new AccommodationService({});
        const incomplete = new Map<string, readonly string[]>();
        for (const accommodation of await accommodationModel.findByIds([...listingIds], tx)) {
            const { missing } = await service.readPublishCompleteness({
                accommodation,
                ctx: { tx }
            });
            if (missing.length > 0) incomplete.set(accommodation.id, missing);
        }
        return incomplete;
    };
}

/**
 * What `applyConversion` needs of the API (HOS-55): one transaction with the publication lock of
 * the owner, the same one that publishes, hides and reconciles its listings.
 *
 * @returns The ports of the application of a conversion
 */
export function getConversionPorts(): ApplyConversionPorts {
    return {
        clock: getListingPublicationPorts().clock,
        async readPhotoCaps({ listingId }) {
            const capOf = (key: LimitKeyEnum) =>
                readListingPhotoCap({ vertical: VerticalEnum.ACCOMMODATION, listingId, key });
            return {
                gallery: await capOf(LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION),
                unitGroup: await capOf(LimitKeyEnum.MAX_PHOTOS_PER_UNIT)
            };
        },
        runLocked({ ownerId }, work) {
            let tx: DrizzleClient | undefined;
            const { unitOfWork } = getListingPublicationPorts({
                onTransaction: (locked) => {
                    tx = locked;
                }
            });
            return withPublicationLock({
                unitOfWork,
                userId: ownerId,
                vertical: VerticalEnum.ACCOMMODATION,
                work: (publication) => {
                    if (!tx) throw new Error('The publication lock gave no transaction');
                    return work({
                        tx,
                        publication: {
                            ...publication,
                            readIncompleteListingIds: readIncompleteIn(tx)
                        }
                    });
                }
            });
        }
    };
}
