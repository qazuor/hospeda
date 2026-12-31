/**
 * @file use-unit-deletion.ts
 * @description Deleting a unit of a group, one confirmation at a time (HOS-55). Nothing the owner
 * was not told is deleted: neither its taken dates nor the group that goes with the last one.
 */

import {
    LAST_UNIT_OF_GROUP_REASON,
    type OwnerUnit,
    type UnitFutureOccupancyDetails
} from '@repo/schemas';
import { useState } from 'react';
import { unitsApi } from '@/lib/api/unit-endpoints';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { describeUnitRefusal, readFutureOccupancy, readRefusalCode } from './unit-refusal-text';
import type { UnitWords } from './unit-words';
import { mayHaveHappened, mayStillHappen } from './unit-write-outcome';
import { listUnits, type UnitListState } from './use-unit-list';

const ROOT = 'accommodation-units.editor.units.delete';

/** A deletion being asked. */
export interface UnitDeletion {
    readonly unit: OwnerUnit;
    /** The dialog says that the group goes too. */
    readonly isLastOfGroup: boolean;
    /** The taken dates the owner sees, with their proof. */
    readonly occupancy: UnitFutureOccupancyDetails | null;
    /** The dates are not the ones that were shown before. */
    readonly hasChanged: boolean;
    readonly error: string | null;
}

/** Options of {@link useUnitDeletion}. */
export interface UseUnitDeletionOptions {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly groupId: string;
    readonly words: UnitWords;
    readonly t: TranslationFn;
    readonly list: UnitListState;
    /** Makes one change at a time. */
    readonly run: UnitListState['run'];
    /** It is the last one the listing shows: the listing has to come down first. */
    readonly onLastShown: (unit: OwnerUnit) => Promise<void>;
    /** The unit is not there any more, and its group is. */
    readonly onDeleted: (unit: OwnerUnit) => void;
    /** The last unit was deleted, and the group with it. */
    readonly onGroupDeleted: (message: string) => void;
    /** Gives the focus to what matches this selector once the change is drawn. */
    readonly focusOn: (selector: string) => void;
}

/**
 * Keeps the deletion the owner is asked about.
 *
 * @param options - See {@link UseUnitDeletionOptions}.
 */
export function useUnitDeletion({
    locale,
    accommodationId,
    groupId,
    words,
    t,
    list: { units, setUnits, reload, isFree },
    run,
    onLastShown,
    onDeleted,
    onGroupDeleted,
    focusOn
}: UseUnitDeletionOptions) {
    const [deletion, setDeletion] = useState<UnitDeletion | null>(null);

    /** The units of the group as the server has them. `null` when they cannot be read. */
    async function readGroup(): Promise<readonly OwnerUnit[] | null> {
        const groups = await reload();
        if (!groups) return null;
        return listUnits(groups.filter(({ id }) => id === groupId));
    }

    /** Tells that the unit is not there any more. */
    function finish({
        unit,
        left
    }: {
        readonly unit: OwnerUnit;
        readonly left: readonly OwnerUnit[];
    }): Promise<void> | undefined {
        const { name } = unit;
        setDeletion(null);
        if (left.length === 0) {
            onGroupDeleted(t(`${ROOT}.doneGroup`, undefined, { name }));
            // The page is leaving: nothing else can be changed here.
            return new Promise<void>(() => {});
        }
        const index = units.findIndex(({ id }) => id === unit.id);
        setUnits(left);
        onDeleted(unit);
        addToast({ type: 'success', message: t(`${ROOT}.done`, undefined, { name }) });
        const next = left[Math.min(index, left.length - 1)];
        if (next) focusOn(`[data-unit="${next.id}"]`);
        return undefined;
    }

    /**
     * Deletes the unit of the dialog. The proof travels only after its dates were shown, and the
     * group goes only when the dialog said so.
     */
    function confirmDeletion(): Promise<void> {
        if (!deletion) return Promise.resolve();
        const { unit, occupancy, isLastOfGroup } = deletion;
        const askAboutGroup = (): void =>
            setDeletion({ ...deletion, isLastOfGroup: true, hasChanged: false, error: null });
        return run({ kind: 'delete', unitId: unit.id }, async () => {
            // Another tab may have deleted the others since the dialog was opened.
            const current = await readGroup();
            if (!current) return setDeletion({ ...deletion, error: t(`${ROOT}.unread`) });
            const left = current.filter(({ id }) => id !== unit.id);
            if (left.length === current.length) return finish({ unit, left });
            if (left.length === 0 && !isLastOfGroup) return askAboutGroup();

            const result = await unitsApi.deleteUnit({
                accommodationId,
                unitId: unit.id,
                occupancyToken: occupancy?.occupancyToken,
                keepGroup: !isLastOfGroup
            });
            if (result.ok) return finish({ unit, left });

            const { error } = result;
            const code = readRefusalCode(error);
            if (code === 'LAST_OPERATIVE_UNIT') return onLastShown(unit);
            if (code === LAST_UNIT_OF_GROUP_REASON) {
                await reload();
                return askAboutGroup();
            }
            const dates = readFutureOccupancy({ error });
            if (dates) {
                return setDeletion({
                    unit,
                    isLastOfGroup,
                    occupancy: dates,
                    hasChanged:
                        occupancy !== null && occupancy.occupancyToken !== dates.occupancyToken,
                    error: null
                });
            }
            const isUnheard = mayHaveHappened(error);
            const after = isUnheard || error.status === 404 ? await readGroup() : null;
            if (after && !after.some(({ id }) => id === unit.id)) {
                return finish({ unit, left: after });
            }
            const isInDoubt = isUnheard && (!after || mayStillHappen(error));
            setDeletion({
                ...deletion,
                error: isInDoubt
                    ? t(`${ROOT}.unconfirmed`)
                    : describeUnitRefusal({
                          error,
                          words,
                          fallback: t(`${ROOT}.error`),
                          locale,
                          t
                      })
            });
        });
    }

    return {
        deletion,
        confirmDeletion,
        askDeletion: (unit: OwnerUnit): void => {
            if (!isFree()) return;
            setDeletion({
                unit,
                isLastOfGroup: units.length === 1,
                occupancy: null,
                hasChanged: false,
                error: null
            });
        },
        cancelDeletion: (): void => setDeletion(null)
    };
}
