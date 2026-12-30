/**
 * What stops a conversion (HOS-55, U13.7, docs/06 sections 1 and 5). One list, used by the
 * preview, by the sending and by the application. Pure: it reads nothing and writes nothing.
 *
 * @module services/accommodation-conversion/conversion-impediments
 */
import {
    type AccommodationConversionSourceReason,
    type ConversionPlan,
    type ConversionPlanGroup,
    PriceCurrencyEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { buildLocationKey } from '@repo/utils';
import { ServiceError } from '../../types';
import {
    resolveUnitGroupMissing,
    type UnitGroupMissing
} from '../accommodation-unit/unit-readiness';
import {
    type ConversionListing,
    type ConversionSource,
    existingTargetOf,
    isPublishedByOwner
} from './conversion-source-reader';
import { findStateProblem } from './source-validation';

/** The impediments, in the order they are reported: the first one is the error of a refusal. */
export const CONVERSION_IMPEDIMENT_CODES = [
    'DELETED',
    'MODERATED',
    'ARCHIVED',
    'NOT_SINGLE',
    'CONVERSION_ADDRESS_MISMATCH',
    'CONVERSION_CURRENCY_MISMATCH',
    'PAID_ADDON',
    'MIXED_OWNERS',
    'CALENDAR_ALREADY_CONNECTED',
    'GROUP_INCOMPLETE'
] as const;

/** One member of {@link CONVERSION_IMPEDIMENT_CODES}. */
export type ConversionImpedimentCode = (typeof CONVERSION_IMPEDIMENT_CODES)[number];

/** The impediments that are refused with an error code of their own. */
const isErrorCode = (
    code: ConversionImpedimentCode
): code is
    | 'CONVERSION_ADDRESS_MISMATCH'
    | 'CONVERSION_CURRENCY_MISMATCH'
    | 'CALENDAR_ALREADY_CONNECTED' =>
    code === 'CONVERSION_ADDRESS_MISMATCH' ||
    code === 'CONVERSION_CURRENCY_MISMATCH' ||
    code === 'CALENDAR_ALREADY_CONNECTED';

/** Something that stops the conversion. */
export interface ConversionImpediment {
    readonly code: ConversionImpedimentCode;
    /** The listings it is about, only of the conversion's owner, sorted by id. */
    readonly listingIds: readonly string[];
    /** What the refusal answers. `reason` is the one of `CONVERSION_SOURCES_INVALID`. */
    readonly details: {
        readonly reason?: AccommodationConversionSourceReason;
        readonly listingIds: readonly string[];
        /** Only of a repeated calendar: the common listing that has it already, which has no unit. */
        readonly unitName?: null;
        readonly listingName?: string;
    };
}

/** What is read and planned, as the impediments need it. */
export interface ConversionImpedimentsInput {
    readonly source: ConversionSource;
    /** A plan that fits the source. */
    readonly plan: ConversionPlan;
}

/**
 * The groups of a plan with the corrected price of the listing their data comes from: a corrected
 * price replaces the original one.
 *
 * @param plan - The plan
 */
export function effectivePlanGroups({
    groups,
    priceCorrections
}: Pick<ConversionPlan, 'groups' | 'priceCorrections'>): readonly ConversionPlanGroup[] {
    return groups.map((group) => {
        const correction = priceCorrections.find(
            ({ listingId }) => listingId === group.sourceListingId
        );
        return correction
            ? { ...group, priceMinor: correction.priceMinor, currency: correction.currency }
            : group;
    });
}

/**
 * What each group that receives a listing still needs for its units to be published. One the target
 * already has is judged by its own data and photos.
 *
 * @param input - {@link ConversionImpedimentsInput}
 * @returns Only the incomplete groups, by id
 */
export function findIncompletePlanGroups({
    source,
    plan
}: ConversionImpedimentsInput): ReadonlyMap<string, readonly UnitGroupMissing[]> {
    const target = existingTargetOf(source);
    const used = new Set<string>(plan.existingGroupIds);
    const groups = [
        ...effectivePlanGroups(plan).map((group) => ({
            group,
            hasVisiblePhoto: plan.photos.some(
                (photo) => photo.destination === 'GROUP' && photo.groupId === group.id
            )
        })),
        ...(target?.groups ?? [])
            .filter(({ id }) => used.has(id))
            .map((group) => ({
                group,
                hasVisiblePhoto: (target?.photos ?? []).some(
                    ({ unitGroupId, state }) => unitGroupId === group.id && state === 'visible'
                )
            }))
    ];
    return new Map(
        groups.flatMap(({ group, hasVisiblePhoto }) => {
            const missing = resolveUnitGroupMissing({ group, hasVisiblePhoto });
            return missing.length > 0 ? [[group.id, missing] as const] : [];
        })
    );
}

/**
 * The currency of a complex or hotel. It shows no price when none of its groups counts, and then the
 * one of its groups is used.
 *
 * @param target - The complex or hotel
 */
export function currencyOfExisting({
    price,
    groups
}: Pick<ConversionListing, 'price' | 'groups'>): PriceCurrencyEnum {
    return (price?.currency ?? groups[0]?.currency ?? PriceCurrencyEnum.ARS) as PriceCurrencyEnum;
}

/**
 * The listings whose address is not the one of the target, or cannot be compared with it. Floor and
 * apartment are left out: two units of a building have different ones. A verified address of the
 * plan stands for the listing's own, only here.
 */
function addressMismatches({ source, plan }: ConversionImpedimentsInput): readonly string[] {
    if (source.listings.length < 2) return [];
    const keyOf = (listing: ConversionListing): string | null => {
        const verified = plan.verifiedAddresses.find(({ listingId }) => listingId === listing.id);
        return buildLocationKey(
            verified
                ? {
                      street: verified.street,
                      number: verified.number,
                      destinationId: verified.destinationId
                  }
                : {
                      street: listing.location?.street,
                      number: listing.location?.number,
                      destinationId: listing.destinationId
                  }
        );
    };
    const target = source.listings.find(({ id }) => id === source.targetId);
    const targetKey = target ? keyOf(target) : null;
    return source.listings
        .filter((listing) => {
            const key = keyOf(listing);
            // A `null` key never equals anything, another `null` included.
            return key === null || (targetKey !== null && key !== targetKey);
        })
        .map(({ id }) => id);
}

/**
 * The listings whose prices do not share one currency: with each other, or with the one of a target
 * that already is a complex or hotel. A price with no currency is in pesos, a listing without a
 * price has none, and a corrected price replaces the original. The groups of the plan count too,
 * because they are what the resulting listing will sell.
 */
function currencyMismatches({ source, plan }: ConversionImpedimentsInput): readonly string[] {
    const priced = [
        ...source.listings.flatMap(({ id, price }) => {
            const correction = plan.priceCorrections.find(({ listingId }) => listingId === id);
            if (correction) return [{ id, currency: correction.currency as string }];
            return typeof price?.price === 'number'
                ? [{ id, currency: (price.currency ?? PriceCurrencyEnum.ARS) as string }]
                : [];
        }),
        ...effectivePlanGroups(plan)
            .filter(({ priceMinor }) => priceMinor !== null)
            .map(({ sourceListingId, currency }) => ({
                id: sourceListingId,
                currency: currency as string
            }))
    ];
    const target = existingTargetOf(source);
    if (target) {
        const own: string = currencyOfExisting(target);
        return priced.filter(({ currency }) => currency !== own).map(({ id }) => id);
    }
    return new Set(priced.map(({ currency }) => currency)).size > 1
        ? priced.map(({ id }) => id)
        : [];
}

/** The listings the owner has published whose unit falls in an incomplete group. */
function listingsOfIncompleteGroups({
    source,
    plan
}: ConversionImpedimentsInput): readonly string[] {
    const incomplete = findIncompletePlanGroups({ source, plan });
    const published = new Set(source.listings.filter(isPublishedByOwner).map(({ id }) => id));
    return plan.units.flatMap(({ groupId, sourceListingId }) =>
        sourceListingId !== null && incomplete.has(groupId) && published.has(sourceListingId)
            ? [sourceListingId]
            : []
    );
}

/**
 * Lists everything that stops a conversion.
 *
 * @param input - {@link ConversionImpedimentsInput}
 * @returns The impediments, in the order of {@link CONVERSION_IMPEDIMENT_CODES}. Empty when the
 *   conversion can advance
 */
export function findConversionImpediments(
    input: ConversionImpedimentsInput
): readonly ConversionImpediment[] {
    const { source } = input;
    const own = new Set(
        source.listings.filter(({ ownerId }) => ownerId === source.ownerId).map(({ id }) => id)
    );
    const inState = (state: ReturnType<typeof findStateProblem>) =>
        source.listings
            .filter((listing) => findStateProblem(listing) === state)
            .map(({ id }) => id);
    const found: Readonly<Record<ConversionImpedimentCode, readonly string[]>> = {
        // Checked when the conversion was requested, but a listing can change while it is open.
        DELETED: inState('DELETED'),
        MODERATED: inState('MODERATED'),
        ARCHIVED: inState('ARCHIVED'),
        NOT_SINGLE: source.listings
            .filter(({ id, family }) => family !== 'SINGLE' && id !== source.targetId)
            .map(({ id }) => id),
        CONVERSION_ADDRESS_MISMATCH: addressMismatches(input),
        CONVERSION_CURRENCY_MISMATCH: currencyMismatches(input),
        // Only an origin disappears: the add-on of the target stays where it is.
        PAID_ADDON: source.listings
            .filter(({ id, hasPaidAddon }) => hasPaidAddon && id !== source.targetId)
            .map(({ id }) => id),
        MIXED_OWNERS: source.listings.filter(({ id }) => !own.has(id)).map(({ id }) => id),
        CALENDAR_ALREADY_CONNECTED: source.repeatedCalendars,
        GROUP_INCOMPLETE: listingsOfIncompleteGroups(input)
    };
    return CONVERSION_IMPEDIMENT_CODES.filter((code) => found[code].length > 0).map((code) => {
        const listingIds = [...new Set(found[code])].filter((id) => own.has(id)).sort();
        return {
            code,
            listingIds,
            details:
                code === 'CALENDAR_ALREADY_CONNECTED'
                    ? {
                          listingIds,
                          unitName: null,
                          listingName: source.listings.find(({ id }) => id === listingIds[0])?.name
                      }
                    : isErrorCode(code)
                      ? { listingIds }
                      : { reason: code, listingIds }
        };
    });
}

/** The message of each refusal. */
const MESSAGES: Readonly<Record<ConversionImpedimentCode, string>> = {
    DELETED: 'A listing is deleted',
    MODERATED: 'A listing is moderated',
    ARCHIVED: 'A listing is archived',
    NOT_SINGLE: 'A listing that would disappear already has units',
    CONVERSION_ADDRESS_MISMATCH: 'The listings do not share one address',
    CONVERSION_CURRENCY_MISMATCH: 'The prices do not share one currency',
    PAID_ADDON: 'A listing that would disappear has a paid add-on',
    MIXED_OWNERS: 'The listings do not belong to one owner',
    CALENDAR_ALREADY_CONNECTED: 'Two listings read the same calendar',
    GROUP_INCOMPLETE: 'A published listing would fall in a group that is missing data'
};

/**
 * Refuses a conversion that has an impediment, with the error of the first one.
 *
 * @param input - {@link ConversionImpedimentsInput}
 * @throws ServiceError 422, or 409 for a repeated calendar
 */
export function assertNoImpediments(input: ConversionImpedimentsInput): void {
    const [first] = findConversionImpediments(input);
    if (!first) return;
    const code = isErrorCode(first.code)
        ? ServiceErrorCode[first.code]
        : ServiceErrorCode.CONVERSION_SOURCES_INVALID;
    throw new ServiceError(code, MESSAGES[first.code], first.details, code);
}
