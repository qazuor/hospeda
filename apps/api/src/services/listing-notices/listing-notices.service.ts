/**
 * Composition reads and the row-30 write of Mi Cuenta (HOS-1492, V8a.1b):
 *
 * - `listListingNotices` (H2): the notices of every listing of the owner in a
 *   vertical, and whether the owner's trial there is running (row 2).
 * - `readTrialSummary` (H3, row 4): the accumulated trial days and their origin.
 * - `reportFixed` (H4, row 30): the owner says they fixed what a fix request
 *   asked, under the owner's publication lock, and queues a staff notice.
 *
 * The reads decide nothing (AC:V8a:1). A failing read throws: the web shows the
 * card without a notice, never an invented one.
 *
 * @module services/listing-notices/listing-notices.service
 */

import type { DrizzleClient } from '@repo/db';
import {
    accommodationUnitModel,
    domainEvent,
    getDb,
    listingModerationModel,
    listingNoticesModel,
    listingPublicationModel,
    plans,
    trialRedemptions,
    trials
} from '@repo/db';
import {
    type ListingNoticesResponse,
    PublicationStatusEnum,
    type ReportFixedResponse,
    ServiceErrorCode,
    type TrialSummaryResponse,
    type VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import {
    type ListingVertical,
    PUBLICATION_LIMIT_KEYS,
    reopenGapsFromEvents,
    trialMachineLockKey
} from '@repo/verticals';
import { and, eq, inArray } from 'drizzle-orm';
import { getClock } from '../../utils/clock';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { apiLogger } from '../../utils/logger';
import { enqueueFixReportedNotice } from './fix-reported-notice';
import {
    buildListingNoticeItems,
    buildTrialSummary,
    computeUncoveredDays,
    hasCountableUnits,
    isTrialRunning,
    LIFT_NOTICE_WINDOW_DAYS,
    type TrialRowFacts
} from './listing-notices.builder';
import { readRecurringListingAddonNames } from './recurring-listing-addons';

/** Reads the person's trial row in a vertical, if any. */
async function readTrialRow(input: {
    readonly userId: string;
    readonly vertical: ListingVertical | VerticalEnum;
}): Promise<(TrialRowFacts & { readonly id: string }) | null> {
    const [row] = await getDb()
        .select({
            id: trials.id,
            status: trials.status,
            startedAt: trials.startedAt,
            endsAt: trials.endsAt
        })
        .from(trials)
        .where(and(eq(trials.userId, input.userId), eq(trials.vertical, input.vertical)))
        .limit(1);
    return row ?? null;
}

/**
 * The owner's declared publication quota in the vertical (`null` = none).
 * Best effort: the quota only refines the text of a lift notice, so a failing
 * read is logged and answered `undefined` (the notice keeps its generic text)
 * instead of taking every notice of the owner down with it.
 */
async function readPublishLimit(input: {
    readonly userId: string;
    readonly vertical: ListingVertical;
}): Promise<number | null | undefined> {
    try {
        const effective = await getListingAccessPorts().effectiveSet({
            userId: input.userId,
            vertical: input.vertical
        });
        return (
            effective.limits.get({
                key: PUBLICATION_LIMIT_KEYS[input.vertical],
                userId: input.userId,
                vertical: input.vertical
            }) ?? null
        );
    } catch (error) {
        apiLogger.warn(
            { error, userId: input.userId, vertical: input.vertical },
            'Publish quota read failed; lift notices keep their generic text'
        );
        return undefined;
    }
}

/**
 * H2: the notices of every listing of the actor in the vertical.
 *
 * @param input.userId - The authenticated owner.
 * @param input.vertical - The listing vertical.
 * @returns `{ trialRunning, items }`.
 * @throws When any read fails, coverage included (never an invented `covered`).
 */
export async function listListingNotices(input: {
    readonly userId: string;
    readonly vertical: ListingVertical;
}): Promise<ListingNoticesResponse> {
    const now = getClock().clock.now();
    const [rows, coverage, trial] = await Promise.all([
        listingNoticesModel.readOwnerListingNotices({
            vertical: input.vertical,
            ownerId: input.userId
        }),
        getListingAccessPorts().billing.coverage({
            userId: input.userId,
            vertical: input.vertical
        }),
        readTrialRow(input)
    ]);
    // The quota is only needed to say WHY a lifted listing is still unpublished,
    // and only for a lift still inside the display window.
    const windowStart = now.getTime() - LIFT_NOTICE_WINDOW_DAYS * 86_400_000;
    const needsLimit =
        coverage.covered &&
        rows.some(
            (row) =>
                row.publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING &&
                row.lastLift?.returnedTo === PublicationStatusEnum.UNPUBLISHED_BY_BILLING &&
                row.lastLift.at.getTime() >= windowStart
        );
    const publishLimit = needsLimit ? await readPublishLimit(input) : undefined;
    const addonNames = await readRecurringListingAddonNames({
        coverage,
        listingIds: rows.map((row) => row.id)
    });
    // One more query, and only for an owner with a complex or hotel (HOS-55).
    const multiIds = rows.filter((row) => hasCountableUnits({ row })).map((row) => row.id);
    const units =
        multiIds.length > 0
            ? await accommodationUnitModel.findByAccommodationIds({ accommodationIds: multiIds })
            : [];
    return {
        trialRunning: isTrialRunning({ trial, now }).running,
        items: [
            ...buildListingNoticeItems({
                rows,
                coverage,
                addonNames,
                now,
                vertical: input.vertical,
                units,
                ...(publishLimit === undefined ? {} : { publishLimit })
            })
        ]
    };
}

/**
 * H3 (row 4): the trial with its total days and their origin — promo days are
 * the `canje_de_trial` redemptions, support days the `trial.extended` events of
 * that trial (action 11), and reopen days its `trial.reopened` events (T9,
 * HOS-2966), which are never counted as support.
 *
 * @param input.userId - The authenticated person.
 * @param input.vertical - The vertical. Any vertical with a trial (the tourist
 *   one included, HOS-2328); the publish route passes listing verticals only.
 * @returns The summary, or `{ status: 'NONE' }` without a trial row.
 */
export async function readTrialSummary(input: {
    readonly userId: string;
    readonly vertical: ListingVertical | VerticalEnum;
}): Promise<TrialSummaryResponse> {
    const trial = await readTrialRow(input);
    if (!trial) return { status: 'NONE' };
    const [redemptions, events] = await Promise.all([
        getDb()
            .select({ days: trialRedemptions.appliedDays })
            .from(trialRedemptions)
            .where(
                and(
                    eq(trialRedemptions.userId, input.userId),
                    eq(trialRedemptions.vertical, input.vertical)
                )
            ),
        getDb()
            .select({
                eventType: domainEvent.eventType,
                changes: domainEvent.changes,
                occurredAt: domainEvent.occurredAt
            })
            .from(domainEvent)
            .where(
                and(
                    inArray(domainEvent.eventType, ['trial.extended', 'trial.reopened']),
                    eq(domainEvent.entityType, 'trial'),
                    eq(domainEvent.entityId, trial.id)
                )
            )
    ]);
    const promoDays = redemptions.reduce((total, row) => total + row.days, 0);
    const daysOf = (eventType: 'trial.extended' | 'trial.reopened') =>
        events
            .filter((event) => event.eventType === eventType)
            .reduce((total, event) => {
                const days = event.changes.find((change) => change.field === 'days')?.new;
                return total + (typeof days === 'number' ? days : 0);
            }, 0);
    const reopens = reopenGapsFromEvents({ events });
    return buildTrialSummary({
        trial,
        promoDays,
        supportDays: daysOf('trial.extended'),
        reopenDays: daysOf('trial.reopened'),
        ...computeUncoveredDays({ reopens })
    });
}

/** The catalog plan a person's trial runs on, and the version in force when it started. */
export interface OwnTrialPlan {
    /** Stable plan slug; resolves the localized name (`billing.plan.<slug>.name`). */
    readonly slug: string;
    /** Stored catalog name, used only when the slug has no label. */
    readonly name: string;
    /** The trial plan version in force at start (`floor_trial_plan_version_id`); `null` on a row born consumed. */
    readonly planVersionId: string | null;
}

/**
 * The trial plan of the person's trial in a vertical (HOS-2328, `get_my_plan`):
 * the plan the `trial` row points at, read from the catalog row, never from a
 * code map (HOS-1967).
 *
 * @param input.userId - The person.
 * @param input.vertical - The vertical.
 * @returns The plan, or `null` without a trial row or without a trial plan.
 */
export async function readOwnTrialPlan(input: {
    readonly userId: string;
    readonly vertical: VerticalEnum;
}): Promise<OwnTrialPlan | null> {
    const [row] = await getDb()
        .select({
            slug: plans.slug,
            name: plans.name,
            planVersionId: trials.floorTrialPlanVersionId
        })
        .from(trials)
        .innerJoin(plans, eq(plans.id, trials.trialPlanId))
        .where(and(eq(trials.userId, input.userId), eq(trials.vertical, input.vertical)))
        .limit(1);
    return row ?? null;
}

/**
 * H4 (row 30): the owner reports the open fix request as fixed. Runs under the
 * owner's publication lock (the `trial-start:` key every PB transition takes),
 * re-reads the listing locked, and writes `owner_reported_fixed_at` once. No
 * event, no close, no `inactive_since`. A successful report queues a staff
 * notice in a savepoint; notice failure does not roll back the report.
 *
 * @param input.vertical - The listing vertical.
 * @param input.listingId - The listing the route already authorized.
 * @returns The reported instant (the first one on a repeat).
 * @throws ServiceError 404 when the listing is gone, 409 `NO_OPEN_FIX_REQUEST`
 * without an open request.
 */
export async function reportFixed(input: {
    readonly vertical: ListingVertical;
    readonly listingId: string;
}): Promise<ReportFixedResponse> {
    const db = getDb();
    const owner = await listingPublicationModel.readListing({
        tx: db,
        vertical: input.vertical,
        listingId: input.listingId
    });
    if (!owner) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
    const at = getClock().clock.now();
    const result = await db.transaction(async (rawTx) => {
        const tx = rawTx as DrizzleClient;
        await listingPublicationModel.lock({
            tx,
            key: trialMachineLockKey({ userId: owner.ownerId, vertical: input.vertical }).key
        });
        const listing = await listingPublicationModel.readListing({
            tx,
            vertical: input.vertical,
            listingId: input.listingId
        });
        if (!listing || listing.ownerId !== owner.ownerId)
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
        const result = await listingModerationModel.reportFixed({
            tx,
            vertical: input.vertical,
            listingId: input.listingId,
            at
        });
        if (result.status === 'REPORTED') {
            const fixRequest = await listingModerationModel.readOpenFixRequest({
                tx,
                vertical: input.vertical,
                listingId: input.listingId
            });
            if (!fixRequest) throw new Error('Reported listing fix request could not be re-read');
            await enqueueFixReportedNotice({
                tx,
                vertical: input.vertical,
                listingId: input.listingId,
                ownerId: owner.ownerId,
                fixRequest: {
                    id: fixRequest.id,
                    reason: fixRequest.reason,
                    suggestedDate: fixRequest.suggestedDate,
                    openedAt: fixRequest.openedAt
                },
                reportedAt: result.at
            });
        }
        return result;
    });
    switch (result.status) {
        case 'NO_OPEN':
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'The listing has no open fix request',
                undefined,
                'NO_OPEN_FIX_REQUEST'
            );
        case 'ALREADY':
        case 'REPORTED':
            return { ownerReportedFixedAt: result.at.toISOString() };
        default: {
            const exhaustive: never = result;
            throw new Error(`Unhandled report result ${String(exhaustive)}`);
        }
    }
}
