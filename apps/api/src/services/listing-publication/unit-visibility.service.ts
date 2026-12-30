import type { DrizzleClient } from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import {
    type AccommodationUnitReadService,
    type Actor,
    recordListingSubEntityEdit
} from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against (see sectionStates.ts).
import { ServiceError } from '@repo/service-core/types';
import {
    publicationAfterCommit,
    withPublicationLock
} from '../../../../../packages/verticals/src/publication/publication-lock';
import { applyUnitVisibility } from '../../../../../packages/verticals/src/publication/unit-publication';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { apiLogger } from '../../utils/logger';
import { mapUnitPublishDenial } from './listing-publication.service';

/**
 * Publishes some units of a complex or hotel and hides others, as one change (HOS-55): all of it
 * is applied, or none. The rules are the ones of `applyUnitVisibility`, under the publication lock
 * of the owner of the listing, whoever asks.
 *
 * Publishing needs a published listing; hiding does not. The page is refreshed once the change is
 * committed, and only when guests could see it. The change is registered as an edit of the listing,
 * in its same transaction.
 *
 * @param input.unitReadService - Tells whose listing it is, or why the actor may not edit it
 * @param input.publish - Ids to publish
 * @param input.hide - Ids to send back to draft. None may be in `publish`
 * @throws {ServiceError} The refusal, with its public `details`. Nothing was written
 */
export async function changeUnitVisibility({
    actor,
    accommodationId,
    publish,
    hide,
    unitReadService
}: {
    readonly actor: Actor;
    readonly accommodationId: string;
    readonly publish: readonly string[];
    readonly hide: readonly string[];
    readonly unitReadService: Pick<AccommodationUnitReadService, 'readEditable'>;
}): Promise<void> {
    const { data: editable, error } = await unitReadService.readEditable({
        actor,
        accommodationId
    });
    if (error) throw new ServiceError(error.code, error.message, error.details, error.reason);

    const vertical = VerticalEnum.ACCOMMODATION;
    let client: DrizzleClient | undefined;
    const { unitOfWork, clock, afterCommit } = getListingPublicationPorts({
        onTransaction: (locked) => {
            client = locked;
        }
    });
    const isPagePublic = await withPublicationLock({
        unitOfWork,
        userId: editable.ownerId,
        vertical,
        work: async (tx) => {
            const listing = await tx.readListing({ vertical, listingId: accommodationId });
            // It may have been deleted, or have changed hands, before the lock.
            if (!listing || listing.ownerId !== editable.ownerId)
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
            const isPublished = listing.publicationStatus === PublicationStatusEnum.PUBLISHED;
            // Before looking at the ids, so the answer is the same whatever they are.
            if (publish.length > 0 && !isPublished)
                throw new ServiceError(
                    ServiceErrorCode.LISTING_NOT_PUBLISHED,
                    'The units of a listing that is not published cannot be published',
                    { status: listing.publicationStatus },
                    ServiceErrorCode.LISTING_NOT_PUBLISHED
                );
            const result = await applyUnitVisibility({ tx, clock, listing, publish, hide });
            if (!result.applied) throw mapUnitPublishDenial(result);
            if (!result.changed) return false;
            // Without a transaction the event would outlive a rollback.
            if (!client) throw new Error('The publication lock gave no transaction');
            await recordListingSubEntityEdit({
                entityType: vertical,
                listing: editable,
                actor,
                field: 'units',
                ctx: { tx: client }
            });
            return isPublished;
        }
    });
    if (!isPagePublic) return;
    const warnings = await publicationAfterCommit({
        tasks: [
            {
                warning: 'REVALIDATION_FAILED',
                run: () => afterCommit.revalidate({ vertical, listingIds: [accommodationId] })
            }
        ]
    });
    if (warnings.length > 0)
        apiLogger.warn({ accommodationId, warnings }, 'Unit visibility changed with warnings');
}
