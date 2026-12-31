/**
 * @file keep-units.ts
 * @description The owner's choice of the units that stay published after a downgrade (HOS-55).
 * The list, its order and its cap come from the server; this only keeps what was ticked.
 */

import type { PlanChangeUnitChoice } from '@repo/schemas';
import { useCallback, useState } from 'react';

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
    readonly choices: readonly PlanChangeUnitChoice[];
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
    readonly choices: readonly PlanChangeUnitChoice[];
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
    /** Bumped to read the lists again. */
    readonly version: number;
    readonly change: (input: { readonly limitKey: string; readonly ids: string[] }) => void;
    /** The lists of the option on screen arrived. */
    readonly receive: (list: KeepUnitsList) => void;
    /** Another option was picked: its lists are not read yet. */
    readonly reset: () => void;
    /** The server refused the choice: read the lists again, keeping what still holds. */
    readonly reload: () => void;
}

/** Holds the choice of units across reads of the list. */
export function useKeepUnits(): KeepUnits {
    const [selection, setSelection] = useState<KeepUnitSelection>({});
    const [list, setList] = useState<KeepUnitsList | null>(null);
    const [isRead, setIsRead] = useState(false);
    const [version, setVersion] = useState(0);

    const change = useCallback(
        ({ limitKey, ids }: { readonly limitKey: string; readonly ids: string[] }) => {
            setSelection((current) => ({ ...current, [limitKey]: ids }));
        },
        []
    );
    const receive = useCallback((next: KeepUnitsList) => {
        setSelection((current) => reconcileKeepUnits({ current, choices: next.choices }));
        setList(next.choices.length > 0 ? next : null);
        setIsRead(true);
    }, []);
    const reset = useCallback(() => {
        setList(null);
        setIsRead(false);
    }, []);
    const reload = useCallback(() => {
        reset();
        setVersion((current) => current + 1);
    }, [reset]);

    return { selection, list, isRead, version, change, receive, reset, reload };
}
