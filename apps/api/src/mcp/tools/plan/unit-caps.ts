/**
 * @file unit-caps.ts
 * @description What the assistant tools say about the unit caps of complexes and
 * hotels (HOS-4129): how many units and rooms a plan lets the owner publish, how
 * many photos per unit, and how many places are in use. Shared by `get_my_plan`,
 * `get_plan_prices` and `get_listing`, so the three can never disagree.
 *
 * - **No rule lives here.** The places in use are `countPlacesInUse`, the very
 *   count publishing checks the cap with.
 * - **Hidden while the function is off.** While the account cannot create complexes
 *   or hotels, its plan reads show no unit key. {@link canSeeUnitCaps} fails closed.
 * - **No row, no line.** A plan that stores no cap shows none, never "0 of 0".
 * - **Unlimited is `null` with its text**, never the catalog sentinel.
 */

import { getDb } from '@repo/db';
import type { Locale } from '@repo/i18n';
import { EntitlementKeyEnum, isUnlimitedLimit, LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import { canUseAccommodationFamilies } from '@repo/service-core';
import { UNIT_LIMIT_KEY_BY_FAMILY } from '../../../../../../packages/verticals/src/publication/publication-types';
import type { UnitFamily } from '../../../../../../packages/verticals/src/publication/unit-publication-types';
import type { toEffectiveSetView } from '../../../utils/listing-access/effective-set-view';
import { getListingAccessPorts } from '../../../utils/listing-access/ports';
import { countPlacesInUse } from '../../../utils/listing-publication/unit-ports';
import { apiLogger } from '../../../utils/logger';
import { label } from './my-plan-labels';

/** The plan limits that are about units, in the order they are told. */
export const UNIT_LIMIT_KEYS = [
    LimitKeyEnum.MAX_COMPLEX_UNITS,
    LimitKeyEnum.MAX_HOTEL_ROOMS,
    LimitKeyEnum.MAX_PHOTOS_PER_UNIT
] as const;

/** The plan capabilities that are about units. */
export const UNIT_ENTITLEMENT_KEYS = [EntitlementKeyEnum.VIEW_UNIT_STATS] as const;

/** One cap a plan puts on units. */
export interface UnitCap {
    /** `billing.comparison.limitLabel.<key>`. */
    readonly label: string;
    /** The cap; `null` when there is none, with `maxLabel` saying so. */
    readonly max: number | null;
    /** Owner-facing text of a cap that does not exist. Present only when `max` is `null`. */
    readonly maxLabel?: string;
}

/** A cap of the owner's plan with what is in use. */
export interface UnitCapUsage extends UnitCap {
    /**
     * Places in use over all the owner's listings of that kind, as publishing counts
     * them; `null` when it could not be read. Absent on a cap per unit (photos).
     */
    readonly used?: number | null;
}

/** How much of the plan's cap the units of a family use. */
export interface UnitUsage extends Omit<UnitCap, 'label'> {
    /** Places in use over ALL the owner's listings of the family. */
    readonly used: number;
}

type EffectiveSetView = ReturnType<typeof toEffectiveSetView>;
type StoredLimits = Readonly<Partial<Record<string, number | 'Infinity'>>>;

/** Logs a read that failed. Never throws. */
function logFailure({ userId, error }: { readonly userId: string; readonly error: unknown }) {
    apiLogger.warn(
        { userId, error: error instanceof Error ? error.message : String(error) },
        'MCP unit caps could not be read'
    );
}

/** A stored cap as it is told: unlimited is `null` with its text. */
function describeMax({
    value,
    locale
}: {
    readonly value: number | 'Infinity';
    readonly locale: Locale;
}): Pick<UnitCap, 'max' | 'maxLabel'> {
    if (value !== 'Infinity' && !isUnlimitedLimit({ value })) return { max: value };
    return {
        max: null,
        maxLabel: label({
            key: 'account.listingPhotos.breakdown.unlimitedValue',
            locale,
            fallback: 'sin límite'
        })
    };
}

/**
 * Whether the plan reads of an account may name the unit caps: only when the account
 * may create complexes and hotels. A failed read answers `false`.
 *
 * @param input.userId - The account
 */
export async function canSeeUnitCaps({ userId }: { readonly userId: string }): Promise<boolean> {
    try {
        return await canUseAccommodationFamilies({ userId });
    } catch (error) {
        logFailure({ userId, error });
        return false;
    }
}

/**
 * The unit caps stored in a plan, labelled. A key with no row is left out.
 *
 * @param input.limits - Limits by key
 * @param input.locale - The caller's locale
 */
export function toUnitCaps({
    limits,
    locale
}: {
    readonly limits: StoredLimits;
    readonly locale: Locale;
}): readonly (UnitCap & { readonly key: (typeof UNIT_LIMIT_KEYS)[number] })[] {
    return UNIT_LIMIT_KEYS.flatMap((key) => {
        const value = limits[key];
        if (value === undefined) return [];
        return [
            {
                key,
                label: label({
                    key: `billing.comparison.limitLabel.${key}`,
                    locale,
                    fallback: key
                }),
                ...describeMax({ value, locale })
            }
        ];
    });
}

/** Counts the places an owner uses in a family, as publishing does. */
function readPlacesInUse({
    ownerId,
    family
}: {
    readonly ownerId: string;
    readonly family: UnitFamily;
}): Promise<number> {
    return getDb().transaction((tx) => countPlacesInUse({ tx, ownerId, family }));
}

/** The family whose units a limit caps; `undefined` for the photos of a unit. */
function familyOfLimit(key: (typeof UNIT_LIMIT_KEYS)[number]): UnitFamily | undefined {
    return (['COMPLEX', 'HOTEL'] as const).find(
        (family) => UNIT_LIMIT_KEY_BY_FAMILY[family] === key
    );
}

/** The effective set of an owner split in what is about units and the rest. */
export interface SplitEffectiveSet {
    /** The view without the unit limits, and without any unit key while the function is off. */
    readonly view: EffectiveSetView;
    /** The unit caps with their use; empty when there is none to show. */
    readonly unitCaps: readonly UnitCapUsage[];
}

/**
 * Takes the unit keys out of an owner's effective set and tells them with their use.
 * A set with no unit key is answered as it came, with no extra read.
 *
 * @param input.view - The effective set of the owner in one vertical
 * @param input.locale - The caller's locale
 */
export async function splitUnitKeys({
    view,
    locale
}: {
    readonly view: EffectiveSetView;
    readonly locale: Locale;
}): Promise<SplitEffectiveSet> {
    const isUnitLimit = (key: string) => (UNIT_LIMIT_KEYS as readonly string[]).includes(key);
    const isUnitEntitlement = (key: string) =>
        (UNIT_ENTITLEMENT_KEYS as readonly string[]).includes(key);
    const hasUnitKey =
        Object.keys(view.limits).some(isUnitLimit) ||
        Object.keys(view.entitlements).some(isUnitEntitlement);
    if (!hasUnitKey) return { view, unitCaps: [] };

    const { userId } = view;
    const limits = Object.fromEntries(
        Object.entries(view.limits).filter(([key]) => !isUnitLimit(key))
    );
    if (!(await canSeeUnitCaps({ userId }))) {
        const entitlements = Object.fromEntries(
            Object.entries(view.entitlements).filter(([key]) => !isUnitEntitlement(key))
        );
        return { view: { ...view, entitlements, limits }, unitCaps: [] };
    }
    const unitCaps = await Promise.all(
        toUnitCaps({ limits: view.limits, locale }).map(
            async ({ key, ...cap }): Promise<UnitCapUsage> => {
                const family = familyOfLimit(key);
                if (!family) return cap;
                const used = await readPlacesInUse({ ownerId: userId, family }).catch(
                    (error: unknown) => {
                        logFailure({ userId, error });
                        return null;
                    }
                );
                return { ...cap, used };
            }
        )
    );
    return { view: { ...view, limits }, unitCaps };
}

/**
 * How much of their plan an owner uses in one family, for the detail of a complex or
 * hotel. It does not ask for the function: a listing that exists keeps being read.
 *
 * @param input.ownerId - The owner of the listing
 * @param input.family - Its family
 * @param input.locale - The caller's locale
 * @returns The use and the cap; `undefined` when the plan stores no cap for the family,
 *   `null` when it could not be read
 */
export async function readUnitUsage({
    ownerId,
    family,
    locale
}: {
    readonly ownerId: string;
    readonly family: UnitFamily;
    readonly locale: Locale;
}): Promise<UnitUsage | null | undefined> {
    const vertical = VerticalEnum.ACCOMMODATION;
    try {
        const { limits } = await getListingAccessPorts().effectiveSet({
            userId: ownerId,
            vertical
        });
        const value = limits.get({
            key: UNIT_LIMIT_KEY_BY_FAMILY[family],
            userId: ownerId,
            vertical
        });
        if (value === undefined) return undefined;
        const max = Number.isFinite(value) ? value : ('Infinity' as const);
        return {
            used: await readPlacesInUse({ ownerId, family }),
            ...describeMax({ value: max, locale })
        };
    } catch (error) {
        logFailure({ userId: ownerId, error });
        return null;
    }
}
