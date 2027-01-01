import { accommodationUnitModel, getDb, listingPublicationModel } from '@repo/db';
import {
    type DowngradeSurplusEntry,
    LimitKeyEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import {
    allocateUnitSlots,
    PUBLICATION_LIMIT_KEYS,
    UNIT_LIMIT_KEY_BY_FAMILY,
    type UnitFamily
} from '@repo/verticals';
import {
    type DowngradeSurplusPorts,
    type DowngradeSurplusPreview,
    isPublicationVertical,
    previewDowngradeSurplus
} from './downgrade-surplus-preview.js';

const UNIT_FAMILIES = ['COMPLEX', 'HOTEL'] as const satisfies readonly UnitFamily[];

/**
 * Why a selection is refused. `NOT_FOUND` is the same for an id of somebody else and for one that
 * does not exist: the answer never confirms that a foreign id is real.
 */
export type KeepSelectionRefusalReason =
    | 'UNKNOWN_LIMIT_KEY'
    | 'REPEATED'
    | 'NOT_FOUND'
    | 'WRONG_FAMILY'
    | 'NOT_PUBLISHED'
    | 'OVER_LIMIT';

/** What a refused selection breaks. Never carries an id, nor a key the server does not know. */
export interface KeepSelectionRefusal {
    readonly limitKey: LimitKeyEnum | null;
    readonly reason: KeepSelectionRefusalReason;
}

/** What a downgrade leaves over with an accepted selection, or why the selection is refused. */
export type DowngradeSelection =
    | { readonly kind: 'INVALID'; readonly details: KeepSelectionRefusal }
    | {
          readonly kind: 'VALID';
          readonly surplus: DowngradeSurplusPreview;
          /** Every limit with something left over; only when units are left over. */
          readonly surpluses?: DowngradeSurplusEntry[];
          /** What to store: the choices of the limits with something left over. */
          readonly keepSelection?: Record<string, string[]>;
      };

/** What the owner has published under the cap of one family of units, and that cap. */
export interface UnitCapFacts {
    readonly family: UnitFamily;
    readonly limitKey: (typeof UNIT_LIMIT_KEY_BY_FAMILY)[UnitFamily];
    readonly targetLimit: number;
    readonly published: readonly { readonly id: string; readonly firstPublishedAt: Date | null }[];
}

/** What one limit counts, and every id of the owner that can be named under it. */
interface LimitFacts {
    readonly limitKey: LimitKeyEnum;
    readonly family: 'SINGLE' | UnitFamily;
    /** `null` is no limit. */
    readonly targetLimit: number | null;
    readonly publishedIds: ReadonlySet<string>;
    /** Family of each listing or unit of the owner, published or not. */
    readonly familyById: ReadonlyMap<string, string>;
}

/** The plan change that is asked for. */
interface DowngradeChange {
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly targetPlanVersionId: string;
    readonly effectiveAt: Date;
}

type Selection = Readonly<Record<string, readonly string[]>>;

/**
 * Checks what the owner wants to keep published after a downgrade and tells what is left over
 * under each limit of the target plan (HOS-55). Reads only: nothing changes until the date.
 *
 * - Common listings: a plan without the limit has none, and the newest publications go down.
 * - Units: a plan without the limit covers none, as `readUnitLimit` of the publication rules, and
 *   `allocateUnitSlots` decides who stays. Units out of service count.
 * - A selection under a limit with nothing left over is checked and then not stored.
 * - `isConfirmed` stores an empty list for the units left over under a cap the owner marked nothing
 *   for: "none in particular" is a choice, and a key that is absent is one not made yet.
 *
 * @param input.selection - Ids to keep, by limit key. Fewer than the limit is valid
 * @param input.isConfirmed - The owner sent the selection, even if it names nothing
 * @param ports - Reads the limit the owner will hold after the change
 */
export async function resolveDowngradeSelection(
    input: DowngradeChange & { readonly selection: Selection; readonly isConfirmed?: boolean },
    ports: DowngradeSurplusPorts
): Promise<DowngradeSelection> {
    const { selection, isConfirmed = false, ...change } = input;
    const { vertical } = change;
    const listingKey = isPublicationVertical(vertical) ? PUBLICATION_LIMIT_KEYS[vertical] : null;
    const known: readonly string[] = [
        ...(listingKey ? [listingKey] : []),
        ...(vertical === VerticalEnum.ACCOMMODATION ? Object.values(UNIT_LIMIT_KEY_BY_FAMILY) : [])
    ];
    if (Object.keys(selection).some((key) => !known.includes(key)))
        return { kind: 'INVALID', details: { limitKey: null, reason: 'UNKNOWN_LIMIT_KEY' } };

    const surplus = await previewDowngradeSurplus(change, ports);
    const unitCaps = await readUnitCaps({ change, ports });
    if (Object.keys(selection).length > 0) {
        const details = await checkSelection({ change, selection, surplus, unitCaps });
        if (details) return { kind: 'INVALID', details };
    }

    const keptListings = listingKey ? (selection[listingKey] ?? []) : [];
    const selectedSurplus =
        keptListings.length > 0
            ? await previewDowngradeSurplus(
                  { ...change, keepListingIds: new Set(keptListings) },
                  ports
              )
            : surplus;
    const unitEntries = unitCaps.flatMap((cap) => toUnitEntry({ cap, selection }));
    const keysLeftOver: readonly string[] = [
        ...(selectedSurplus.applicable && selectedSurplus.surplusCount > 0
            ? [selectedSurplus.limitKey]
            : []),
        ...unitEntries.map(({ limitKey }) => limitKey)
    ];
    const choosableUnitKeys: readonly string[] = unitEntries
        .filter(({ targetLimit }) => targetLimit > 0)
        .map(({ limitKey }) => limitKey);
    const stored = keysLeftOver.flatMap((key): [string, string[]][] => {
        const ids = selection[key] ?? [];
        const isChoice = ids.length > 0 || (isConfirmed && choosableUnitKeys.includes(key));
        return isChoice ? [[key, [...ids]]] : [];
    });
    return {
        kind: 'VALID',
        surplus: selectedSurplus,
        ...(unitEntries.length > 0
            ? { surpluses: [...toListingEntry(selectedSurplus), ...unitEntries] }
            : {}),
        ...(stored.length > 0 ? { keepSelection: Object.fromEntries(stored) } : {})
    };
}

/** Reads the published units of each family. A family without any does not read its cap. */
export async function readUnitCaps({
    change,
    ports
}: {
    readonly change: DowngradeChange;
    readonly ports: DowngradeSurplusPorts;
}): Promise<readonly UnitCapFacts[]> {
    if (change.vertical !== VerticalEnum.ACCOMMODATION) return [];
    const units = await accommodationUnitModel.findUsingCap({ ownerId: change.userId });
    const caps: UnitCapFacts[] = [];
    for (const family of UNIT_FAMILIES) {
        const limitKey = UNIT_LIMIT_KEY_BY_FAMILY[family];
        const published = units.filter((unit) => unit.family === family);
        const limit =
            published.length > 0
                ? await ports.limitAfterPlanChange({ ...change, key: limitKey })
                : null;
        // A plan without the row covers no unit, unlike the listing cap.
        caps.push({ family, limitKey, published, targetLimit: limit ?? 0 });
    }
    return caps;
}

/** Looks for the first rule the selection breaks, one limit after the other. */
async function checkSelection({
    change,
    selection,
    surplus,
    unitCaps
}: {
    readonly change: DowngradeChange;
    readonly selection: Selection;
    readonly surplus: DowngradeSurplusPreview;
    readonly unitCaps: readonly UnitCapFacts[];
}): Promise<KeepSelectionRefusal | null> {
    const { vertical, userId } = change;
    if (!isPublicationVertical(vertical)) return null;
    const listings = await listingPublicationModel.listByOwner({
        tx: getDb(),
        vertical,
        ownerId: userId
    });
    const familyByListing = new Map<string, string>(listings.map(({ id, family }) => [id, family]));
    const units = await accommodationUnitModel.findByAccommodationIds({
        accommodationIds: listings.filter(({ family }) => family !== 'SINGLE').map(({ id }) => id)
    });
    const familyByUnit = new Map(
        units.map(({ id, accommodationId }) => [id, familyByListing.get(accommodationId) ?? ''])
    );
    const facts: readonly LimitFacts[] = [
        {
            limitKey: PUBLICATION_LIMIT_KEYS[vertical],
            family: 'SINGLE',
            targetLimit: surplus.applicable ? surplus.targetLimit : null,
            publishedIds: new Set(
                listings
                    .filter((row) => row.publicationStatus === PublicationStatusEnum.PUBLISHED)
                    .map(({ id }) => id)
            ),
            familyById: familyByListing
        },
        ...unitCaps.map(({ limitKey, family, targetLimit, published }) => ({
            limitKey,
            family,
            targetLimit,
            publishedIds: new Set(published.map(({ id }) => id)),
            familyById: familyByUnit
        }))
    ];
    for (const fact of facts) {
        const reason = findRefusal({ ids: selection[fact.limitKey] ?? [], fact });
        if (reason) return { limitKey: fact.limitKey, reason };
    }
    return null;
}

/** The first rule a choice breaks under one limit, or `null`. */
function findRefusal({
    ids,
    fact
}: {
    readonly ids: readonly string[];
    readonly fact: LimitFacts;
}): KeepSelectionRefusalReason | null {
    if (new Set(ids).size < ids.length) return 'REPEATED';
    for (const id of ids) {
        const family = fact.familyById.get(id);
        if (family === undefined) return 'NOT_FOUND';
        if (family !== fact.family) return 'WRONG_FAMILY';
        if (!fact.publishedIds.has(id)) return 'NOT_PUBLISHED';
    }
    return fact.targetLimit !== null && ids.length > fact.targetLimit ? 'OVER_LIMIT' : null;
}

/** The units of a family left over, by the order the publication rules apply on the date. */
function toUnitEntry({
    cap: { limitKey, published, targetLimit },
    selection
}: {
    readonly cap: UnitCapFacts;
    readonly selection: Selection;
}): readonly DowngradeSurplusEntry[] {
    const { stored } = allocateUnitSlots({
        units: published.map((unit) => ({ ...unit, status: 'PUBLISHED' as const })),
        slots: targetLimit,
        keep: new Set(selection[limitKey] ?? [])
    });
    if (stored.length === 0) return [];
    return [
        {
            limitKey,
            targetLimit,
            publishedCount: published.length,
            surplusCount: stored.length,
            willLower: stored.map(({ id }) => ({ id })),
            criterion: 'OLDEST_PUBLISHED_STAY'
        }
    ];
}

/** The common listings left over, in the shape of the list. Only accommodations have units. */
function toListingEntry(surplus: DowngradeSurplusPreview): readonly DowngradeSurplusEntry[] {
    if (!surplus.applicable || surplus.surplusCount === 0 || surplus.targetLimit === null)
        return [];
    return [
        {
            limitKey: LimitKeyEnum.MAX_ACCOMMODATIONS,
            targetLimit: surplus.targetLimit,
            publishedCount: surplus.publishedCount,
            surplusCount: surplus.surplusCount,
            willLower: [...surplus.willLower],
            criterion: surplus.criterion
        }
    ];
}
