/**
 * @file use-unit-group-form.ts
 * @description The state of the form of a unit group: what is typed, what is saved and how it is
 * sent (HOS-55).
 */

import {
    type AccommodationFamily,
    buildUnitGroupCreateRequest,
    buildUnitGroupUpdateRequest,
    findCreatedUnitGroup,
    findFieldsToReview,
    findUnclearFormNumbers,
    holdsUnitGroupData,
    isSameUnitGroupForm,
    NEW_UNIT_GROUP_VALUES,
    type OwnerListedUnitGroup,
    type OwnerUnitGroup,
    type ResoldField,
    toUnitGroupFormValues,
    type UnitGroupCreateHttpBody,
    type UnitGroupFormValues,
    type UnitGroupRequest
} from '@repo/schemas';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { SaveOutcome } from '@/components/account/ui/use-save-bar';
import { accommodationEditApi } from '@/lib/api/endpoints-protected';
import { transformAccommodationEdit } from '@/lib/api/transforms';
import type { ApiError } from '@/lib/api/types';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { type FieldErrors, zodIssuesToFieldErrors } from '@/lib/forms/field-errors';
import { allowConfirmedUnload } from '@/lib/forms/leave-confirmation';
import { hardNavigate } from '@/lib/hard-navigate';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { addToast, queueToastForNextPage } from '@/store/toast-store';
import { describeUnitGroupError } from './unit-group-errors';
import { buildUnitGroupUrl } from './unit-pages';
import type { UnitWords } from './unit-words';
import { mayHaveHappened, mayStillHappen } from './unit-write-outcome';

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
    /** The amenities of the whole listing when the page was read. */
    readonly initialSharedAmenityIds: readonly string[];
    /** A photo is being saved: the page cannot be loaded again now. */
    readonly isPhotoBusy: RefObject<boolean>;
    /** A name of a unit is not saved, or one of them is being changed: the same. */
    readonly hasUnitWork: RefObject<boolean>;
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
    /** The numbers that were typed for the other way of selling, so now they mean something else. */
    readonly toReview: readonly ResoldField[];
    /** The amenities of the whole listing, as far as this page knows. */
    readonly sharedAmenityIds: readonly string[];
    readonly change: (changes: Partial<UnitGroupFormValues>) => void;
    readonly save: () => Promise<SaveOutcome>;
    readonly discard: () => void;
}

