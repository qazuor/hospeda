/**
 * @file use-unit-group-form.ts
 * @description The state of the form of a unit group: what is typed, what is saved and how it is
 * sent (HOS-55).
 */

import type { AccommodationFamily, OwnerListedUnitGroup, OwnerUnitGroup } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import type { SaveOutcome } from '@/components/account/ui/use-save-bar';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { type FieldErrors, zodIssuesToFieldErrors } from '@/lib/forms/field-errors';
import { allowConfirmedUnload } from '@/lib/forms/leave-confirmation';
import { hardNavigate } from '@/lib/hard-navigate';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { queueToastForNextPage } from '@/store/toast-store';
import { describeUnitGroupError } from './unit-group-errors';
import {
    buildCreateRequest,
    buildUpdateRequest,
    holdsData,
    isSameForm,
    NEW_UNIT_GROUP_VALUES,
    toFormValues,
    type UnitGroupFormValues,
    type UnitGroupRequest
} from './unit-group-form.schema';
import { buildUnitGroupUrl } from './unit-pages';
import type { UnitWords } from './unit-words';
import { mayHaveHappened } from './unit-write-outcome';

const ROOT = 'accommodation-units.editor.form';

/** Options of {@link useUnitGroupForm}. */
export interface UseUnitGroupFormOptions {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    /** The group to edit. `null` to create one. */
    readonly initialGroup: OwnerUnitGroup | null;
    /** The groups the listing had when the page was read. */
    readonly knownGroupIds: readonly string[];
    readonly currency: OwnerUnitGroup['currency'];
    readonly words: UnitWords;
    readonly t: TranslationFn;
}

/** What {@link useUnitGroupForm} gives to the form. */
export interface UnitGroupFormState {
    readonly values: UnitGroupFormValues;
    readonly fieldErrors: FieldErrors;
    readonly isDirty: boolean;
    /** It is sold by the bed, which only a hotel does. */
    readonly isByBed: boolean;
    readonly change: (changes: Partial<UnitGroupFormValues>) => void;
    readonly save: () => Promise<SaveOutcome>;
    readonly discard: () => void;
}

/** Loads a page and keeps the form busy until it comes, so nothing is sent twice. */
function leaveFor({
    href,
    message
}: {
    readonly href: string;
    readonly message: string;
}): Promise<never> {
    queueToastForNextPage({ type: 'success', message });
    allowConfirmedUnload();
    hardNavigate({ href, replace: true });
    return new Promise(() => {});
}

/**
 * Keeps the form of a unit group.
 *
 * @param options - See {@link UseUnitGroupFormOptions}.
 */
