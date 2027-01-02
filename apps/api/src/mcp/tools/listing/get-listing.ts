/**
 * @file get-listing.ts
 * @description Tool `get_listing` (HOS-2184 T-014, spec §6.5, AC-6): one of
 * the caller's listings, projected to the editable set `update_listing_basic`
 * writes (T-016/T-017) plus the public URL.
 *
 * Authorization is the protected get-own route's
 * (`routes/{accommodation,venue,experience}/protected/getById.ts`): the
 * vertical service's `getById`, then the shared resource step
 * (`resolveResourceStep`, operation `READ_OWN`) on the row it returned.
 *
 * One deliberate difference: the routes let staff holding `*_VIEW_ALL` read a
 * foreign row. This tool does not: it serves the owner's own assistant,
 * AC-6 requires every foreign listing to answer "not found", and the write
 * tools it feeds (`updateOwn`, the owner PATCH) are owner-only too.
 *
 * A missing id, a foreign id, a purged or soft-deleted row and a service
 * refusal (`FORBIDDEN`) all produce the SAME not-found error, so the answer
 * never tells whether an id exists (error contract).
 *
 * Editable set per vertical (mirrors the T-016/T-017 allowlists):
 * - accommodation: `summary`, `description`, `phone` (`contactInfo.mobilePhone`),
 *   `website` (`contactInfo.website`), amenities, features. No opening hours:
 *   accommodations have none.
 * - venue / experience: `description`, `openingHours`, `contactInfo`,
 *   amenities, features.
 *
 * All of it is the owner's own text, returned as is (§6.6 covers guest text).
 *
 * A complex or hotel also tells its units (HOS-4129, `get-listing-units.ts`). Only this
 * tool adds them, never `readOwnListingDetail`, which the write tools share.
 */

import {
    type Accommodation,
    type Experience,
    PublicationStatusEnum,
    ServiceErrorCode,
    type Venue,
    VerticalEnum
} from '@repo/schemas';
import { type Actor, entityNotFoundError } from '@repo/service-core';
import { readListingAccessFacts, resolveResourceStep } from '@repo/verticals';
import { z } from 'zod';
import { buildListingPublicUrl } from '../../../services/listing-qr-sheet/qr-sheet-content';
import {
    fetchProtectedAmenities,
    fetchProtectedFeatures
} from '../../../utils/accommodation-catalog-relations';
import { env } from '../../../utils/env';
import {
    fetchExperienceAmenities,
    fetchExperienceFeatures,
    fetchVenueAmenities,
    fetchVenueFeatures
} from '../../../utils/listing-catalog-relations';
import { defineTool, type ToolErrorPayload, type ToolHandlerResult } from '../tool-definition';
import { UNTRUSTED_DATA_NOTICE } from '../untrusted-data';
import { buildListingContext, type ListingContext } from './get-listing-context';
import { buildListingReadiness, type ListingReadiness } from './get-listing-readiness';
import { fitUnitGroupsToBudget, type ListingUnits, readListingUnits } from './get-listing-units';
import { listingRefusalLink, readListingRef } from './listing-refusal-actions';
import {
    type ListingToolVertical,
    ListingToolVerticalSchema,
    listingToolAccommodationService,
    listingToolExperienceService,
    listingToolVenueService
} from './listing-services';

/** Locale of the public URL: the platform default (tool replies are Spanish). */
export const GET_LISTING_PUBLIC_URL_LOCALE = 'es';

/** A catalog entry (amenity or feature) linked to the listing. */
export interface ListingCatalogRef {
    /** Catalog id; what `amenityIds` / `featureIds` take on update. */
    readonly id: string;
    /** Catalog slug (also its i18n key), readable by the model. */
    readonly slug: string | null;
}

/** Fields every vertical's result carries. */
interface ListingDetailBase {
    /** Listing id (UUID). */
    readonly id: string;
    /** Public name. */
    readonly name: string;
    /** The single publication state. */
    readonly publicationStatus: PublicationStatusEnum;
    /**
     * Absolute URL of the public page. `null` unless the listing is
     * `PUBLISHED`: any other state has no public page (it answers 404).
     */
    readonly publicUrl: string | null;
    /** Amenities currently linked. */
    readonly amenities: readonly ListingCatalogRef[];
    /** Features currently linked. */
    readonly features: readonly ListingCatalogRef[];
}

