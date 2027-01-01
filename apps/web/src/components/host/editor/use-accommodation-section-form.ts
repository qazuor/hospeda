/**
 * @file use-accommodation-section-form.ts
 * @description Shared form engine for the editor's five form pages (HOS-318 T-019).
 *
 * Splitting the monolithic editor turned one form into five. Copying the submit
 * logic five times would have created five places for a dirty-tracking bug to
 * live (spec risk R-5), so it is written once here.
 *
 * Two behaviours from the pre-split editor are load-bearing and preserved
 * exactly:
 *
 * 1. **The baseline resyncs after a successful save** (HOS-190 F6). Diffing
 *    against the load-time props instead meant that reverting a just-saved field
 *    produced an empty diff ("no changes") while the DB still held the new
 *    value — the change could not be undone without a full page reload.
 * 2. **Latitude and longitude always travel together.**
 *    `httpToDomainAccommodationUpdate` only emits `location.coordinates` when
 *    BOTH are present in the body, so a payload carrying one silently drops the
 *    coordinate update with no error surfaced anywhere.
 */

import { DUPLICATE_LOCATION_REASON } from '@repo/schemas';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ZodTypeAny } from 'zod';
import type { SaveOutcome } from '@/components/account/ui/use-save-bar';
import type { ApiResult } from '@/lib/api/types';
import { useZodForm } from '@/lib/forms/use-zod-form';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { addToast } from '@/store/toast-store';
import { ACCOMMODATION_FIELD_ID_SUFFIXES, ACCOMMODATION_FIELD_PREFIX } from './field-ids';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Maps a form-local field name to the HTTP key the API expects, when they differ. */
export type FieldKeyMap = Readonly<Record<string, string>>;

