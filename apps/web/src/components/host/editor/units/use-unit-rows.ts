/**
 * @file use-unit-rows.ts
 * @description The changes the owner of a complex or hotel makes on the units of a group: their
 * names, the repairs, what is shown, and adding or deleting them (HOS-55).
 */

import type { OwnerUnit, UnitFutureOccupancyDetails } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { publishApi } from '@/lib/api/endpoints-protected';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { loadUnpublishNotes } from './load-unpublish-notes';
import {
    describeUnitRefusal,
    readFutureOccupancy,
    readListingStatus,
    readPlanMaximum,
    readRefusalCode
} from './unit-refusal-text';
import type { UnitWords } from './unit-words';
import { mayHaveHappened, mayStillHappen } from './unit-write-outcome';
import {
    listUnits,
    type PendingUnitChange,
    type UseUnitListOptions,
    useUnitList
} from './use-unit-list';

const ROOT = 'accommodation-units.editor.units';

/** The change that leaves the listing empty. */
export type LastShownAction = 'hide' | 'repair' | 'delete';

/** The offer to take the listing down instead. */
export interface UnpublishOffer {
    readonly action: LastShownAction;
    /** What to know before accepting it. */
    readonly notes: readonly string[];
}

/** A publication the plan has no room for. */
export interface PlanLimitHit {
    readonly unit: OwnerUnit;
    readonly max: number;
    readonly details: unknown;
    /** The published units of the listing: hiding one makes room. */
    readonly published: readonly OwnerUnit[];
}

/** A deletion being asked. */
export interface UnitDeletion {
    readonly unit: OwnerUnit;
    /** The taken dates the owner sees, with their proof. */
    readonly occupancy: UnitFutureOccupancyDetails | null;
    /** The dates are not the ones that were shown before. */
    readonly hasChanged: boolean;
    readonly error: string | null;
}

/** Options of {@link useUnitRows}. */
export interface UseUnitRowsOptions extends UseUnitListOptions {
    readonly locale: SupportedLocale;
    readonly words: UnitWords;
    readonly t: TranslationFn;
    /** The last unit was deleted, and the group with it. */
    readonly onGroupDeleted: (message: string) => void;
    /** Gives the focus to what matches this selector once the change is drawn. */
    readonly focusOn: (selector: string) => void;
}

/** Whether two answers show the same taken dates. */
function isSameOccupancy(a: UnitFutureOccupancyDetails, b: UnitFutureOccupancyDetails): boolean {
    return a.total === b.total && JSON.stringify(a.ranges) === JSON.stringify(b.ranges);
}

/**
 * Keeps the units of a group.
 *
 * @param options - See {@link UseUnitRowsOptions}.
 */
