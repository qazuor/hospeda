/**
 * Applies a conversion the owner accepted (HOS-55, U13.8, docs/06 section 8): everything in one
 * transaction, or nothing. No external service is called and no cache is purged in it.
 *
 * Lock order of the whole program: publication of the owner, conversion, calendars of the owner,
 * listings by `id`, and then what hangs from them, groups and units by `id`. Of what hangs, photos,
 * amenities, questions, reviews, their replies and conversations, in that order and by `id`, and
 * the price alerts at the very end. Who writes to a conversation takes it alone, or after its
 * listing.
 *
 * @module services/accommodation-conversion/apply-conversion
 */
import {
    accommodationConversionModel,
    accommodationConversions,
    accommodationFaqs,
    accommodationMedia,
    accommodationReviewReplies,
    accommodationReviews,
    accommodations,
    asc,
    conversations,
    type DrizzleClient,
    eq,
    inArray,
    lockCalendarFeedsOfOwner,
    rAccommodationAmenity,
    type SelectAccommodationConversion
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { recomputeUnitDerivedFields } from '../accommodation-unit/recompute-unit-derived-fields';
import {
    type ApplyConversionContext,
    type ApplyConversionPorts,
    type ApplyConversionStep,
    checkedConversion
} from './apply-conversion-types';
import { assertCanPrepare, conversionNotFound } from './conversion-access';
import { computeConversionPlanHash } from './conversion-fingerprint';
import { assertNoImpediments } from './conversion-impediments';
import { readStoredPlan } from './conversion-planning';
import { buildConversionSnapshot } from './conversion-snapshot';
import { isPublishedByOwner } from './conversion-source-reader';
import { createPlannedUnits, placeTargetData } from './convert-target-listing';
import { publishConvertedUnit } from './publish-converted-unit';
import { findStateProblem } from './source-validation';
import { moveAlerts } from './steps/move-alerts';
import { moveAmenitiesAndFaqs } from './steps/move-amenities-and-faqs';
import { moveCalendars } from './steps/move-calendars';
import { moveConversations } from './steps/move-conversations';
import { moveMedia } from './steps/move-media';
import { moveRelatedRecords } from './steps/move-related-records';
import { moveReviews } from './steps/move-reviews';
import { retireSources } from './steps/retire-sources';
import {
    CONVERSION_TRANSITIONS,
    canApplyConversionTransition,
    conversionTransitionRefusal
} from './transitions';

const refusal = (
    code:
        | ServiceErrorCode.CONVERSION_ALREADY_APPLIED
        | ServiceErrorCode.CONVERSION_PLAN_REQUIRED
        | ServiceErrorCode.CONVERSION_STALE,
    message: string,
    details?: unknown
) => new ServiceError(code, message, details, code);

/** Takes the conversion, or refuses it by its status. */
async function lockConversion(
    tx: DrizzleClient,
    conversionId: string
): Promise<SelectAccommodationConversion> {
    const [conversion] = await tx
        .select()
        .from(accommodationConversions)
        .where(eq(accommodationConversions.id, conversionId))
        .for('update');
    if (!conversion) throw conversionNotFound();
    if (conversion.status === 'APPLIED') {
        throw refusal(
            ServiceErrorCode.CONVERSION_ALREADY_APPLIED,
            'The conversion was already applied'
        );
    }
    if (!canApplyConversionTransition({ action: 'APPLY', status: conversion.status })) {
        throw conversionTransitionRefusal('APPLY', conversion.status);
    }
    return conversion;
}

/**
 * Takes the listings and the rows the plan distributes, so nothing it reads later can change. A new
 * photo, amenity, unit or calendar needs its listing, and so waits; the rows that exist already are
 * edited without it on a common listing, and are taken one by one.
 */
async function lockListings({
    tx,
    conversion
}: Pick<ApplyConversionContext, 'tx' | 'conversion'>): Promise<void> {
    await lockCalendarFeedsOfOwner({ tx, accommodationId: conversion.targetAccommodationId });
    const participants = await accommodationConversionModel.listSources(conversion.id, tx);
    const ids = participants.map(({ accommodationId }) => accommodationId);
    await tx
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(inArray(accommodations.id, ids))
        .orderBy(asc(accommodations.id))
        .for('update');
    await tx
        .select({ id: accommodationMedia.id })
        .from(accommodationMedia)
        .where(inArray(accommodationMedia.accommodationId, ids))
        .orderBy(asc(accommodationMedia.id))
        .for('update');
    await tx
        .select({ id: rAccommodationAmenity.amenityId })
        .from(rAccommodationAmenity)
        .where(inArray(rAccommodationAmenity.accommodationId, ids))
        .orderBy(asc(rAccommodationAmenity.accommodationId), asc(rAccommodationAmenity.amenityId))
        .for('update');
    // Only a merge moves questions, reviews and conversations.
    if (conversion.kind !== 'MERGE') return;
    await tx
        .select({ id: accommodationFaqs.id })
        .from(accommodationFaqs)
        .where(inArray(accommodationFaqs.accommodationId, ids))
        .orderBy(asc(accommodationFaqs.id))
        .for('update');
    const reviews = await tx
        .select({ id: accommodationReviews.id })
        .from(accommodationReviews)
        .where(inArray(accommodationReviews.accommodationId, ids))
        .orderBy(asc(accommodationReviews.id))
        .for('update');
    if (reviews.length > 0) {
        await tx
            .select({ id: accommodationReviewReplies.id })
            .from(accommodationReviewReplies)
            .where(
                inArray(
                    accommodationReviewReplies.reviewId,
                    reviews.map(({ id }) => id)
                )
            )
            .orderBy(asc(accommodationReviewReplies.id))
            .for('update');
    }
    // A message, a link or a notice needs its conversation, and so waits.
    await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(inArray(conversations.accommodationId, ids))
        .orderBy(asc(conversations.id))
        .for('update');
}

/**
 * Reads the listings again, under their locks, and compares them with what the owner accepted.
 *
 * A change since then is `STALE` even when it is an impediment too: what was accepted is no longer
 * what would be applied. A deleted, moderated or archived listing is the exception: it is refused
 * and the acceptance stays, because that may be undone. Once it is, this comparison decides again.
 */
async function check(ctx: ApplyConversionContext): Promise<'FRESH' | 'STALE'> {
    const { conversion, tx } = ctx;
    await lockListings(ctx);
    try {
        const checked = await readStoredPlan({ conversion, tx });
        const isForbiddenState = checked.source.listings.some(
            (listing) => findStateProblem(listing) !== null
        );
        if (!isForbiddenState && computeConversionPlanHash(checked) !== conversion.planHash) {
            return 'STALE';
        }
        assertNoImpediments(checked);
        ctx.checked = checked;
    } catch (error) {
        if (error instanceof ServiceError && error.code === ServiceErrorCode.CONVERSION_STALE) {
            return 'STALE';
        }
        throw error;
    }
    return 'FRESH';
}

/**
 * Refuses a merge until it can be offered: the leaf that does it (U13.12) removes this step. Only a
 * test runs without it.
 */
async function requireSupportedKind({ conversion }: ApplyConversionContext): Promise<void> {
    if (conversion.kind === 'CONVERT') return;
    throw new ServiceError(
        ServiceErrorCode.NOT_IMPLEMENTED,
        'Merging listings cannot be applied yet'
    );
}

/** A listing the owner has published needs a plan with room for units. A trial has it. */
async function requireCap(ctx: ApplyConversionContext): Promise<void> {
    const { source, plan } = checkedConversion(ctx);
    if (!source.listings.some(isPublishedByOwner)) return;
    const { family } = plan;
    const cap = await ctx.publication.readUnitLimit({ userId: ctx.conversion.ownerId, family });
    if (cap >= 1) return;
    throw refusal(
        ServiceErrorCode.CONVERSION_PLAN_REQUIRED,
        'The plan of the owner covers no unit of this category',
        { family }
    );
}

/** Copies what is about to change. */
async function saveSnapshot(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion, counts } = ctx;
    const snapshot = await buildConversionSnapshot({ checked: checkedConversion(ctx), tx });
    for (const { connectionIds, exportIds, occupancyIds } of snapshot.moved.calendars) {
        counts.calendars = (counts.calendars ?? 0) + connectionIds.length;
        counts.calendarExports = (counts.calendarExports ?? 0) + exportIds.length;
        counts.occupiedDays = (counts.occupiedDays ?? 0) + occupancyIds.length;
    }
    await tx
        .update(accommodationConversions)
        .set({ snapshot })
        .where(eq(accommodationConversions.id, conversion.id));
}

