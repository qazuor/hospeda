/**
 * The end of the origins of a merge (HOS-55, U13.11, docs/06 sections 6 and 7): what does not pass
 * is ended, their old addresses lead to the listing that stays, and they are deleted.
 *
 * Their rows were taken `FOR UPDATE` by the first step. Whoever writes to an origin shares its row
 * and looks again whether it is deleted, so it waits and finds that it no longer exists.
 *
 * @module services/accommodation-conversion/steps/retire-sources
 */
import {
    accommodationConversionModel,
    accommodations,
    and,
    asc,
    type DrizzleClient,
    EntitySlugHistoryModel,
    entitySlugHistory,
    eq,
    fixRequests,
    inArray,
    isNotNull,
    isNull,
    listingLocationExceptionModel,
    listingModerationModel,
    listingPreviewLinks,
    locationExceptionRequests,
    ne,
    ownerPromotions
} from '@repo/db';
import { LifecycleStatusEnum, SlugRedirectEntityTypeEnum, VerticalEnum } from '@repo/schemas';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';
import type { ConversionSource } from '../conversion-source-reader';

const vertical = VerticalEnum.ACCOMMODATION;
const { ACCOMMODATION } = SlugRedirectEntityTypeEnum;

/** What ends with the origins, and how each thing was: to bring it back by hand. */
export interface EndedSourceRecords {
    readonly promotions: readonly {
        readonly id: string;
        readonly listingId: string | null;
        readonly lifecycleState: string;
        readonly vipPausedAt: Date | null;
    }[];
    readonly locationExceptions: readonly {
        readonly listingId: string;
        readonly grantedById: string | null;
        readonly grantedAt: Date | null;
        readonly reason: string | null;
        readonly locationKey: string | null;
    }[];
    readonly locationExceptionRequestIds: readonly string[];
    readonly previewLinkIds: readonly string[];
    readonly fixRequestIds: readonly string[];
    /** The addresses that already led to an origin. */
    readonly retiredSlugs: readonly { readonly listingId: string; readonly slug: string }[];
}

const originsOf = ({ targetId, listings }: ConversionSource) =>
    listings.filter(({ id }) => id !== targetId).sort((a, b) => (a.id < b.id ? -1 : 1));

/** The promotions of these listings that are not over. One for all the listings of the owner stays. */
const ofPromotions = (ids: readonly string[]) =>
    and(
        eq(ownerPromotions.entityType, vertical),
        inArray(ownerPromotions.entityId, [...ids]),
        ne(ownerPromotions.lifecycleState, LifecycleStatusEnum.ARCHIVED),
        isNull(ownerPromotions.deletedAt)
    );

const ofPreviewLinks = (ids: readonly string[]) =>
    and(
        eq(listingPreviewLinks.entityType, vertical),
        inArray(listingPreviewLinks.entityId, [...ids]),
        isNull(listingPreviewLinks.revokedAt)
    );

/**
 * Which rows of the origins {@link retireSources} ends. For the copy that is stored before.
 *
 * @param input.tx - The transaction, with the listings locked
 * @param input.source - The listings
 */
export async function readEndedSourceRecords({
    tx,
    source
}: {
    readonly tx: DrizzleClient;
    readonly source: ConversionSource;
}): Promise<EndedSourceRecords> {
    const ids = originsOf(source).map(({ id }) => id);
    const requests = await tx
        .select({ id: locationExceptionRequests.id })
        .from(locationExceptionRequests)
        .where(
            and(
                eq(locationExceptionRequests.entityType, vertical),
                inArray(locationExceptionRequests.entityId, ids),
                eq(locationExceptionRequests.status, 'PENDING')
            )
        )
        .orderBy(asc(locationExceptionRequests.id));
    const links = await tx
        .select({ id: listingPreviewLinks.id })
        .from(listingPreviewLinks)
        .where(ofPreviewLinks(ids))
        .orderBy(asc(listingPreviewLinks.id));
    const fixes = await tx
        .select({ id: fixRequests.id })
        .from(fixRequests)
        .where(
            and(
                eq(fixRequests.entityType, vertical),
                inArray(fixRequests.entityId, ids),
                isNull(fixRequests.closedAt)
            )
        )
        .orderBy(asc(fixRequests.id));
    return {
        promotions: await tx
            .select({
                id: ownerPromotions.id,
                listingId: ownerPromotions.entityId,
                lifecycleState: ownerPromotions.lifecycleState,
                vipPausedAt: ownerPromotions.vipPausedAt
            })
            .from(ownerPromotions)
            .where(ofPromotions(ids))
            .orderBy(asc(ownerPromotions.id)),
        locationExceptions: await tx
            .select({
                listingId: accommodations.id,
                grantedById: accommodations.locationExceptionBy,
                grantedAt: accommodations.locationExceptionAt,
                reason: accommodations.locationExceptionReason,
                locationKey: accommodations.locationExceptionKey
            })
            .from(accommodations)
            .where(
                and(inArray(accommodations.id, ids), isNotNull(accommodations.locationExceptionAt))
            )
            .orderBy(asc(accommodations.id)),
        locationExceptionRequestIds: requests.map(({ id }) => id),
        previewLinkIds: links.map(({ id }) => id),
        fixRequestIds: fixes.map(({ id }) => id),
        retiredSlugs: await tx
            .select({ listingId: entitySlugHistory.entityId, slug: entitySlugHistory.oldSlug })
            .from(entitySlugHistory)
            .where(
                and(
                    eq(entitySlugHistory.entityType, ACCOMMODATION),
                    inArray(entitySlugHistory.entityId, ids)
                )
            )
            .orderBy(asc(entitySlugHistory.oldSlug))
    };
}

