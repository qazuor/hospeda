/**
 * Pure assembly of the owner's listing notices and of the trial summary
 * (HOS-1492, V8a.1b; `V/19` §4 rows 2, 4, 8/9, 18, 20, 24, 30 and 31). The
 * surface reads what the core resolved and decides nothing (AC:V8a:1): every
 * notice here is a fact of the listing, its recorded transitions, its open fix
 * request and the owner's coverage, never a rule of its own.
 *
 * @module services/listing-notices/listing-notices.builder
 */

import type { CoverageResponse } from '@repo/billing-verticals-contract';
import type { ListingNoticeRow } from '@repo/db';
import {
    type ListingNotice,
    type ListingNoticesItem,
    type ListingUnpublishedBecause,
    PublicationStatusEnum,
    TrialStatusEnum,
    type TrialSummaryResponse
} from '@repo/schemas';
import { resolveBusinessLinesChange } from '@repo/verticals';
import { listRecurringListingAddons } from './recurring-listing-addons';

const DAY_MS = 86_400_000;

/** How long the «moderation lifted» notice stays visible (H13). */
export const LIFT_NOTICE_WINDOW_DAYS = 30;

/** The archive origins `PB7` brings back on its own: only an archive by `PB4` (row 18). */
const RETURNING_ARCHIVE_ORIGINS: ReadonlySet<PublicationStatusEnum> = new Set([
    PublicationStatusEnum.PUBLISHED,
    PublicationStatusEnum.UNPUBLISHED_BY_BILLING
]);

/** The statuses under which a past lift no longer describes the listing. */
const LIFT_HIDDEN_STATUSES: ReadonlySet<PublicationStatusEnum> = new Set([
    PublicationStatusEnum.MODERATED,
    PublicationStatusEnum.PURGED
]);

/**
 * Why a lifted listing is still unpublished (HOS-1997). Only meaningful while
 * the listing is `UNPUBLISHED_BY_BILLING`; `null` when the quota limit was not read.
 */
export function resolveUnpublishedBecause(input: {
    readonly covered: boolean;
    readonly limit: number | null | undefined;
    readonly published: number;
}): ListingUnpublishedBecause | null {
    if (!input.covered) return 'NOT_COVERED';
    if (input.limit === undefined) return null;
    if (input.limit === null || input.limit <= 0) return 'NO_ROOM';
    return input.published >= input.limit ? 'QUOTA_FULL' : 'FREE_SLOT';
}

/**
 * A lift that left the listing unpublished no longer describes it once the
 * listing is anything else (published again by the owner or the reconciler):
 * its advice («unpublish another one») would be stale (HOS-1997).
 */
function liftOutcomeIsStale(input: {
    readonly returnedTo: PublicationStatusEnum;
    readonly status: PublicationStatusEnum;
}): boolean {
    return (
        input.returnedTo === PublicationStatusEnum.UNPUBLISHED_BY_BILLING &&
        input.status !== PublicationStatusEnum.UNPUBLISHED_BY_BILLING
    );
}

const TRIAL_STATUSES: ReadonlySet<string> = new Set(Object.values(TrialStatusEnum));

/** The trial row as the summary and the running flag read it. */
export interface TrialRowFacts {
    readonly status: string;
    readonly startedAt: Date | null;
    readonly endsAt: Date | null;
}

/**
 * Counts the recurring add-ons on one listing (H7): an `ADDON` source of scope
 * `LISTING` aimed at the listing whose `until` has no known date — it keeps
 * being charged until cancelled. One with a date is not recurring.
 */
export function countRecurringListingAddons(input: {
    readonly coverage: CoverageResponse;
    readonly listingId: string;
}): { readonly count: number } {
    return {
        count: listRecurringListingAddons({
            ...input,
            readAddonNames: ({ addonVersionIds }) => new Map(addonVersionIds.map((id) => [id, id]))
        }).items.length
    };
}

/** The notice of a `PURGED` listing (rows 20 and 31, H2). */
function purgedNotice(row: ListingNoticeRow): ListingNotice {
    const entered = row.enteredCurrentStatus;
    if (entered?.actorType === 'job') return { kind: 'PURGED_BY_INACTIVITY' };
    if (entered?.from === PublicationStatusEnum.MODERATED)
        return { kind: 'PURGED_FROM_MODERATION' };
    return { kind: 'PURGED' };
}

/**
 * The notice the listing's current status carries, if any. Exhaustive over
 * the six states: a seventh breaks the typecheck.
 */
