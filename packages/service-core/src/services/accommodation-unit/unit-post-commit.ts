/**
 * What every change to the units of a listing does besides writing them (HOS-55): the event of the
 * edit, in the same transaction, and the refresh of the cached pages once it is committed.
 *
 * @module services/accommodation-unit/unit-post-commit
 */
import { type DrizzleClient, domainEventModel, withTransaction } from '@repo/db';
import type { Actor } from '../../types';
import { resolveServiceCorrelationId } from '../../utils/correlation';
import {
    type ListingSubEntityField,
    recordListingSubEntityEdit
} from '../listing/listing-owner-act';
import {
    resolveListingDestinationSlug,
    scheduleListingRevalidation,
    standaloneListingRevalidationLogger
} from '../listing/listing-revalidation';
import type { LockedUnitListing } from './unit-listing-lock';

/** What a change edited, for the event and the refresh. */
export interface UnitEdit {
    /** The listing, as it was locked by the transaction of the change. */
    readonly listing: LockedUnitListing;
    /** Who edited, or `null` for a change the platform makes by itself (a job or a listener). */
    readonly actor: Actor | null;
    /** What was edited, by name. One operation leaves one event, whatever it touched. */
    readonly fields: readonly [ListingSubEntityField, ...ListingSubEntityField[]];
    /** `false` when guests cannot see what changed: it leaves the event and refreshes nothing. */
    readonly isPublic?: boolean;
}

/** What the work of {@link runUnitChange} answers. */
export interface UnitChange<T> {
    readonly result: T;
    /** `null` when nothing changed: no event and no refresh. */
    readonly edit: UnitEdit | null;
}

/**
 * Asks for the refresh of the page of a listing and of the lists that show it. It does nothing when
 * guests cannot see the listing, and it never throws: the change is already saved.
 *
 * Call it after the commit. Before it, a reader could cache the old data again.
 *
 * @param input.listing - The listing the transaction locked. No change of its units moves its
 *   publication status, so the one it had is the one it has
 */
export async function scheduleUnitRevalidation({
    listing
}: {
    readonly listing: LockedUnitListing;
}): Promise<void> {
    await scheduleListingRevalidation({
        entityType: 'accommodation',
        entity: listing,
        resolveDestinationSlug: resolveListingDestinationSlug,
        logger: standaloneListingRevalidationLogger
    });
}

/**
 * Runs one change to the units, groups or common areas of a listing in its own transaction.
 *
 * Every write goes through here, and the type makes it say what it edited: the event is written
 * in the transaction, so it is rolled back with it, and the pages are refreshed once, after the
 * commit, when guests can see what changed.
 *
 * @param work - The change. It answers the result and what it edited
 * @returns The result of the work
 */
export async function runUnitChange<T>(
    work: (tx: DrizzleClient) => Promise<UnitChange<T>>
): Promise<T> {
    const { result, edit } = await withTransaction(async (tx) => {
        const change = await work(tx);
        if (change.edit) {
            const { listing, actor, fields } = change.edit;
            if (actor === null) {
                // Nobody's act: the retention clock, which reads the owner's, does not count it.
                await domainEventModel.insert({
                    eventType: 'listing.edited',
                    entityType: 'accommodation',
                    entityId: listing.id,
                    actorType: 'job',
                    correlationId: resolveServiceCorrelationId({}).correlationId,
                    changes: fields.map((field) => ({ field })),
                    tx
                });
            } else {
                await recordListingSubEntityEdit({
                    entityType: 'accommodation',
                    listing,
                    actor,
                    field: fields,
                    ctx: { tx }
                });
            }
        }
        return change;
    });
    if (edit && edit.isPublic !== false) await scheduleUnitRevalidation({ listing: edit.listing });
    return result;
}