export function useUnitRows({
    locale,
    accommodationId,
    groupId,
    initialUnits,
    initialPublicationStatus,
    words,
    t,
    onGroupDeleted,
    focusOn
}: UseUnitRowsOptions) {
    const list = useUnitList({
        accommodationId,
        groupId,
        initialUnits,
        initialPublicationStatus
    });
    const { units, setUnits, publicationStatus, setPublicationStatus, setUnconfirmed } = list;
    const { show, reload, settle, readPublicationStatus } = list;
    const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
    const [nameErrors, setNameErrors] = useState<Readonly<Record<string, string>>>({});
    const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
    const [addError, setAddError] = useState<string | null>(null);
    const [limit, setLimit] = useState<PlanLimitHit | null>(null);
    const [unpublishOffer, setUnpublishOffer] = useState<UnpublishOffer | null>(null);
    const [deletion, setDeletion] = useState<UnitDeletion | null>(null);
    const latestDrafts = useRef(drafts);
    useEffect(() => {
        latestDrafts.current = drafts;
    }, [drafts]);

    const succeed = (message: string): void => {
        addToast({ type: 'success', message });
    };
    const without = (
        texts: Readonly<Record<string, string>>,
        unitId: string
    ): Readonly<Record<string, string>> =>
        Object.fromEntries(Object.entries(texts).filter(([id]) => id !== unitId));

    /** Makes one change, once the error of the one before is off the screen. */
    function run(change: PendingUnitChange, work: () => Promise<void>): Promise<void> {
        return list.run(change, () => {
            const { unitId } = change;
            setAddError(null);
            if (unitId) setErrors((current) => without(current, unitId));
            return work();
        });
    }

    function refuse({
        unitId,
        error
    }: {
        readonly unitId: string;
        readonly error: ApiError;
    }): void {
        const message = describeUnitRefusal({
            error,
            words,
            fallback: t(`${ROOT}.error.save`),
            locale,
            t
        });
        setErrors((current) => ({ ...current, [unitId]: message }));
    }

    async function offerUnpublish(action: LastShownAction): Promise<void> {
        const notes = await loadUnpublishNotes({ accommodationId, locale });
        setDeletion(null);
        setUnpublishOffer({ action, notes });
    }

    const doubt = (): void => setUnconfirmed(t(`${ROOT}.error.unconfirmed`));

    function typeName({ unit, name }: { readonly unit: OwnerUnit; readonly name: string }): void {
        setNameErrors((current) => without(current, unit.id));
        setDrafts((current) =>
            name === unit.name ? without(current, unit.id) : { ...current, [unit.id]: name }
        );
    }

    function resetName(unit: OwnerUnit): void {
        typeName({ unit, name: unit.name });
        focusOn(`[data-unit-name="${unit.id}"]`);
    }

    async function saveName(unit: OwnerUnit): Promise<void> {
        const typed = drafts[unit.id];
        if (typed === undefined) return;
        const name = typed.trim();
        const field = `[data-unit-name="${unit.id}"]`;
        if (!name) {
            setNameErrors((current) => ({ ...current, [unit.id]: t(`${ROOT}.error.emptyName`) }));
            focusOn(field);
            return;
        }
        if (name === unit.name) {
            setDrafts((current) => without(current, unit.id));
            focusOn(field);
            return;
        }
        await run({ kind: 'name', unitId: unit.id }, async () => {
            const result = await unitsApi.updateUnit({
                accommodationId,
                unitId: unit.id,
                changes: { name }
            });
            if (result.ok) {
                const saved = result.data;
                setUnits((current) => current.map((one) => (one.id === unit.id ? saved : one)));
            } else {
                const outcome = await settle({
                    error: result.error,
                    wasMade: (now) => now.some((one) => one.id === unit.id && one.name === name)
                });
                if (outcome === 'unknown') return doubt();
                if (outcome === 'refused') {
                    const message = describeUnitRefusal({
                        error: result.error,
                        words,
                        fallback: t(`${ROOT}.error.save`),
                        locale,
                        t
                    });
                    setNameErrors((current) => ({ ...current, [unit.id]: message }));
                    focusOn(field);
                    return;
                }
            }
            // What was typed while saving stays, to be saved next.
            if (latestDrafts.current[unit.id] === typed) {
                setDrafts((current) => without(current, unit.id));
            }
            succeed(t(`${ROOT}.nameSaved`));
            focusOn(field);
        });
    }

    function setRepair(unit: OwnerUnit, outOfService: boolean): Promise<void> {
        return run({ kind: 'repair', unitId: unit.id }, async () => {
            const result = await unitsApi.updateUnit({
                accommodationId,
                unitId: unit.id,
                changes: { outOfService }
            });
            if (result.ok) {
                const saved = result.data;
                setUnits((current) => current.map((one) => (one.id === unit.id ? saved : one)));
            } else {
                const { error } = result;
                if (readRefusalCode(error) === 'LAST_OPERATIVE_UNIT') {
                    return offerUnpublish('repair');
                }
                const outcome = await settle({
                    error,
                    wasMade: (now) =>
                        now.some((one) => one.id === unit.id && one.outOfService === outOfService)
                });
                if (outcome === 'unknown') return doubt();
                if (outcome === 'refused') return refuse({ unitId: unit.id, error });
            }
            succeed(
                t(`${ROOT}.${outOfService ? 'repairOn' : 'repairOff'}`, undefined, {
                    name: unit.name
                })
            );
            // A unit that works again can bring back a listing that had none to show.
            if (!outOfService && publicationStatus !== 'PUBLISHED') {
                setPublicationStatus((await readPublicationStatus()) ?? publicationStatus);
            }
        });
    }

    /** Publishes a unit. With `instead`, it hides that one in the same request. */
    function publish(unit: OwnerUnit, instead?: OwnerUnit): Promise<void> {
        return run({ kind: 'visibility', unitId: unit.id }, async () => {
            const result = await unitsApi.setVisibility({
                accommodationId,
                publish: [unit.id],
                hide: instead ? [instead.id] : []
            });
            if (result.ok) {
                show(result.data.groups);
            } else {
                const { error } = result;
                const max = readPlanMaximum({ error });
                if (max !== null) {
                    // The one to hide can be of another group.
                    const groups = max > 0 ? await reload() : null;
                    const published = listUnits(groups ?? []).filter(
                        ({ id, status }) => id !== unit.id && status === 'PUBLISHED'
                    );
                    return setLimit({ unit, max, details: error.details, published });
                }
                const outcome = await settle({
                    error,
                    wasMade: (now) =>
                        now.some(({ id, status }) => id === unit.id && status === 'PUBLISHED') &&
                        !now.some(({ id, status }) => id === instead?.id && status === 'PUBLISHED')
                });
                if (outcome !== 'made') setLimit(null);
                if (outcome === 'unknown') return doubt();
                if (outcome === 'refused') {
                    const status = readListingStatus({ error });
                    if (status) setPublicationStatus(status);
                    return refuse({ unitId: unit.id, error });
                }
            }
            setLimit(null);
            const { name } = unit;
            if (instead) {
                return succeed(t(`${ROOT}.swapped`, undefined, { name, other: instead.name }));
            }
            succeed(
                t(
                    unit.outOfService
                        ? `${ROOT}.publishedInRepair.${words.gender}`
                        : `${ROOT}.shown`,
                    undefined,
                    { name }
                )
            );
        });
    }

    function hide(unit: OwnerUnit): Promise<void> {
        return run({ kind: 'visibility', unitId: unit.id }, async () => {
            const result = await unitsApi.setVisibility({ accommodationId, hide: [unit.id] });
            if (result.ok) {
                show(result.data.groups);
            } else {
                const { error } = result;
                if (readRefusalCode(error) === 'LAST_OPERATIVE_UNIT') return offerUnpublish('hide');
                const outcome = await settle({
                    error,
                    wasMade: (now) =>
                        now.some(({ id, status }) => id === unit.id && status !== 'PUBLISHED')
                });
                if (outcome === 'unknown') return doubt();
                if (outcome === 'refused') return refuse({ unitId: unit.id, error });
            }
            succeed(t(`${ROOT}.hidden`, undefined, { name: unit.name }));
        });
    }

    function add(): Promise<void> {
        const known = new Set(units.map(({ id }) => id));
        const tellAdded = (added: OwnerUnit): void => {
            succeed(t(`${ROOT}.added`, undefined, { name: added.name }));
            focusOn(`[data-unit-name="${added.id}"]`);
        };
        return run({ kind: 'add' }, async () => {
            const result = await unitsApi.addUnits({ accommodationId, groupId, count: 1 });
            if (result.ok) {
                const { units: added } = result.data;
                setUnits((current) => [...current, ...added]);
                if (added[0]) tellAdded(added[0]);
                return;
            }
            const { error } = result;
            const isUnheard = mayHaveHappened(error);
            const groups = isUnheard || error.status === 404 ? await reload() : null;
            const found = groups
                ?.find(({ id }) => id === groupId)
                ?.units.find(({ id }) => !known.has(id));
            if (isUnheard && found) return tellAdded(found);
            // Sent again, it could add two: the owner looks at the list first.
            if (isUnheard && (!groups || mayStillHappen(error))) {
                return setUnconfirmed(t(`${ROOT}.error.unconfirmedAdd.${words.gender}`));
            }
            setAddError(
                describeUnitRefusal({
                    error,
                    words,
                    fallback: t(`${ROOT}.error.add.${words.gender}`),
                    locale,
                    t
                })
            );
        });
    }

    /** Deletes the unit of the dialog. The proof travels only after its dates were shown. */
    function confirmDeletion(): Promise<void> {
        if (!deletion) return Promise.resolve();
        const { unit, occupancy } = deletion;
        const index = units.findIndex(({ id }) => id === unit.id);
        return run({ kind: 'delete', unitId: unit.id }, async () => {
            const result = await unitsApi.deleteUnit({
                accommodationId,
                unitId: unit.id,
                occupancyToken: occupancy?.occupancyToken
            });
            let left = units.filter(({ id }) => id !== unit.id);
            if (!result.ok) {
                const { error } = result;
                if (readRefusalCode(error) === 'LAST_OPERATIVE_UNIT') {
                    return offerUnpublish('delete');
                }
                const dates = readFutureOccupancy({ error });
                if (dates) {
                    return setDeletion({
                        unit,
                        occupancy: dates,
                        hasChanged: occupancy !== null && !isSameOccupancy(occupancy, dates),
                        error: null
                    });
                }
                const isUnheard = mayHaveHappened(error);
                const groups = isUnheard || error.status === 404 ? await reload() : null;
                if (!groups || listUnits(groups).some(({ id }) => id === unit.id)) {
                    const isInDoubt = isUnheard && (!groups || mayStillHappen(error));
                    return setDeletion({
                        ...deletion,
                        error: isInDoubt
                            ? t(`${ROOT}.delete.unconfirmed`)
                            : describeUnitRefusal({
                                  error,
                                  words,
                                  fallback: t(`${ROOT}.delete.error`),
                                  locale,
                                  t
                              })
                    });
                }
                left = [...(groups.find(({ id }) => id === groupId)?.units ?? [])];
            }
            const { name } = unit;
            setDeletion(null);
            if (left.length === 0) {
                onGroupDeleted(t(`${ROOT}.delete.doneGroup`, undefined, { name }));
                // The page is leaving: nothing else can be changed here.
                return new Promise<void>(() => {});
            }
            setUnits(left);
            setDrafts((current) => without(current, unit.id));
            setNameErrors((current) => without(current, unit.id));
            succeed(t(`${ROOT}.delete.done`, undefined, { name }));
            const next = left[Math.min(index, left.length - 1)];
            if (next) focusOn(`[data-unit="${next.id}"]`);
        });
    }

    /** Takes the listing down. It throws when it could not, for the dialog to say so. */
    async function unpublishListing(): Promise<void> {
        const result = await publishApi.unpublish({
            vertical: 'accommodation',
            id: accommodationId
        });
        const status = await readPublicationStatus();
        // Without an answer, or when another tab did it first, the listing itself tells.
        if (!result.ok && (status === null || status === 'PUBLISHED')) {
            throw new Error('the listing is still published');
        }
        setPublicationStatus(status ?? 'DRAFT');
        setUnpublishOffer(null);
        succeed(t(`${ROOT}.last.done`));
    }

    function refresh(): Promise<void> {
        return run({ kind: 'refresh' }, async () => {
            if (await reload()) setUnconfirmed(null);
            else addToast({ type: 'error', message: t(`${ROOT}.error.refresh`) });
        });
    }

    return {
        units,
        publicationStatus,
        drafts,
        nameErrors,
        errors,
        addError,
        pending: list.pending,
        unconfirmed: list.unconfirmed,
        isGone: list.isGone,
        limit,
        unpublishOffer,
        deletion,
        typeName,
        resetName,
        saveName,
        setRepair,
        publish,
        hide,
        add,
        refresh,
        confirmDeletion,
        unpublishListing,
        askDeletion: (unit: OwnerUnit) => {
            if (!list.isFree()) return;
            setDeletion({ unit, occupancy: null, hasChanged: false, error: null });
        },
        cancelDeletion: () => setDeletion(null),
        closeLimit: () => setLimit(null),
        closeUnpublishOffer: () => setUnpublishOffer(null)
    };
}

/** What {@link useUnitRows} gives to the card. */
export type UnitRowsState = ReturnType<typeof useUnitRows>;