export function buildStatusNotice(input: {
    readonly row: ListingNoticeRow;
    readonly covered: boolean;
}): { readonly notice: ListingNotice | null } {
    const { row } = input;
    const status = row.publicationStatus;
    switch (status) {
        case PublicationStatusEnum.PURGED:
            return { notice: purgedNotice(row) };
        case PublicationStatusEnum.ARCHIVED: {
            const origin = row.enteredCurrentStatus?.from ?? null;
            return {
                notice: {
                    kind: 'ARCHIVED',
                    deletionAnnouncedAt: row.deletionAnnouncedAt?.toISOString() ?? null,
                    returnsOnItsOwn: origin !== null && RETURNING_ARCHIVE_ORIGINS.has(origin)
                }
            };
        }
        case PublicationStatusEnum.MODERATED:
            return {
                notice: {
                    kind: 'MODERATED',
                    reason: row.enteredCurrentStatus?.reason ?? null,
                    since: row.enteredCurrentStatus?.occurredAt.toISOString() ?? null
                }
            };
        case PublicationStatusEnum.UNPUBLISHED_BY_BILLING:
            return { notice: input.covered ? { kind: 'SURPLUS' } : null };
        case PublicationStatusEnum.DRAFT:
        case PublicationStatusEnum.PUBLISHED:
            return { notice: null };
        default: {
            const exhaustive: never = status;
            throw new Error(`Unhandled publication status ${String(exhaustive)}`);
        }
    }
}

/** The listing verticals a business-lines change can belong to. */
type ListingNoticeVertical = 'accommodation' | 'venue' | 'experience';

/** The verticals whose listings carry business lines (the catalog is empty elsewhere). */
const BUSINESS_LINES_CHANGE_VERTICALS: ReadonlySet<string> = new Set(['venue', 'experience']);

/** Narrows the vertical to the ones the business-lines catalog resolves. */
function isBusinessLinesChangeVertical(
    vertical: ListingNoticeVertical | undefined
): vertical is 'venue' | 'experience' {
    return vertical !== undefined && BUSINESS_LINES_CHANGE_VERTICALS.has(vertical);
}

/**
 * The `BUSINESS_LINES_CHANGED` notice of one listing (HOS-1875, DEC-FAC-056).
 * It exists only while the LAST change is a third party's, inside the lift
 * window, on a listing that was not purged, and only when the change actually
 * added or removed a line. Which lines and sections changed is decided by the
 * catalog (`resolveBusinessLinesChange`), never here.
 */
function businessLinesChangeNotice(input: {
    readonly row: ListingNoticeRow;
    readonly vertical: ListingNoticeVertical | undefined;
    readonly windowStart: number;
}): ListingNotice | null {
    const change = input.row.lastBusinessLinesChange;
    if (!change || change.actorType !== 'admin') return null;
    if (change.at.getTime() < input.windowStart) return null;
    if (input.row.publicationStatus === PublicationStatusEnum.PURGED) return null;
    if (!isBusinessLinesChangeVertical(input.vertical)) return null;
    const { addedLines, removedLines, shownSections, hiddenSections } = resolveBusinessLinesChange({
        vertical: input.vertical,
        before: change.before,
        after: change.after
    });
    if (addedLines.length === 0 && removedLines.length === 0) return null;
    return {
        kind: 'BUSINESS_LINES_CHANGED',
        at: change.at.toISOString(),
        addedLines: [...addedLines],
        removedLines: [...removedLines],
        shownSections: [...shownSections],
        hiddenSections: [...hiddenSections]
    };
}

/**
 * Builds the notices of every listing of the owner (H2).
 *
 * @param input.rows - The owner's listings with their facts.
 * @param input.coverage - The owner's coverage in the vertical (one call).
 * @param input.now - The clock's instant.
 * @param input.publishLimit - The owner's publication quota (`null` = none declared);
 *   omit it to leave the «why unpublished» of a lift unresolved.
 * @param input.vertical - The listing vertical; without it (or for a vertical
 *   whose catalog has no business lines) no `BUSINESS_LINES_CHANGED` is built.
 * @returns One item per listing, in the rows' order.
 */
