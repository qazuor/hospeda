/**
 * @file use-google-calendar-picker.ts
 * @description State machine behind the "which Google calendar to sync" picker
 * (HOS-3112). Opens after the Google consent returns and from the connected
 * row's "change calendar" action. Loads the account's calendars, tracks the
 * host's draft choice, saves it (the API re-syncs and replaces the previous
 * calendar's occupancy) and reports back so the grid can refresh.
 *
 * With a `unit` it works on the connection of that unit (HOS-55): it preselects
 * nothing until the owner chooses, because the primary calendar usually feeds
 * another unit already, and it offers to reconnect when Google does not answer.
 *
 * @module use-google-calendar-picker
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type { CalendarEventScope, GoogleCalendarOption } from '@/lib/api/endpoints-protected';
import { accommodationCalendarSyncApi } from '@/lib/api/endpoints-protected';
import type { ApiError } from '@/lib/api/types';
import {
    type CalendarSyncClient,
    createUnitCalendarSyncApi
} from '@/lib/api/unit-calendar-endpoints';
import type { TranslationFn } from '@/lib/i18n';
import { webLogger } from '@/lib/logger';
import { type CalendarPanelUnit, describeCalendarClash } from './calendar-panel-unit';
import { mayHaveHappened } from './units/unit-write-outcome';

const UNIT_ROOT = 'accommodation-units.editor.calendar.connections';

/** Options for {@link useGoogleCalendarPicker}. */
export interface UseGoogleCalendarPickerOptions {
    readonly accommodationId: string;
    /** The unit whose connection it changes. Without it, the one of the listing. */
    readonly unit?: CalendarPanelUnit;
    readonly t: TranslationFn;
    /** Called after a selection was saved and the re-sync finished (success or not). */
    readonly onSaved: () => Promise<void> | void;
}

/** What the picker UI renders and triggers. */
export interface UseGoogleCalendarPickerResult {
    readonly isOpen: boolean;
    readonly isLoading: boolean;
    readonly isSaving: boolean;
    readonly calendars: readonly GoogleCalendarOption[];
    /**
     * The calendar currently highlighted: the stored one, else the primary, and
     * nothing when the stored one is no longer listed. A unit never gets the primary.
     */
    readonly draftId: string | null;
    readonly error: string | null;
    /** Google did not answer for the account of a unit: giving the permission again may fix it. */
    readonly needsReconnect: boolean;
    /** The stored calendar is no longer in the account (HOS-4604). */
    readonly isStoredMissing: boolean;
    /** The event scope the host picked, `null` while the stored one is untouched. */
    readonly draftScope: CalendarEventScope | null;
    readonly selectScope: (scope: CalendarEventScope) => void;
    readonly open: () => Promise<void>;
    readonly close: () => void;
    readonly select: (calendarId: string) => void;
    readonly save: () => Promise<void>;
}

