/**
 * @file unit-usage.ts
 * @description What the owner loaded in their complexes and hotels, for the screens where they
 * choose a plan (HOS-55, AC-14.2). It comes from the listing-notices read the account already
 * uses. A read that fails or cannot be understood is `null`: the plans are then shown with no
 * label, never with a made-up one.
 */

import {
    type AccommodationFamily,
    type ListingNoticesResponse,
    ListingNoticesUnitsSchema,
    PublicationStatusEnum,
    type UnitNoun
} from '@repo/schemas';
import { publishApi } from '@/lib/api/endpoints-protected';
import type { ApiResult } from '@/lib/api/types';

/** A family of listings with units, each one with its own cap in the plans. */
export type UnitFamily = Exclude<AccommodationFamily, 'SINGLE'>;

/** The units of one word the owner loaded: 6 cabins. */
export interface UnitCount {
    readonly noun: UnitNoun;
    readonly count: number;
}

/** Everything the owner loaded in one family, over all its listings. */
export interface UnitFamilyUsage {
    readonly family: UnitFamily;
    /** How many listings with some unit loaded. */
    readonly listings: number;
    readonly counts: readonly UnitCount[];
    /** Units loaded, published or not. */
    readonly loaded: number;
    /** How many of them take part when the plan's cap is applied. */
    readonly underCap: number;
}

/** A complex or hotel with some unit loaded. */
export interface UnitListing {
    readonly name: string;
    readonly isPublished: boolean;
}

/** What the owner has, as the plan offers need it. */
export interface UnitUsage {
    /** The families with some unit loaded. Empty for an owner of common listings. */
    readonly families: readonly UnitFamilyUsage[];
    readonly listings: readonly UnitListing[];
    /**
     * The family whose plans to show first: the one of the complex or hotel with most units, else
     * the common one. `null` without any listing.
     */
    readonly mainFamily: AccommodationFamily | null;
}

/**
 * Adds up the units of every complex and hotel. A purged listing has nothing left, so it is not
 * counted.
 *
 * @param input.items - The items of the listing-notices read
 * @returns What the owner has, or `null` when some item cannot be understood
 */
export function buildUnitUsage({
    items
}: {
    readonly items: ListingNoticesResponse['items'];
}): UnitUsage | null {
    const families = new Map<UnitFamily, UnitFamilyUsage>();
    const listings: UnitListing[] = [];
    let mainFamily: AccommodationFamily | null = null;
    let most = -1;
    for (const { name, publicationStatus, units: raw } of items) {
        if (publicationStatus === PublicationStatusEnum.PURGED) continue;
        if (raw === undefined) {
            mainFamily ??= 'SINGLE';
            continue;
        }
        const parsed = ListingNoticesUnitsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { family, unitNoun, loaded, underCap } = parsed.data;
        if (loaded > most) {
            most = loaded;
            mainFamily = family;
        }
        if (loaded === 0) continue;
        listings.push({
            name,
            isPublished: publicationStatus === PublicationStatusEnum.PUBLISHED
        });
        const before = families.get(family);
        families.set(family, {
            family,
            listings: (before?.listings ?? 0) + 1,
            counts: addCount({ counts: before?.counts ?? [], noun: unitNoun, count: loaded }),
            loaded: (before?.loaded ?? 0) + loaded,
            underCap: (before?.underCap ?? 0) + underCap
        });
    }
    return { families: [...families.values()], listings, mainFamily };
}

/** Adds units to the ones of the same word. */
function addCount({
    counts,
    noun,
    count
}: UnitCount & { readonly counts: readonly UnitCount[] }): readonly UnitCount[] {
    return counts.some((entry) => entry.noun === noun)
        ? counts.map((entry) =>
              entry.noun === noun ? { noun, count: entry.count + count } : entry
          )
        : [...counts, { noun, count }];
}

/**
 * Reads the usage out of a listing-notices answer.
 *
 * @param input.result - The answer
 * @returns What the owner has, or `null` when the read failed
 */
export function readUnitUsage({
    result
}: {
    readonly result: ApiResult<ListingNoticesResponse> | undefined;
}): UnitUsage | null {
    if (!result?.ok || !Array.isArray(result.data?.items)) return null;
    return buildUnitUsage({ items: result.data.items });
}

/**
 * Loads what the owner has in their accommodations.
 *
 * @param input.cookieHeader - The session cookie, in server code
 * @returns What the owner has, or `null` when it could not be read. Never throws
 */
export async function loadUnitUsage({
    cookieHeader
}: {
    readonly cookieHeader?: string;
} = {}): Promise<UnitUsage | null> {
    try {
        return readUnitUsage({
            result: await publishApi.listingNotices({ vertical: 'accommodation', cookieHeader })
        });
    } catch {
        return null;
    }
}
