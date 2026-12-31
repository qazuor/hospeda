/**
 * What an owner can choose to keep published when a plan change leaves units or common listings over
 * (HOS-55): the lists the screen shows, and what a queued change leaves over. Reads only.
 */
import {
    accommodationUnitModel,
    and,
    eq,
    getDb,
    listingNoticesModel,
    subscriptions
} from '@repo/db';
import {
    type DowngradeSurplusEntry,
    LimitKeyEnum,
    type PlanChangeListingChoice,
    type PlanChangeUnitChoice,
    VerticalEnum
} from '@repo/schemas';
import { allocateUnitSlots } from '@repo/verticals';
import { readUnitCaps, resolveDowngradeSelection } from './downgrade-selection.js';
import {
    type DowngradeSurplusPorts,
    previewDowngradeSurplus
} from './downgrade-surplus-preview.js';
import { readScheduledPlanChange } from './request-plan-change-support.js';

/** The change the units are counted for. */
interface UnitChange {
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly targetPlanVersionId: string;
    readonly effectiveAt: Date;
}

/**
 * Lists, per family with units left over, every published unit in the order
 * `allocateUnitSlots` keeps them when the owner chooses nothing. A family the target plan does
 * not cover at all has nothing to choose and is left out.
 *
 * @param input.stored - The choice of a queued change; only what still holds comes back
 * @param ports - Reads the limit the owner will hold after the change
 */
export async function readDowngradeUnitChoices(
    input: UnitChange & { readonly stored: Readonly<Record<string, readonly string[]>> | null },
    ports: DowngradeSurplusPorts
): Promise<PlanChangeUnitChoice[]> {
    const { stored, ...change } = input;
    const over = (await readUnitCaps({ change, ports })).filter(
        ({ published, targetLimit }) => targetLimit > 0 && published.length > targetLimit
    );
    if (over.length === 0) return [];
    const listings = await listingNoticesModel.readOwnerListingNotices({
        vertical: VerticalEnum.ACCOMMODATION,
        ownerId: change.userId
    });
    const listingById = new Map(listings.map((listing) => [listing.id, listing]));
    const units = await accommodationUnitModel.findByAccommodationIds({
        accommodationIds: listings.filter(({ family }) => family !== 'SINGLE').map(({ id }) => id)
    });
    const unitById = new Map(units.map((unit) => [unit.id, unit]));

    return over.map(({ limitKey, targetLimit, published }) => {
        const ordered = allocateUnitSlots({
            units: published.map((unit) => ({ ...unit, status: 'PUBLISHED' as const })),
            slots: published.length
        }).published;
        const items = ordered.flatMap(({ id }) => {
            const unit = unitById.get(id);
            const listing = unit && listingById.get(unit.accommodationId);
            return unit && listing?.unitNoun
                ? [{ id, name: unit.name, listingName: listing.name, unitNoun: listing.unitNoun }]
                : [];
        });
        const kept = new Set(stored?.[limitKey] ?? []);
        return {
            limitKey:
                limitKey === LimitKeyEnum.MAX_COMPLEX_UNITS
                    ? LimitKeyEnum.MAX_COMPLEX_UNITS
                    : LimitKeyEnum.MAX_HOTEL_ROOMS,
            targetLimit,
            units: items,
            selected: items.flatMap(({ id }) => (kept.has(id) ? [id] : [])).slice(0, targetLimit)
        };
    });
}

/**
 * Lists every published common listing when the target plan holds fewer, oldest first: the order in
 * which they stay when the owner chooses nothing.
 *
 * @param input.stored - The choice sent with a checkout still pending; only what still holds comes back
 * @param ports - Reads the limit the owner will hold after the change
 * @returns The list and its cap, or `null` when there is nothing to choose
 */
export async function readDowngradeListingChoice(
    input: UnitChange & { readonly stored: Readonly<Record<string, readonly string[]>> | null },
    ports: DowngradeSurplusPorts
): Promise<PlanChangeListingChoice | null> {
    const { stored, ...change } = input;
    const surplus = await previewDowngradeSurplus(change, ports);
    if (!surplus.applicable || surplus.surplusCount === 0 || !surplus.targetLimit) return null;
    const { targetLimit } = surplus;
    // Under a cap of 0 every published listing goes down, the newest first: the whole order.
    const all = await previewDowngradeSurplus(change, { limitAfterPlanChange: async () => 0 });
    const listings = await listingNoticesModel.readOwnerListingNotices({
        vertical: VerticalEnum.ACCOMMODATION,
        ownerId: change.userId
    });
    const nameById = new Map(listings.map(({ id, name }) => [id, name]));
    const oldestFirst = all.applicable ? [...all.willLower].reverse() : [];
    const items = oldestFirst.flatMap(({ id }) => {
        const name = nameById.get(id);
        return name === undefined ? [] : [{ id, name }];
    });
    const kept = new Set(stored?.[LimitKeyEnum.MAX_ACCOMMODATIONS] ?? []);
    return {
        limitKey: LimitKeyEnum.MAX_ACCOMMODATIONS,
        targetLimit,
        units: items,
        selected: items.flatMap(({ id }) => (kept.has(id) ? [id] : [])).slice(0, targetLimit)
    };
}

/**
 * What the change queued on an accommodation subscription leaves over in units, when there is
 * something to choose.
 *
 * @returns The queued billing option and the unit limits with a surplus, or `null`
 */
export async function readQueuedUnitSurplus(
    input: { readonly userId: string; readonly subscriptionId: string },
    ports: DowngradeSurplusPorts
): Promise<{
    readonly billingOptionId: string;
    readonly surpluses: DowngradeSurplusEntry[];
} | null> {
    // An owner of common listings has no unit: nothing else is read.
    const units = await accommodationUnitModel.findUsingCap({ ownerId: input.userId });
    if (units.length === 0) return null;
    const queued = await readScheduledPlanChange({ subscriptionId: input.subscriptionId });
    if (!queued?.targetBillingOptionId) return null;
    const selection = await resolveDowngradeSelection(
        {
            userId: input.userId,
            vertical: VerticalEnum.ACCOMMODATION,
            targetPlanVersionId: queued.targetPlanVersionId,
            effectiveAt: queued.effectiveAt,
            selection: {}
        },
        ports
    );
    if (selection.kind !== 'VALID') return null;
    const surpluses = (selection.surpluses ?? []).filter(
        (entry) => entry.limitKey !== LimitKeyEnum.MAX_ACCOMMODATIONS && entry.targetLimit > 0
    );
    return surpluses.length > 0
        ? { billingOptionId: queued.targetBillingOptionId, surpluses }
        : null;
}

/**
 * The choice stored on the successor that still waits for its authorization, if there is one: a
 * change of cycle keeps it there instead of on a queued row.
 */
export async function readPendingSuccessorKeepSelection({
    subscriptionId
}: {
    readonly subscriptionId: string;
}): Promise<Record<string, string[]> | null> {
    const [row] = await getDb()
        .select({ keepSelection: subscriptions.keepSelection })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.succeedsId, subscriptionId),
                eq(subscriptions.status, 'PENDING_AUTHORIZATION')
            )
        )
        .limit(1);
    return row?.keepSelection ?? null;
}