/** What the hook hands back to a section page. */
export interface AccommodationSectionForm<TValues> {
    readonly values: TValues;
    readonly baselineValues: TValues;
    readonly setValue: <K extends keyof TValues>(field: K, value: TValues[K]) => void;
    readonly fieldErrors: Readonly<Record<string, string>>;
    readonly formError: string | null;
    readonly isSaving: boolean;
    readonly isDirty: boolean;
    /**
     * HOS-2192: the values of the last save the API refused with 409
     * `DUPLICATE_LOCATION`, or `null`. Lets the owner ask for an exception for
     * the address they were trying to save.
     */
    readonly refusedLocation: TValues | null;
    /**
     * Persists the page's own changed fields. The `EditorSaveBar` calls it;
     * it resolves the outcome the bar shows (HOS-2487).
     */
    readonly save: () => Promise<SaveOutcome>;
    /** Puts every field back to the last saved value. */
    readonly discard: () => void;
    /** Form `onSubmit` (Enter in a field): runs {@link save}. */
    readonly handleSubmit: (event: React.FormEvent) => Promise<void>;
    /** Hand to `EditorSaveBar` so `handleSubmit` reports through the bar. */
    readonly saveRef: React.RefObject<(() => Promise<void>) | null>;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Drives one section's form: state, partial diff, validation, save, guard.
 *
 * @param params - Locale, accommodation id, the section's initial values, its
 * schema slice, and an optional form-field → HTTP-key map.
 * @returns The form handle for the page to render.
 */
export function useAccommodationSectionForm<TValues extends object>({
    locale,
    accommodationId,
    initialValues,
    ownFields,
    schema,
    update = updateAccommodation,
    fieldIdPrefix = ACCOMMODATION_FIELD_PREFIX,
    fieldKeyMap = {},
    extendPayload,
    onSaved
}: {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /**
     * The whole `AccommodationEditData`. The existing section components take
     * the complete object, so the page holds all of it — but only `ownFields`
     * is ever diffed or sent.
     */
    readonly initialValues: TValues;
    /**
     * The fields this page owns. Everything else is carried for rendering only
     * and can never reach the PATCH body — that is what stops one section's save
     * from clobbering another's data.
     */
    readonly ownFields: readonly string[];
    readonly schema: ZodTypeAny;
    readonly update?: (input: {
        readonly id: string;
        readonly data: Record<string, unknown>;
    }) => Promise<ApiResult<unknown>>;
    readonly fieldIdPrefix?: string;
    readonly fieldKeyMap?: FieldKeyMap;
    readonly extendPayload?: (input: {
        readonly payload: Record<string, unknown>;
        readonly values: TValues;
        readonly baseline: TValues;
    }) => Record<string, unknown>;
    /**
     * Called after a save succeeds, with BOTH sides of it (HOS-1183).
     *
     * It runs before the baseline resyncs, which is the only moment `before`
     * still exists: one line later `setBaseline(values)` makes the two
     * identical, and any consumer asking "what changed" gets nothing. A
     * transition-shaped decision — such as "did this save make the listing
     * publishable" — cannot be reconstructed after that point.
     *
     * Deliberately not awaited: a slow consumer must not delay the success
     * toast or leave the form in a saving state.
     */
    readonly onSaved?: (input: { readonly before: TValues; readonly after: TValues }) => void;
}): AccommodationSectionForm<TValues> {
    const { t } = createTranslations(locale);

    const [values, setValues] = useState<TValues>(initialValues);
    const [baseline, setBaseline] = useState<TValues>(initialValues);
    const [isSaving, setIsSaving] = useState(false);
    /** HOS-2192: the values of the save refused with 409 `DUPLICATE_LOCATION` (null otherwise). */
    const [refusedLocation, setRefusedLocation] = useState<TValues | null>(null);

    const { fieldErrors, formError, validate, handleApiError, clearError, setFormError, reset } =
        useZodForm({
            schema,
            t,
            fieldIdPrefix,
            fieldIdSuffixes: ACCOMMODATION_FIELD_ID_SUFFIXES,
            // The field and the save bar tell a validation error; no third notice.
            validationToast: false
        });

    const setValue = useCallback(
        <K extends keyof TValues>(field: K, value: TValues[K]) => {
            setValues((prev) => ({ ...prev, [field]: value }));
            clearError(fieldKeyMap[field as string] ?? (field as string));
        },
        [clearError, fieldKeyMap]
    );

    const payload = useMemo(() => {
        const basePayload = buildPartialPayload({
            // The diff is name-based, so it works on the record view of the
            // entity. The public signature stays `object` because
            // `AccommodationEditData` is an interface, and TypeScript does
            // not consider an interface assignable to an index signature.
            values: values as Record<string, unknown>,
            baseline: baseline as Record<string, unknown>,
            ownFields,
            fieldKeyMap
        });

        if (!extendPayload) {
            return basePayload;
        }

        return {
            ...basePayload,
            ...extendPayload({ payload: basePayload, values, baseline })
        };
    }, [values, baseline, ownFields, fieldKeyMap, extendPayload]);

    const isDirty = Object.keys(payload).length > 0;

    // No leave warning here: the page's `EditorSaveBar` registers the one
    // guard through `useSaveBar` (HOS-2487). Two would ask twice.

    const save = useCallback(async (): Promise<SaveOutcome> => {
        setFormError(null);
        setRefusedLocation(null);

        if (!isDirty) {
            // Never save silently (HOS-190): "Save" must always visibly do
            // something, even when there is nothing to do.
            addToast({
                type: 'info',
                message: t('host.properties.editor.toast.noChanges', 'No hay cambios para guardar')
            });
            return { ok: true };
        }

        const parsed = validate(payload);
        if (!parsed.success) {
            return {
                ok: false,
                invalidFields: parsed.error.issues.map((issue) => String(issue.path[0] ?? ''))
            };
        }

        setIsSaving(true);
        try {
            const result = await update({
                id: accommodationId,
                data: payload
            });

            if (result.ok) {
                setFormError(null);
                // Before the resync below, which is what destroys `before`.
                onSaved?.({ before: baseline, after: values });
                setBaseline(values);
                return { ok: true };
            }
            if (result.error?.status === 409 && result.error.reason === DUPLICATE_LOCATION_REASON) {
                // HOS-1810: moving a published listing onto an address its owner
                // already publishes. Nothing was saved. HOS-2192: the submitted
                // values are kept so the owner can ask for an exception.
                setRefusedLocation(values);
                setFormError(
                    t(
                        'listing.owner.locationDuplicate.blocked',
                        'Esta dirección ya tiene una ficha publicada tuya. Cada local físico va en una sola ficha: sumale el rubro que falta en vez de crear otra.'
                    )
                );
                return { ok: false };
            }
            handleApiError(
                result.error,
                t('host.properties.editor.error.saveFailed', 'Error al guardar')
            );
            // `handleApiError` already maps the API's per-field details onto
            // the fields; the bar only needs to know the save failed.
            return { ok: false };
        } catch {
            setFormError(t('host.properties.editor.error.network', 'Error de conexión'));
            return { ok: false };
        } finally {
            setIsSaving(false);
        }
    }, [
        accommodationId,
        baseline,
        handleApiError,
        isDirty,
        onSaved,
        payload,
        setFormError,
        t,
        update,
        validate,
        values
    ]);

    const discard = useCallback(() => {
        setValues(baseline);
        reset();
        setRefusedLocation(null);
    }, [baseline, reset]);

    const saveRef = useRef<(() => Promise<void>) | null>(null);

    const handleSubmit = useCallback(
        async (event: React.FormEvent) => {
            event.preventDefault();
            // Enter saves THROUGH the bar, which is where the result is told.
            // With nothing to save, `save` answers with its own "no changes".
            if (isDirty && saveRef.current) await saveRef.current();
            else await save();
        },
        [save, isDirty]
    );

    return {
        values,
        baselineValues: baseline,
        setValue,
        fieldErrors,
        formError,
        isSaving,
        isDirty,
        refusedLocation,
        save,
        discard,
        handleSubmit,
        saveRef
    };
}

async function updateAccommodation({
    id,
    data
}: {
    readonly id: string;
    readonly data: Record<string, unknown>;
}): Promise<ApiResult<unknown>> {
    const { accommodationEditApi } = await import('@/lib/api/endpoints-protected');
    return accommodationEditApi.update({ id, data });
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Builds the PATCH body containing only the fields that actually changed.
 *
 * @param params - Current values, the resyncing baseline, and the key map.
 * @returns A partial payload keyed by HTTP field name.
 */
export function buildPartialPayload<TValues extends Record<string, unknown>>({
    values,
    baseline,
    ownFields,
    fieldKeyMap = {}
}: {
    readonly values: TValues;
    readonly baseline: TValues;
    /**
     * Restricts the diff to the page's own fields. Without it, a page that holds
     * the whole entity for rendering would ship every stale field it happens to
     * carry — the exact cross-section clobbering the split exists to prevent.
     */
    readonly ownFields: readonly string[];
    readonly fieldKeyMap?: FieldKeyMap;
}): Record<string, unknown> {
    const payload: Record<string, unknown> = {};

    for (const key of ownFields) {
        if (!hasChanged({ current: values[key], initial: baseline[key] })) continue;
        payload[fieldKeyMap[key] ?? key] = values[key];
    }

    // Coordinates are all-or-nothing on the wire: the HTTP→domain mapper only
    // emits `location.coordinates` when BOTH keys are present, so a diff that
    // caught only one would drop the update entirely and report success.
    if (ownFields.includes('latitude') || ownFields.includes('longitude')) {
        const touched = 'latitude' in payload || 'longitude' in payload;
        if (touched) {
            payload.latitude = values.latitude;
            payload.longitude = values.longitude;
        }
    }

    return payload;
}

/**
 * Compares one field, treating arrays by membership rather than identity.
 *
 * @param params - The current and baseline values.
 * @returns True when the field differs.
 */
function hasChanged({
    current,
    initial
}: {
    readonly current: unknown;
    readonly initial: unknown;
}): boolean {
    if (Array.isArray(current) && Array.isArray(initial)) {
        if (current.length !== initial.length) return true;
        return current.some((item) => !initial.includes(item));
    }
    return current !== initial;
}