export function buildListingNoticeItems(input: {
    readonly rows: readonly ListingNoticeRow[];
    readonly coverage: CoverageResponse;
    readonly now: Date;
    readonly publishLimit?: number | null;
    readonly addonNames?: ReadonlyMap<string, string>;
    readonly vertical?: ListingNoticeVertical;
}): readonly ListingNoticesItem[] {
    const published = input.rows.filter(
        (row) => row.publicationStatus === PublicationStatusEnum.PUBLISHED
    ).length;
    const windowStart = input.now.getTime() - LIFT_NOTICE_WINDOW_DAYS * DAY_MS;
    return input.rows.map((row) => {
        const notices: ListingNotice[] = [];
        const lift = row.lastLift;
        const liftShown =
            lift !== null &&
            lift.at.getTime() >= windowStart &&
            !LIFT_HIDDEN_STATUSES.has(row.publicationStatus) &&
            !liftOutcomeIsStale({ returnedTo: lift.returnedTo, status: row.publicationStatus });
        const unpublishedBecause =
            liftShown && lift.returnedTo === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
                ? resolveUnpublishedBecause({
                      covered: input.coverage.covered,
                      limit: input.publishLimit,
                      published
                  })
                : null;
        const { notice } = buildStatusNotice({ row, covered: input.coverage.covered });
        // «Lowered by the quota» contradicts the lift's own «there is room in your quota».
        if (notice && !(notice.kind === 'SURPLUS' && unpublishedBecause === 'FREE_SLOT'))
            notices.push(notice);
        const fix = row.openFixRequest;
        if (fix && row.publicationStatus !== PublicationStatusEnum.PURGED) {
            notices.push({
                kind: 'FIX_REQUESTED',
                reason: fix.reason,
                suggestedDate: fix.suggestedDate,
                openedAt: fix.openedAt.toISOString(),
                ownerReportedFixedAt: fix.ownerReportedFixedAt?.toISOString() ?? null
            });
        }
        const businessLines = businessLinesChangeNotice({
            row,
            vertical: input.vertical,
            windowStart
        });
        if (businessLines) notices.push(businessLines);
        if (liftShown && lift) {
            notices.push({
                kind: 'MODERATION_LIFTED',
                returnedTo: lift.returnedTo,
                at: lift.at.toISOString(),
                fixRequestOpen: fix !== null,
                ...(unpublishedBecause ? { unpublishedBecause } : {})
            });
        }
        const recurringListingAddonItems = listRecurringListingAddons({
            coverage: input.coverage,
            listingId: row.id,
            readAddonNames: ({ addonVersionIds }) =>
                input.addonNames ?? new Map(addonVersionIds.map((id) => [id, id]))
        }).items;
        return {
            listingId: row.id,
            name: row.name,
            publicationStatus: row.publicationStatus,
            recurringListingAddons: recurringListingAddonItems.length,
            recurringListingAddonItems: [...recurringListingAddonItems],
            notices
        };
    });
}

/** Row 2: the trial is running when it is `TRIAL_ACTIVE` and its clock has not ended. */
export function isTrialRunning(input: {
    readonly trial: TrialRowFacts | null;
    readonly now: Date;
}): { readonly running: boolean } {
    const trial = input.trial;
    return {
        running:
            trial !== null &&
            trial.status === TrialStatusEnum.TRIAL_ACTIVE &&
            trial.endsAt !== null &&
            trial.endsAt.getTime() > input.now.getTime()
    };
}

/**
 * The days a trial sat expired, summed over its reopens (T9, HOS-2966): each
 * `trial.reopened` event records the `ends_at` it replaced and the instant of
 * the reopen, and the span between them was covered by nothing. Rounded once
 * over the sum so several reopens do not accumulate rounding error.
 */
export function computeUncoveredDays(input: {
    readonly reopens: readonly { readonly previousEndsAt: Date; readonly reopenedAt: Date }[];
}): { readonly uncoveredDays: number } {
    const gapMs = input.reopens.reduce(
        (total, { previousEndsAt, reopenedAt }) =>
            total + Math.max(0, reopenedAt.getTime() - previousEndsAt.getTime()),
        0
    );
    return { uncoveredDays: Math.round(gapMs / DAY_MS) };
}

/**
 * Row 4 (H3): the accumulated trial days and their origin. `base` is what is
 * left of the total once promo, support, reopen and uncovered days are taken out.
 */
export function buildTrialSummary(input: {
    readonly trial: TrialRowFacts | null;
    readonly promoDays: number;
    readonly supportDays: number;
    /** Days granted by `trial.reopened` (T9, HOS-2966); never counted as support. */
    readonly reopenDays: number;
    /** Days the trial sat expired before reopens (`computeUncoveredDays`); not granted days. */
    readonly uncoveredDays: number;
}): TrialSummaryResponse {
    const trial = input.trial;
    if (!trial) return { status: 'NONE' };
    if (!TRIAL_STATUSES.has(trial.status)) throw new Error(`Unknown trial status ${trial.status}`);
    const totalDays =
        trial.startedAt && trial.endsAt
            ? Math.round((trial.endsAt.getTime() - trial.startedAt.getTime()) / DAY_MS)
            : 0;
    return {
        status: trial.status as TrialStatusEnum,
        startedAt: trial.startedAt?.toISOString() ?? null,
        endsAt: trial.endsAt?.toISOString() ?? null,
        totalDays,
        origins: {
            base:
                totalDays -
                input.promoDays -
                input.supportDays -
                input.reopenDays -
                input.uncoveredDays,
            promo: input.promoDays,
            support: input.supportDays,
            reopen: input.reopenDays,
            uncovered: input.uncoveredDays
        }
    };
}