/** `get_listing` result for an accommodation. No opening hours. */
export interface AccommodationListingDetail extends ListingDetailBase {
    readonly vertical: VerticalEnum.ACCOMMODATION;
    /** Short summary. */
    readonly summary: string | null;
    /** Long description. */
    readonly description: string | null;
    /** Mobile phone (`contactInfo.mobilePhone`). */
    readonly phone: string | null;
    /** Website (`contactInfo.website`). */
    readonly website: string | null;
}

/** `get_listing` result for a venue or an experience. */
export interface ScheduledListingDetail extends ListingDetailBase {
    readonly vertical: VerticalEnum.VENUE | VerticalEnum.EXPERIENCE;
    /** Long description. */
    readonly description: string | null;
    /** Weekly schedule, as stored. */
    readonly openingHours: Venue['openingHours'] | Experience['openingHours'] | null;
    /** Contact details, as stored. */
    readonly contactInfo: Venue['contactInfo'] | Experience['contactInfo'] | null;
}

/** Result of `get_listing`, discriminated by `vertical`. */
export type ListingDetail = AccommodationListingDetail | ScheduledListingDetail;

/** Input schema: which listing to read. */
export const GetListingInputSchema = z
    .object({
        vertical: ListingToolVerticalSchema.describe(
            'The vertical returned by list_my_listings for this listing.'
        ),
        id: z.uuid().describe('The listing id returned by list_my_listings.')
    })
    .strict();

/** Codes a get-by-id read reports for a row the caller may not see. */
const NOT_FOUND_LIKE_CODES: ReadonlySet<string> = new Set<string>([
    ServiceErrorCode.NOT_FOUND,
    ServiceErrorCode.GONE,
    ServiceErrorCode.FORBIDDEN
]);

/** The uniform not-found error, whatever the vertical. */
function notFound(): ToolHandlerResult<never> {
    const error = entityNotFoundError({ entityName: 'listing' });
    return { error: { code: error.code, message: error.message } };
}

/**
 * Applies the get-own gate to a service read: a refused, missing or foreign
 * row is not found; any other service error is reported as is.
 *
 * @returns The owned row, or the error to answer with
 */
function admitOwnRow<TRow>(input: {
    readonly actor: Actor;
    readonly result: { readonly data?: TRow | null; readonly error?: ToolErrorPayload };
}): { readonly row: TRow; readonly error?: never } | { readonly error: ToolHandlerResult<never> } {
    const { actor, result } = input;
    if (result.error) {
        if (NOT_FOUND_LIKE_CODES.has(result.error.code)) {
            return { error: notFound() };
        }
        return { error: { error: result.error } };
    }
    const row = result.data ?? null;
    const access = resolveResourceStep({
        actorId: actor.id,
        facts: readListingAccessFacts({ entity: row }),
        operation: 'READ_OWN'
    });
    if (!access.allowed || row === null) {
        return { error: notFound() };
    }
    return { row };
}

/** The public URL of a listing, or `null` when it has no public page. */
function publicUrlFor(input: {
    readonly vertical: ListingToolVertical;
    readonly slug: string;
    readonly publicationStatus: PublicationStatusEnum;
}): string | null {
    if (input.publicationStatus !== PublicationStatusEnum.PUBLISHED) {
        return null;
    }
    return buildListingPublicUrl({
        vertical: input.vertical,
        slug: input.slug,
        locale: GET_LISTING_PUBLIC_URL_LOCALE,
        siteUrl: env.HOSPEDA_SITE_URL
    });
}

/** Reads an owned accommodation. */
async function getAccommodation(input: {
    readonly actor: Actor;
    readonly id: string;
}): Promise<ToolHandlerResult<ListingDetail>> {
    const result = await listingToolAccommodationService.getById(input.actor, input.id);
    const admitted = admitOwnRow<Accommodation>({ actor: input.actor, result });
    if (admitted.error) {
        return admitted.error;
    }
    const { row } = admitted;
    // Loaded only after the gate, so a foreign or missing id never reaches them.
    const [amenities, features] = await Promise.all([
        fetchProtectedAmenities(row.id),
        fetchProtectedFeatures(row.id)
    ]);
    return {
        data: {
            id: row.id,
            vertical: VerticalEnum.ACCOMMODATION,
            name: row.name,
            publicationStatus: row.publicationStatus,
            publicUrl: publicUrlFor({
                vertical: VerticalEnum.ACCOMMODATION,
                slug: row.slug,
                publicationStatus: row.publicationStatus
            }),
            summary: row.summary ?? null,
            description: row.description ?? null,
            phone: row.contactInfo?.mobilePhone ?? null,
            website: row.contactInfo?.website ?? null,
            amenities: amenities.map((a) => ({ id: a.id, slug: a.slug ?? null })),
            features: features.map((f) => ({ id: f.id, slug: f.slug ?? null }))
        }
    };
}