export function useUnitGroupForm({
    locale,
    accommodationId,
    family,
    initialGroup,
    knownGroupIds,
    currency,
    words,
    t
}: UseUnitGroupFormOptions): UnitGroupFormState {
    const [group, setGroup] = useState(initialGroup);
    const [values, setValues] = useState(() =>
        initialGroup ? toFormValues({ group: initialGroup, locale }) : NEW_UNIT_GROUP_VALUES
    );
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    // What is on the screen when an answer arrives, which may be newer than what was sent.
    const latest = useRef(values);
    useEffect(() => {
        latest.current = values;
    }, [values]);

    const saved = group ? toFormValues({ group, locale }) : NEW_UNIT_GROUP_VALUES;
    const isByBed = family === 'HOTEL' && values.saleMode === 'BED';

    function change(changes: Partial<UnitGroupFormValues>): void {
        setValues((current) => ({ ...current, ...changes }));
        const touched = Object.keys(changes);
        // These two decide what another field means.
        if (changes.saleMode) touched.push('capacity');
        if (changes.bathroomKind) touched.push('bathrooms');
        setFieldErrors((current) =>
            Object.fromEntries(
                Object.entries(current).filter(
                    ([field]) => !touched.includes(field.split('.')[0] ?? field)
                )
            )
        );
    }

    function discard(): void {
        setValues(saved);
        setFieldErrors({});
    }

    function refuse({
        message,
        fieldErrors: errors
    }: {
        readonly message: string;
        readonly fieldErrors: FieldErrors;
    }): SaveOutcome {
        setFieldErrors(errors);
        return { ok: false, invalidFields: Object.keys(errors), message };
    }

    function refuseInvalid({
        issues
    }: Extract<UnitGroupRequest<unknown>, { readonly ok: false }>): SaveOutcome {
        const errors = zodIssuesToFieldErrors(issues, t);
        return refuse({
            message: t(`${ROOT}.error.fields`),
            // The rule is the same, but by the bed that number counts beds and not people.
            fieldErrors:
                isByBed && errors.capacity
                    ? { ...errors, capacity: t(`${ROOT}.bedCapacityError`) }
                    : errors
        });
    }

    /** The groups as the server has them now. `null` when they cannot be read. */
    async function readGroups(): Promise<readonly OwnerListedUnitGroup[] | null> {
        const units = await unitsApi.list({ accommodationId });
        return units.ok ? units.data.groups : null;
    }

    async function create(): Promise<SaveOutcome> {
        const request = buildCreateRequest({ values, currency, locale });
        if (!request.ok) return refuseInvalid(request);
        const { body } = request;
        const result = await unitsApi.createGroup({ accommodationId, group: body });

        let createdId = result.ok ? result.data.id : undefined;
        if (!result.ok && mayHaveHappened(result.error)) {
            const groups = await readGroups();
            if (!groups) {
                return refuse({
                    message: t(`${ROOT}.error.unconfirmed`, undefined, { nouns: words.nouns }),
                    fieldErrors: {}
                });
            }
            const { unitCount, amenityIds: _amenityIds, currency: _currency, ...sent } = body;
            createdId = groups.find(
                (candidate) =>
                    !knownGroupIds.includes(candidate.id) &&
                    candidate.units.length === unitCount &&
                    holdsData({ group: candidate, sent })
            )?.id;
        }
        if (createdId) {
            return leaveFor({
                href: buildUnitGroupUrl({ locale, accommodationId, groupId: createdId }),
                message: t(`${ROOT}.created`)
            });
        }
        return refuseError(result);
    }

    function refuseError(
        result: { readonly ok: true } | { readonly ok: false; readonly error: ApiError }
    ): SaveOutcome {
        return result.ok
            ? { ok: false }
            : refuse(describeUnitGroupError({ error: result.error, words, t }));
    }

    async function update(current: OwnerUnitGroup): Promise<SaveOutcome> {
        const sentValues = values;
        const request = buildUpdateRequest({ values, group: current, locale });
        if (!request.ok) return refuseInvalid(request);
        const { version, ...sent } = request.body;

        let next: OwnerUnitGroup = current;
        // Only spaces were typed, for example: there is nothing to send.
        if (Object.keys(sent).length > 0) {
            const result = await unitsApi.updateGroup({
                accommodationId,
                groupId: current.id,
                changes: request.body
            });
            if (result.ok) {
                next = result.data;
            } else {
                const now = mayHaveHappened(result.error)
                    ? (await readGroups())?.find(({ id }) => id === current.id)
                    : undefined;
                if (!now || now.version === version) return refuseError(result);
                if (now.version !== version + 1 || !holdsData({ group: now, sent })) {
                    return refuse({
                        message: t(`${ROOT}.error.stale.${words.gender}`, undefined, {
                            noun: words.noun
                        }),
                        fieldErrors: {}
                    });
                }
                next = now;
            }
        }

        const nextValues = toFormValues({ group: next, locale });
        const typedMeanwhile = !isSameForm({ values: latest.current, saved: sentValues });
        // The title of the page and the menu come from the server.
        if (next.name !== current.name && !typedMeanwhile) {
            return leaveFor({
                href: buildUnitGroupUrl({ locale, accommodationId, groupId: next.id }),
                message: t(`${ROOT}.saved`)
            });
        }
        setGroup(next);
        setFieldErrors({});
        setValues((onScreen) => {
            const merged: Record<string, unknown> = { ...nextValues };
            for (const field of Object.keys(nextValues) as (keyof UnitGroupFormValues)[]) {
                // What was typed while saving stays, to be saved next.
                if (onScreen[field] !== sentValues[field]) merged[field] = onScreen[field];
            }
            return merged as unknown as UnitGroupFormValues;
        });
        return { ok: true };
    }

    return {
        values,
        fieldErrors,
        isDirty: !isSameForm({ values, saved }),
        isByBed,
        change,
        save: () => (group ? update(group) : create()),
        discard
    };
}
