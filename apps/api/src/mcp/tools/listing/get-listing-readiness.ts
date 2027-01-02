/**
 * @file get-listing-readiness.ts
 * @description How complete a listing is, as `get_listing` reports it (HOS-2912,
 * HOS-2922 §6.5): the photos, the calendar of an accommodation, and the publish
 * readiness the panel shows.
 *
 * - **Same meter as the panel.** `publishReadiness` is
 *   `evaluateListingPublishCompleteness`, the function the publication service
 *   and the panel use, so the assistant can never say "complete" about a listing
 *   the panel calls incomplete.
 * - **Photos are what a visitor sees.** The count comes from the row's composed
 *   `media`, which holds only approved, visible photos: one waiting for
 *   moderation is not counted.
 * - **A failed read never fails `get_listing`.** The block that could not be
 *   read is `null`, and the cause is logged.
 *
 * The caller has already passed the get-own gate: nothing here is reached for a
 * foreign or missing id.
 */

import { accommodationOccupancyModel } from '@repo/db';
import type { PortalSectionId } from '@repo/portal-routes';
import { type Accommodation, type Experience, type Venue, VerticalEnum } from '@repo/schemas';
import { evaluateListingPublishCompleteness } from '../../../services/listing-publication/listing-publish-completeness';
import { getClock } from '../../../utils/clock';
import { apiLogger } from '../../../utils/logger';
import type { OwnListingRow } from './get-listing';
import type { UnitsReadiness } from './get-listing-units';
import { firstMissingSection } from './listing-refusal-actions';

/** The photos of a listing, as a visitor sees them. */
export interface ListingPhotosSummary {
    /** Approved, visible photos, the main one included. */
    readonly count: number;
    /** Whether there is a main photo; a listing cannot be published without one. */
    readonly hasMain: boolean;
}

/** One requirement a listing still lacks to be published. */
export interface MissingPublishItem {
    /** The requirement, as the publication gate names it (`mainImage`, `media.featuredImage`, ...). */
    readonly item: string;
    /** The editor section where it is completed; `null` when none owns it. */
    readonly section: PortalSectionId | null;
}

/** Whether the listing meets the publish requirements, and what it lacks. */
export interface PublishReadinessSummary {
    /** `true` when nothing is missing. */
    readonly complete: boolean;
    /** What is missing, in the gate's order. Empty when complete. */
    readonly missing: readonly MissingPublishItem[];
    /**
     * Complexes and hotels only: how many unit groups and units are not ready. What
     * each group lacks is in its `missing`. `null` when it could not be read.
     */
    readonly units?: UnitsReadiness | null;
}

/** Fields `get_listing` adds about completeness. */
export interface ListingReadiness {
    /** The photos. */
    readonly photos: ListingPhotosSummary;
    /**
     * Accommodations only. The calendar stores days that are BLOCKED or
     * OCCUPIED (by the owner or synced from another calendar), not availability,
     * and it is not a publish requirement. `true` when at least one such day is
     * today or later; `false` when there is none (past days do not count).
     * `null` when it could not be read.
     */
    readonly calendar?: { readonly hasFutureBlockedOrOccupiedDays: boolean } | null;
    /** Same measure as the panel. `null` when it could not be read. */
    readonly publishReadiness: PublishReadinessSummary | null;
}

/** Logs a block that could not be read. Never throws. */
function logReadFailure({ block, error }: { readonly block: string; readonly error: unknown }) {
    try {
        apiLogger.warn(
            { block, error: error instanceof Error ? error.message : String(error) },
            'get_listing could not read a completeness block; it is left null'
        );
    } catch {
        // A logging failure must not change the tool result.
    }
}

/** The photos of an owned row, from its composed media. */
function summarizePhotos({ row }: { readonly row: OwnListingRow }): ListingPhotosSummary {
    const featured = row.media?.featuredImage;
    const gallery = row.media?.gallery ?? [];
    const hasMain = Boolean(featured?.url);
    return { count: (hasMain ? 1 : 0) + gallery.length, hasMain };
}

/** The publish completeness of an owned row, with the section of each gap. */
async function readPublishReadiness({
    row,
    vertical,
    units
}: {
    readonly row: OwnListingRow;
    readonly vertical: VerticalEnum.ACCOMMODATION | VerticalEnum.VENUE | VerticalEnum.EXPERIENCE;
    readonly units: UnitsReadiness | null | undefined;
}): Promise<PublishReadinessSummary> {
    const media = row.media ?? {};
    const result =
        vertical === VerticalEnum.ACCOMMODATION
            ? await evaluateListingPublishCompleteness({
                  vertical,
                  listing: row as Accommodation,
                  media
              })
            : vertical === VerticalEnum.VENUE
              ? await evaluateListingPublishCompleteness({ vertical, listing: row as Venue, media })
              : await evaluateListingPublishCompleteness({
                    vertical,
                    listing: row as Experience,
                    media
                });
    return {
        complete: result.complete,
        missing: result.missing.map((item) => ({
            item,
            section: firstMissingSection({ vertical, missing: [item] }) ?? null
        })),
        ...(units === undefined ? {} : { units })
    };
}

/** Upper bound (exclusive) of the calendar read: later than any day a calendar holds. */
const CALENDAR_RANGE_END = '9999-12-31';

/** Today in the platform's calendar (`YYYY-MM-DD`, Argentina), from the injected clock. */
function todayInArgentina(): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires'
    }).format(getClock().clock.now());
}

/** Whether an accommodation has blocked or occupied days from today on; `null` when it cannot be read. */
async function readCalendar({
    accommodationId
}: {
    readonly accommodationId: string;
}): Promise<{ readonly hasFutureBlockedOrOccupiedDays: boolean } | null> {
    try {
        const rows = await accommodationOccupancyModel.findByAccommodationAndRange({
            accommodationId,
            from: todayInArgentina(),
            to: CALENDAR_RANGE_END
        });
        return { hasFutureBlockedOrOccupiedDays: rows.length > 0 };
    } catch (error) {
        logReadFailure({ block: 'calendar', error });
        return null;
    }
}

/**
 * The completeness fields of `get_listing` for an owned row.
 *
 * @param args.row - The row the get-own gate admitted
 * @param args.vertical - Its vertical
 * @param args.units - What its units lack; only for a complex or hotel
 * @returns Photos, calendar (accommodations) and publish readiness
 */
export async function buildListingReadiness({
    row,
    vertical,
    units
}: {
    readonly row: OwnListingRow;
    readonly vertical: VerticalEnum.ACCOMMODATION | VerticalEnum.VENUE | VerticalEnum.EXPERIENCE;
    readonly units?: UnitsReadiness | null;
}): Promise<ListingReadiness> {
    const [publishReadiness, calendar] = await Promise.all([
        readPublishReadiness({ row, vertical, units }).catch((error: unknown) => {
            logReadFailure({ block: 'publishReadiness', error });
            return null;
        }),
        vertical === VerticalEnum.ACCOMMODATION
            ? readCalendar({ accommodationId: row.id })
            : Promise.resolve(undefined)
    ]);
    return {
        photos: summarizePhotos({ row }),
        ...(calendar === undefined ? {} : { calendar }),
        publishReadiness
    };
}