/** Marks the conversion as applied and frees its listings. */
async function finish({
    tx,
    conversion,
    actor,
    clock,
    counts
}: ApplyConversionContext): Promise<void> {
    const applied = await accommodationConversionModel.transition(
        {
            id: conversion.id,
            from: conversion.status,
            to: CONVERSION_TRANSITIONS.APPLY.to,
            patch: {
                appliedAt: clock.now(),
                appliedById: actor.id,
                updatedById: actor.id,
                result: counts
            }
        },
        tx
    );
    if (!applied) throw new Error('The conversion changed while its row was locked');
    await accommodationConversionModel.closeSources(conversion.id, tx);
}

/**
 * The steps, in the order of docs/06 section 8. What a merge moves from its origins goes after
 * `target-data`, and does nothing without them; they are deleted before `publish`. The alerts go
 * last: nothing else is locked after them.
 */
export const APPLY_CONVERSION_STEPS: readonly ApplyConversionStep[] = [
    { name: 'check', run: check },
    { name: 'merge-support', run: requireSupportedKind },
    { name: 'cap', run: requireCap },
    { name: 'snapshot', run: saveSnapshot },
    { name: 'units', run: createPlannedUnits },
    { name: 'target-data', run: placeTargetData },
    { name: 'calendars', run: moveCalendars },
    { name: 'media', run: moveMedia },
    { name: 'amenities-and-faqs', run: moveAmenitiesAndFaqs },
    { name: 'reviews', run: moveReviews },
    { name: 'conversations', run: moveConversations },
    { name: 'related-records', run: moveRelatedRecords },
    { name: 'retire-sources', run: retireSources },
    { name: 'publish', run: publishConvertedUnit },
    {
        name: 'recompute',
        run: ({ tx, conversion }) =>
            recomputeUnitDerivedFields({
                accommodationId: conversion.targetAccommodationId,
                cause: 'COMPOSITION',
                tx
            })
    },
    { name: 'alerts', run: moveAlerts },
    { name: 'finish', run: finish }
];