/** Reads an owned venue or experience. */
async function getScheduledListing(input: {
    readonly actor: Actor;
    readonly id: string;
    readonly vertical: VerticalEnum.VENUE | VerticalEnum.EXPERIENCE;
}): Promise<ToolHandlerResult<ListingDetail>> {
    const { actor, id, vertical } = input;
    const isVenue = vertical === VerticalEnum.VENUE;
    const result = isVenue
        ? await listingToolVenueService.getById(actor, id)
        : await listingToolExperienceService.getById(actor, id);
    const admitted = admitOwnRow<Venue | Experience>({ actor, result });
    if (admitted.error) {
        return admitted.error;
    }
    const { row } = admitted;
    const [amenities, features] = await Promise.all(
        isVenue
            ? [fetchVenueAmenities(row.id), fetchVenueFeatures(row.id)]
            : [fetchExperienceAmenities(row.id), fetchExperienceFeatures(row.id)]
    );
    return {
        data: {
            id: row.id,
            vertical,
            name: row.name,
            publicationStatus: row.publicationStatus,
            publicUrl: publicUrlFor({
                vertical,
                slug: row.slug,
                publicationStatus: row.publicationStatus
            }),
            description: row.description ?? null,
            openingHours: row.openingHours ?? null,
            contactInfo: row.contactInfo ?? null,
            amenities: amenities.map((a) => ({ id: a.amenityId, slug: a.slug })),
            features: features.map((f) => ({ id: f.featureId, slug: f.slug }))
        }
    };
}

/**
 * Reads one of the actor's listings as `get_listing` returns it: the editable
 * set plus name, publication status and public URL. A missing, foreign or
 * refused row is the uniform not-found error. `update_listing_basic` answers
 * with it too, so the model sees the same shape before and after an edit.
 *
 * @param args - Actor, vertical and listing id
 * @returns The listing detail, or the error to answer with
 */
export async function readOwnListingDetail(args: {
    readonly actor: Actor;
    readonly vertical: ListingToolVertical;
    readonly id: string;
}): Promise<ToolHandlerResult<ListingDetail>> {
    const { actor, vertical, id } = args;
    if (vertical === VerticalEnum.ACCOMMODATION) {
        return getAccommodation({ actor, id });
    }
    return getScheduledListing({ actor, id, vertical });
}

/** The owned row of any vertical, as the vertical service returns it. */
export type OwnListingRow = Accommodation | Venue | Experience;

/**
 * Gates a listing id through the same get-own authorization as `get_listing`
 * (service `getById`, then resource step `READ_OWN`) and returns the row,
 * without loading the catalog relations. For tools that only need to know the
 * listing is the caller's (`get_listing_stats`). A missing, foreign or refused
 * row is the uniform not-found error.
 *
 * @param args - Actor, vertical and listing id
 * @returns The owned row, or the error to answer with
 */
export async function readOwnListingRow(args: {
    readonly actor: Actor;
    readonly vertical: ListingToolVertical;
    readonly id: string;
}): Promise<
    | { readonly row: OwnListingRow; readonly error?: never }
    | { readonly error: ToolHandlerResult<never> }
> {
    const { actor, vertical, id } = args;
    const result =
        vertical === VerticalEnum.ACCOMMODATION
            ? await listingToolAccommodationService.getById(actor, id)
            : vertical === VerticalEnum.VENUE
              ? await listingToolVenueService.getById(actor, id)
              : await listingToolExperienceService.getById(actor, id);
    return admitOwnRow<OwnListingRow>({
        actor,
        result: result as { data?: OwnListingRow | null; error?: ToolErrorPayload }
    });
}