/** Drives the Google calendar picker. */
export function useGoogleCalendarPicker({
    accommodationId,
    unit,
    t,
    onSaved
}: UseGoogleCalendarPickerOptions): UseGoogleCalendarPickerResult {
    const unitId = unit?.id;
    const client = useMemo<CalendarSyncClient>(
        () =>
            unitId === undefined
                ? accommodationCalendarSyncApi
                : createUnitCalendarSyncApi({ unitId }),
        [unitId]
    );
    const [isOpen, setIsOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [calendars, setCalendars] = useState<readonly GoogleCalendarOption[]>([]);
    const [draftId, setDraftId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [needsReconnect, setNeedsReconnect] = useState(false);
    const [draftScope, setDraftScope] = useState<CalendarEventScope | null>(null);
    const [isStoredMissing, setIsStoredMissing] = useState(false);
    /** Only the last list asked for is shown. */
    const readRef = useRef(0);
    /** The calendar stored when the list was read. */
    const storedRef = useRef<string | null>(null);
    /** State is late for two clicks in a row. */
    const isSavingRef = useRef(false);

    const open = useCallback(async () => {
        readRef.current += 1;
        const read = readRef.current;
        setIsOpen(true);
        setIsLoading(true);
        setError(null);
        setNeedsReconnect(false);
        setDraftScope(null);
        setIsStoredMissing(false);
        const result = await client.googleCalendars({ id: accommodationId });
        if (read !== readRef.current) return;
        if (result.ok) {
            const list = result.data.calendars;
            setCalendars(list);
            const missing = result.data.storedCalendarMissing === true;
            const primaryId = list.find((c) => c.primary)?.id ?? null;
            storedRef.current = result.data.selectedCalendarId;
            setIsStoredMissing(missing);
            // HOS-4604: preselecting the primary here would let a save switch
            // calendars (and purge) without the host having chosen it.
            setDraftId(
                result.data.selectedCalendarId ??
                    (missing || unitId !== undefined ? null : primaryId)
            );
        } else {
            webLogger.warn('[GoogleCalendarPicker] list failed:', result.error);
            const isGoogleDown = unitId !== undefined && result.error.status === 503;
            setCalendars([]);
            setDraftId(null);
            setNeedsReconnect(isGoogleDown);
            setError(
                isGoogleDown
                    ? t(`${UNIT_ROOT}.googleUnavailable`)
                    : t(
                          'host.properties.editor.calendarSync.picker.loadError',
                          'No pudimos leer tus calendarios de Google. Probá de nuevo.'
                      )
            );
        }
        setIsLoading(false);
    }, [accommodationId, client, t, unitId]);

    const close = useCallback(() => {
        setIsOpen(false);
        setError(null);
        setNeedsReconnect(false);
    }, []);

    /** What a failed choice of a unit means. Without an answer, the list tells how it ended. */
    const settleUnitFailure = useCallback(
        async ({
            error: failure,
            chosenId
        }: {
            readonly error: ApiError;
            readonly chosenId: string;
        }) => {
            const clash =
                unit && describeCalendarClash({ error: failure, unit, isGoogle: true, t });
            if (clash) {
                setError(clash);
                return;
            }
            if (failure.status === 503) {
                setNeedsReconnect(true);
                setError(t(`${UNIT_ROOT}.googleUnavailable`));
            } else if (mayHaveHappened(failure)) {
                const now = await client.googleCalendars({ id: accommodationId });
                const storedId = now.ok ? now.data.selectedCalendarId : null;
                if (storedId === chosenId && storedRef.current !== chosenId) {
                    setIsOpen(false);
                } else {
                    if (now.ok) setDraftId(storedId);
                    setError(t(`${UNIT_ROOT}.selectUnconfirmed`));
                }
            } else {
                setError(
                    t(
                        'host.properties.editor.calendarSync.picker.saveError',
                        'No pudimos guardar el calendario elegido. Probá de nuevo.'
                    )
                );
            }
            await onSaved();
        },
        [accommodationId, client, onSaved, t, unit]
    );

    const save = useCallback(async () => {
        if (draftId === null || isSavingRef.current) return;
        isSavingRef.current = true;
        setIsSaving(true);
        setError(null);
        setNeedsReconnect(false);
        try {
            const result = await client.selectGoogleCalendar({
                id: accommodationId,
                calendarId: draftId,
                ...(draftScope === null ? {} : { eventScope: draftScope })
            });
            if (!result.ok) {
                webLogger.warn('[GoogleCalendarPicker] select failed:', result.error);
                if (unitId !== undefined) {
                    await settleUnitFailure({ error: result.error, chosenId: draftId });
                    return;
                }
                setError(
                    t(
                        'host.properties.editor.calendarSync.picker.saveError',
                        'No pudimos guardar el calendario elegido. Probá de nuevo.'
                    )
                );
                return;
            }
            setIsSaving(false);
            if (result.data.sync.status === 'error') {
                // The calendar was saved but its first sync failed: keep the picker
                // open with the reason instead of closing as if it had worked.
                setError(
                    t(
                        'host.properties.editor.calendarSync.picker.syncError',
                        'Guardamos el calendario, pero no pudimos sincronizarlo. Probá de nuevo en un rato.'
                    )
                );
                await onSaved();
                return;
            }
            setIsOpen(false);
            await onSaved();
        } finally {
            isSavingRef.current = false;
            setIsSaving(false);
        }
    }, [accommodationId, client, draftId, draftScope, onSaved, settleUnitFailure, t, unitId]);

    return {
        isOpen,
        isLoading,
        isSaving,
        calendars,
        draftId,
        error,
        needsReconnect,
        isStoredMissing,
        draftScope,
        selectScope: setDraftScope,
        open,
        close,
        select: setDraftId,
        save
    };
}
