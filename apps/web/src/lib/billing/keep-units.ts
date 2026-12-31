/**
 * @file keep-units.ts
 * @description The owner's choice of the units, or common listings, that stay published after a plan
 * change (HOS-55).
 * The list, its order and its cap come from the server; this only keeps what was ticked.
 */

import type {
    AccommodationFamily,
    PlanChangeListingChoice,
    PlanChangeUnitChoice
} from '@repo/schemas';
import { useCallback, useState } from 'react';
import type { UnitUsage } from '@/lib/billing/unit-usage';

/** One list to choose from: the units of a family, or the common listings. */
export type KeepChoice = PlanChangeUnitChoice | PlanChangeListingChoice;

/** Ids to keep, by limit key: the shape the plan-change request takes. */
export type KeepUnitSelection = Readonly<Record<string, readonly string[]>>;

/**
 * Carries a choice over to a list just read: ids that still are there, up to the cap. A limit
 * the owner had not touched starts with the stored choice.
 *
 * @param input.current - What was ticked so far
 * @param input.choices - The lists just read
 * @returns One entry per list; anything outside them is dropped
 */
export function reconcileKeepUnits({
    current,
    choices
}: {
    readonly current: KeepUnitSelection;
    readonly choices: readonly KeepChoice[];
}): KeepUnitSelection {
    return Object.fromEntries(
        choices.map(({ limitKey, targetLimit, units, selected }) => {
            const known = new Set(units.map(({ id }) => id));
            const ids = (current[limitKey] ?? selected).filter((id) => known.has(id));
            return [limitKey, ids.slice(0, targetLimit)];
        })
    );
}

/** The lists of one plan change, with the date it applies. */
export interface KeepUnitsList {
    readonly choices: readonly KeepChoice[];
    /** When the change applies; `null` when it applies as soon as the payment is authorized. */
    readonly effectiveAt: string | null;
}

/** The state of the choice, for a screen that offers a plan change. */
export interface KeepUnits {
    /** Sent as `keepSelection`; `{}` when nothing was chosen. */
    readonly selection: KeepUnitSelection;
    /** What to show for the option on screen; `null` when there is nothing to choose. */
    readonly list: KeepUnitsList | null;
    /** `true` once the lists of the option on screen were read, even if there are none. */
    readonly isRead: boolean;
    /** `true` when they could not be read: what was ticked is kept. */
    readonly hasFailed: boolean;
    /** Bumped to read the lists again. */
    readonly version: number;
    readonly change: (input: { readonly limitKey: string; readonly ids: string[] }) => void;
    /** The lists of the option on screen arrived; `null` when the read failed. */
    readonly receive: (list: KeepUnitsList | null) => void;
    /** Another option was picked: its lists are not read yet. */
    readonly reset: () => void;
    /** The server refused the choice: read the lists again, keeping what still holds. */
    readonly reload: () => void;
    /** A screen opening again: what was ticked and never saved is dropped. */
    readonly clear: () => void;
}

/**
 * Whether the owner may have units or common listings to choose between, so that confirming must wait
 * for the list. From a common plan (or one unknown) to one for complexes or hotels it always waits.
 * When the usage could not be read, the family of the plan they hold decides: only a plan known to
 * be for common listings does not wait. An older version the catalog no longer sells is unknown
 * (`undefined`), so it waits.
 */
export function hasUnitsAtStake({
    isAccommodation,
    usage,
    currentFamily,
    isTargetForUnits
}: {
    readonly isAccommodation: boolean;
    readonly usage: UnitUsage | null;
    readonly currentFamily: AccommodationFamily | undefined;
    /** The plan asked for is for complexes or hotels: it may hold fewer common listings. */
    readonly isTargetForUnits: boolean;
}): boolean {
    if (!isAccommodation) return false;
    if (isTargetForUnits && (currentFamily ?? 'SINGLE') === 'SINGLE') return true;
    return usage ? usage.families.length > 0 : currentFamily !== 'SINGLE';
}

/** Holds the choice of units across reads of the list. */
export function useKeepUnits(): KeepUnits {
    const [selection, setSelection] = useState<KeepUnitSelection>({});
    const [list, setList] = useState<KeepUnitsList | null>(null);
    const [isRead, setIsRead] = useState(false);
    const [hasFailed, setHasFailed] = useState(false);
    const [version, setVersion] = useState(0);

    const change = useCallback(
        ({ limitKey, ids }: { readonly limitKey: string; readonly ids: string[] }) => {
            setSelection((current) => ({ ...current, [limitKey]: ids }));
        },
        []
    );
    const receive = useCallback((next: KeepUnitsList | null) => {
        if (!next) {
            setHasFailed(true);
            return;
        }
        setSelection((current) => reconcileKeepUnits({ current, choices: next.choices }));
        setList(next.choices.length > 0 ? next : null);
        setIsRead(true);
    }, []);
    const reset = useCallback(() => {
        setList(null);
        setIsRead(false);
        setHasFailed(false);
    }, []);
    const clear = useCallback(() => {
        setSelection({});
        reset();
    }, [reset]);
    const reload = useCallback(() => {
        reset();
        setVersion((current) => current + 1);
    }, [reset]);

    return { selection, list, isRead, hasFailed, version, change, receive, reset, reload, clear };
}