/** Closes the address exception of an origin and its request, with their records. */
async function closeLocationException(
    { tx, actor, clock }: ApplyConversionContext,
    listingId: string,
    ended: EndedSourceRecords
): Promise<void> {
    const pending = await listingLocationExceptionModel.findPendingForListing({
        vertical,
        listingId,
        tx
    });
    if (pending) {
        await listingLocationExceptionModel.resolveRequest({
            requestId: pending.id,
            status: 'SUPERSEDED',
            decidedBy: null,
            decisionReason: null,
            at: clock.now(),
            tx
        });
        await listingLocationExceptionModel.insertEvent({
            vertical,
            listingId,
            action: 'SUPERSEDED',
            actorId: actor.id,
            reason: 'NOT_NEEDED',
            locationKey: pending.locationKey,
            requestId: pending.id,
            tx
        });
    }
    // Its columns are emptied when the listing is retired: before that, the address could clash.
    const exception = ended.locationExceptions.find((row) => row.listingId === listingId);
    if (!exception) return;
    await listingLocationExceptionModel.insertEvent({
        vertical,
        listingId,
        action: 'REVOKED',
        actorId: actor.id,
        reason: 'NOT_NEEDED',
        locationKey: exception.locationKey,
        tx
    });
}

/** Closes the open fix request of an origin, with its record. */
async function closeFixRequest(
    { tx, actor, clock, conversion }: ApplyConversionContext,
    listingId: string
): Promise<void> {
    const closed = await listingModerationModel.closeOpenFixRequest({
        tx,
        vertical,
        listingId,
        closedAt: clock.now(),
        closedById: actor.id
    });
    if (!closed) return;
    await listingModerationModel.insertFixRequestEvent({
        tx,
        vertical,
        listingId,
        eventType: 'listing.fix_request_closed',
        fixRequestId: closed.id,
        actorType: 'admin',
        actorId: actor.id,
        reason: 'listing merged into another',
        correlationId: conversion.id,
        occurredAt: clock.now()
    });
}

/**
 * Ends what does not pass to the listing that stays and retires each origin: its address and the
 * ones that led to it lead to that listing in one hop, and the origin is deleted. Its texts, its
 * features and its statistics stay in it.
 *
 * @param ctx - The context of the application
 */
export async function retireSources(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion, actor, clock, counts } = ctx;
    if (conversion.kind !== 'MERGE') return;
    const { source } = checkedConversion(ctx);
    const origins = originsOf(source);
    const ids = origins.map(({ id }) => id);
    const ended = await readEndedSourceRecords({ tx, source });
    const history = new EntitySlugHistoryModel();

    await tx
        .update(ownerPromotions)
        .set({
            lifecycleState: LifecycleStatusEnum.ARCHIVED,
            // So getting the VIP benefit back does not resume it.
            vipPausedAt: null,
            updatedById: actor.id
        })
        .where(ofPromotions(ids));
    await tx.update(listingPreviewLinks).set({ revokedAt: clock.now() }).where(ofPreviewLinks(ids));
    for (const { id } of origins) {
        await closeLocationException(ctx, id, ended);
        await closeFixRequest(ctx, id);
        await history.reassignRetiredSlugs({
            entityType: ACCOMMODATION,
            fromEntityId: id,
            toEntityId: source.targetId,
            tx
        });
        const { slug } = await accommodationConversionModel.retireSource(
            { accommodationId: id, retiredById: actor.id, retiredAt: clock.now() },
            tx
        );
        await history.recordRetiredSlug({
            entityType: ACCOMMODATION,
            entityId: source.targetId,
            oldSlug: slug,
            tx
        });
    }
    counts.retiredListings = origins.length;
    counts.endedPromotions = ended.promotions.length;
    counts.endedLocationExceptions = ended.locationExceptions.length;
    counts.endedLocationExceptionRequests = ended.locationExceptionRequestIds.length;
    counts.revokedPreviewLinks = ended.previewLinkIds.length;
    counts.closedFixRequests = ended.fixRequestIds.length;
}