/** Sends a conversion back to be prepared, without the acceptance: the owner has to give it again. */
async function returnToPrepared({ tx, conversion, actor }: ApplyConversionContext): Promise<void> {
    await accommodationConversionModel.transition(
        {
            id: conversion.id,
            from: conversion.status,
            to: CONVERSION_TRANSITIONS.SAVE_PLAN.to,
            patch: { acceptedAt: null, acceptedById: null, updatedById: actor.id }
        },
        tx
    );
}

/**
 * Applies an accepted conversion. A listing becomes a complex or hotel with the same id and the
 * same address.
 *
 * When something the plan uses changed after the owner accepted, the conversion goes back to
 * `PREPARED`, which is stored although this throws. Any other refusal or failure leaves everything
 * as it was.
 *
 * @param input.actor - Must carry `ACCOMMODATION_CONVERT`
 * @param input.conversionId - The conversion
 * @param ports - {@link ApplyConversionPorts}
 * @param steps - The steps; only a test gives others
 * @returns The conversion, applied
 * @throws {ServiceError} `CONVERSION_ALREADY_APPLIED`, `CONVERSION_NOT_ACCEPTED`,
 *   `CONVERSION_STALE`, `CONVERSION_PLAN_REQUIRED`, `CALENDAR_ALREADY_CONNECTED`, the one of the
 *   first impediment, or `NOT_IMPLEMENTED` for a merge
 */
export async function applyConversion(
    { actor, conversionId }: { readonly actor: Actor; readonly conversionId: string },
    { runLocked, readPhotoCaps, clock }: ApplyConversionPorts,
    steps: readonly ApplyConversionStep[] = APPLY_CONVERSION_STEPS
): Promise<SelectAccommodationConversion> {
    // Only to know whose lock to take: its owner never changes, and the rest is read again inside.
    const found = await accommodationConversionModel.findById(conversionId);
    if (!found) throw conversionNotFound();
    assertCanPrepare(actor, found);
    const photoCaps =
        found.kind === 'MERGE'
            ? await readPhotoCaps({ listingId: found.targetAccommodationId })
            : undefined;

    const applied = await runLocked({ ownerId: found.ownerId }, async ({ tx, publication }) => {
        const conversion = await lockConversion(tx, conversionId);
        const ctx: ApplyConversionContext = {
            tx,
            publication,
            actor,
            conversion,
            clock,
            photoCaps,
            counts: {}
        };
        for (const step of steps) {
            if ((await step.run(ctx)) === 'STALE') {
                await returnToPrepared(ctx);
                return null;
            }
        }
        return accommodationConversionModel.findById(conversionId, tx);
    });
    // Outside the transaction: thrown inside, it would also undo the return to `PREPARED`.
    if (!applied) {
        throw refusal(
            ServiceErrorCode.CONVERSION_STALE,
            'The listings changed after the owner accepted: the plan has to be prepared again'
        );
    }
    return applied;
}