/**
 * `get_listing` result: the detail plus where it is and what it offers (HOS-2377), and
 * the units of a complex or hotel (HOS-4129).
 */
export type ListingDetailWithContext = ListingDetail &
    ListingContext &
    ListingReadiness &
    Partial<ListingUnits>;

/**
 * `get_listing`: read-only, available to an unverified email exactly as the
 * HTTP get-own routes are (`READ_OWN`).
 */
export const getListingTool = defineTool({
    name: 'get_listing',
    title: 'Ver publicación',
    description: `Reads one listing the connected Hospeda user owns: its name, publication status, public URL (only when published), where it is (address and destination name) and what it offers (amenityNames and featureNames: the características, servicios and comodidades as Spanish names, capped; get_listing_amenities has the full grouped catalog). Use it for «qué características tiene», «qué servicios/comodidades ofrece» and «dónde queda». It also reports how complete the listing is: photos ({ count, hasMain }: approved photos a visitor sees; a photo waiting for review is not counted), calendar (accommodations only: { hasFutureBlockedOrOccupiedDays }, whether the calendar has blocked or occupied days from today on; it does not store availability and is NOT a publish requirement, so never call a listing incomplete because of it) and publishReadiness ({ complete, missing }: the same measure the panel uses, each missing item with the editor section where it is completed). Use them for «¿mi ficha está completa?», and never say a listing is complete when publishReadiness says otherwise. It also returns the fields update_listing_basic can change. Accommodations return summary, description, phone, website, amenities and features (accommodations have no opening hours). Venues and experiences return description, openingHours, contactInfo, amenities and features. Amenities and features come as { id, slug }. A listing that does not exist or belongs to someone else is reported as not found. Take vertical and id from list_my_listings. An accommodation with "family" COMPLEX or HOTEL has several units under one listing, and adds: unitNoun (what the user calls them), unitTotals (every group and unit, by state; outOfService are in repair), unitGroups (each kind of unit: name, soldBy UNIT or BED, units by state, people per unit, price per night and currency, and "missing", what it lacks to be published: name, price, capacity, bedrooms, bathrooms or photo; its units have no data of their own, so they lack the same), unitUsage (places of the plan used over ALL the listings of that kind: say it as «6 de 8»; max null means there is no limit, told by maxLabel) and publishReadiness.units (how many groups and units are not ready). When unitGroupsOmitted is present some groups were left out to fit the answer: use unitTotals for how many there are, and say that the list is partial. A null block could not be read: never read it as zero. calculatedFromUnits holds the price and capacity of the whole listing: they are calculated from the units, and neither they nor any unit field can be changed with update_listing_basic or any other tool here; units are edited in the panel. In these listings the calendar covers all the units together. ${UNTRUSTED_DATA_NOTICE}`,
    inputSchema: GetListingInputSchema,
    isWrite: false,
    emailUnverifiedOperation: 'READ_OWN',
    refusalAction: ({ error, input }) => {
        const ref = readListingRef({ input });
        return ref === undefined ? undefined : listingRefusalLink({ error, ref });
    },
    handler: async ({
        actor,
        input,
        context: { locale }
    }): Promise<ToolHandlerResult<ListingDetailWithContext>> => {
        const detail = await readOwnListingDetail({
            actor,
            vertical: input.vertical,
            id: input.id
        });
        if (!detail.data) {
            return detail as ToolHandlerResult<never>;
        }
        // Owner-only: the same get-own gate again, for the row's address and destination.
        const owned = await readOwnListingRow({ actor, vertical: input.vertical, id: input.id });
        if (owned.error) {
            return owned.error;
        }
        const context = await buildListingContext({
            row: owned.row,
            vertical: input.vertical,
            amenities: detail.data.amenities,
            features: detail.data.features
        });
        const units =
            input.vertical === VerticalEnum.ACCOMMODATION
                ? await readListingUnits({
                      actor,
                      row: owned.row as Accommodation,
                      locale: locale ?? 'es'
                  })
                : undefined;
        const readiness = await buildListingReadiness({
            row: owned.row,
            vertical: input.vertical,
            ...(units ? { units: units.readiness } : {})
        });
        return {
            data: fitUnitGroupsToBudget({
                detail: { ...detail.data, ...context, ...readiness, ...units?.fields }
            })
        };
    }
});