/** Loads a page without asking about what was typed. */
function load(href: string): void {
    allowConfirmedUnload();
    hardNavigate({ href, replace: true });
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
    load(href);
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
    initialSharedAmenityIds,
    isPhotoBusy,
    hasUnitWork,
    words,
    t
}: UseUnitGroupFormOptions): UnitGroupFormState {
    const [group, setGroup] = useState(initialGroup);
    const [values, setValues] = useState(() =>
        initialGroup
            ? toUnitGroupFormValues({ group: initialGroup, locale })
            : NEW_UNIT_GROUP_VALUES
    );
    const [sharedAmenityIds, setSharedAmenityIds] = useState(initialSharedAmenityIds);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    // What is on the screen when an answer arrives, which may be newer than what was sent.
    const latest = useRef(values);
    useEffect(() => {
        latest.current = values;
    }, [values]);

    /** The creations nobody answered: any of them may have been made. */
    const unanswered = useRef<readonly UnitGroupCreateHttpBody[]>([]);
    /** An edit nobody answered: the version it left would look like somebody else's. */
    const hasLostEdit = useRef(false);
    /** The server has a newer version than this form. */
    const isStale = useRef(false);
    const saleMode = initialGroup?.saleMode ?? NEW_UNIT_GROUP_VALUES.saleMode;
    const [typedFor, setTypedFor] = useState({ price: saleMode, capacity: saleMode });

    const saved = group ? toUnitGroupFormValues({ group, locale }) : NEW_UNIT_GROUP_VALUES;
    const isByBed = family === 'HOTEL' && values.saleMode === 'BED';

    function change(changes: Partial<UnitGroupFormValues>): void {
        setValues((current) => ({ ...current, ...changes }));
        const { price, capacity } = changes;
        if (price !== undefined) setTypedFor((now) => ({ ...now, price: values.saleMode }));
        if (capacity !== undefined) setTypedFor((now) => ({ ...now, capacity: values.saleMode }));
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

    /** Shows a saved group, or an empty form. */
    function show(shown: UnitGroupFormValues): void {
        setValues(shown);
        setFieldErrors({});
        setTypedFor({ price: shown.saleMode, capacity: shown.saleMode });
    }

    function discard(): void {
        if (group && isStale.current) {
            if (isPhotoBusy.current) {
                // Loading the page now would cut the upload. What was typed stays until then.
                addToast({ type: 'info', message: t('accommodation-units.editor.photos.wait') });
                return;
            }
            if (hasUnitWork.current) {
                addToast({
                    type: 'info',
                    message: t('accommodation-units.editor.units.wait', undefined, {
                        nouns: words.nouns
                    })
                });
                return;
            }
            // What this form has as saved is old: only the server knows the rest.
            load(buildUnitGroupUrl({ locale, accommodationId, groupId: group.id }));
            return;
        }
        show(saved);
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
        // The rule is the same, but by the bed that number counts beds and not people.
        if (isByBed && errors.capacity) errors.capacity = t(`${ROOT}.bedCapacityError`);
        for (const field of findUnclearFormNumbers({ values, locale })) {
            if (!errors[field]) continue;
            errors[field] = t(`${ROOT}.${field === 'price' ? 'priceUnclear' : 'integerUnclear'}`);
        }
        return refuse({ message: t(`${ROOT}.error.fields`), fieldErrors: errors });
    }

    /** A refusal of the whole form, by the name of its text. */
    function refuseWith(key: string): SaveOutcome {
        return refuse({
            message: t(`${ROOT}.error.${key}`, undefined, { noun: words.noun, nouns: words.nouns }),
            fieldErrors: {}
        });
    }

    function refuseStale(): SaveOutcome {
        isStale.current = true;
        return refuseWith(`stale.${words.gender}`);
    }

    function refuseError(error: ApiError): SaveOutcome {
        if ((error.reason ?? error.code) === 'STALE_VERSION') return refuseStale();
        return refuse(describeUnitGroupError({ error, words, t }));
    }

    /**
     * The API does not say which amenity it refused. If one of them is of the whole listing by now,
     * that is why: the page learns it and says so.
     */
    async function refuseSent({
        error,
        amenityIds
    }: {
        readonly error: ApiError;
        readonly amenityIds: readonly string[] | undefined;
    }): Promise<SaveOutcome> {
        if (error.code !== 'VALIDATION_ERROR' || !amenityIds?.length) return refuseError(error);
        const listing = await accommodationEditApi.getById({ id: accommodationId });
        if (!listing.ok || !listing.data) return refuseError(error);
        const { amenityIds: shared } = transformAccommodationEdit({ item: listing.data });
        if (!amenityIds.some((id) => shared.includes(id))) return refuseError(error);
        setSharedAmenityIds(shared);
        return refuseWith('sharedAmenity');
    }

    /** The groups as the server has them now. `null` when they cannot be read. */
    async function readGroups(): Promise<readonly OwnerListedUnitGroup[] | null> {
        const units = await unitsApi.list({ accommodationId });
        return units.ok ? units.data.groups : null;
    }

    function goToCreated(groupId: string): Promise<never> {
        return leaveFor({
            href: buildUnitGroupUrl({ locale, accommodationId, groupId }),
            message: t(`${ROOT}.created`)
        });
    }

    async function create(): Promise<SaveOutcome> {
        const request = buildUnitGroupCreateRequest({
            values,
            currency,
            locale,
            sharedAmenityIds
        });
        if (!request.ok) return refuseInvalid(request);
        const { body } = request;

        // One of the earlier ones may have been made after all: sending another would repeat it.
        if (unanswered.current.length > 0) {
            const groups = await readGroups();
            if (!groups) return refuseWith('unconfirmed');
            const same = findCreatedUnitGroup({ groups, knownGroupIds, requests: [body] });
            if (same) return goToCreated(same.id);
            if (findCreatedUnitGroup({ groups, knownGroupIds, requests: unanswered.current })) {
                return refuseWith('alreadySaved');
            }
        }

        const result = await unitsApi.createGroup({ accommodationId, group: body });
        if (result.ok) return goToCreated(result.data.id);
        if (!mayHaveHappened(result.error)) {
            return refuseSent({ error: result.error, amenityIds: body.amenityIds });
        }

        unanswered.current = [...unanswered.current, body];
        const groups = await readGroups();
        if (!groups) return refuseWith('unconfirmed');
        const made = findCreatedUnitGroup({ groups, knownGroupIds, requests: [body] });
        if (made) return goToCreated(made.id);
        return mayStillHappen(result.error) ? refuseWith('unconfirmed') : refuseError(result.error);
    }

    async function update(current: OwnerUnitGroup): Promise<SaveOutcome> {
        const sentValues = values;
        const request = buildUnitGroupUpdateRequest({
            values,
            group: current,
            locale,
            sharedAmenityIds
        });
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
                const { error } = result;
                const now =
                    mayHaveHappened(error) || hasLostEdit.current
                        ? (await readGroups())?.find(({ id }) => id === current.id)
                        : undefined;
                hasLostEdit.current ||= mayHaveHappened(error);
                if (!now || now.version === version) {
                    return mayStillHappen(error)
                        ? refuseWith('unconfirmedEdit')
                        : refuseSent({ error, amenityIds: sent.amenityIds });
                }
                if (now.version !== version + 1 || !holdsUnitGroupData({ group: now, sent })) {
                    return refuseStale();
                }
                next = now;
            }
        }

        const nextValues = toUnitGroupFormValues({ group: next, locale });
        const typedMeanwhile = !isSameUnitGroupForm({ values: latest.current, saved: sentValues });
        // The title of the page and the menu come from the server.
        const canLeave = !typedMeanwhile && !isPhotoBusy.current && !hasUnitWork.current;
        if (next.name !== current.name && canLeave) {
            return leaveFor({
                href: buildUnitGroupUrl({ locale, accommodationId, groupId: next.id }),
                message: t(`${ROOT}.saved`)
            });
        }
        hasLostEdit.current = false;
        setGroup(next);
        setFieldErrors({});
        setTypedFor({ price: next.saleMode, capacity: next.saleMode });
        // What was typed while saving stays, to be saved next.
        setValues((onScreen) => ({
            ...nextValues,
            ...Object.fromEntries(
                Object.entries(onScreen).filter(
                    ([field, value]) => value !== sentValues[field as keyof UnitGroupFormValues]
                )
            )
        }));
        return { ok: true };
    }

    return {
        values,
        fieldErrors,
        isDirty: !isSameUnitGroupForm({ values, saved }),
        isByBed,
        toReview: findFieldsToReview({ values, typedFor }),
        sharedAmenityIds,
        change,
        save: () => (group ? update(group) : create()),
        discard
    };
}
