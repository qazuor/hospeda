/**
 * @file use-google-calendar-picker.ts
 * @description State machine behind the "which Google calendar to sync" picker
 * (HOS-3112). Opens after the Google consent returns and from the connected
 * row's "change calendar" action. Loads the account's calendars, tracks the
 * host's draft choice, saves it (the API re-syncs and replaces the previous
 * calendar's occupancy) and reports back so the grid can refresh.
 *
 * @module use-google-calendar-picker
 */

import { useCallback, useState } from 'react';
import type { CalendarEventScope, GoogleCalendarOption } from '@/lib/api/endpoints-protected';
import { accommodationCalendarSyncApi } from '@/lib/api/endpoints-protected';
import type { TranslationFn } from '@/lib/i18n';
import { webLogger } from '@/lib/logger';

/** Options for {@link useGoogleCalendarPicker}. */
export interface UseGoogleCalendarPickerOptions {
    readonly accommodationId: string;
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
     * nothing when the stored one is no longer listed.
     */
    readonly draftId: string | null;
    readonly error: string | null;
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
    t,
    onSaved
}: UseGoogleCalendarPickerOptions): UseGoogleCalendarPickerResult {
    const [isOpen, setIsOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [calendars, setCalendars] = useState<readonly GoogleCalendarOption[]>([]);
    const [draftId, setDraftId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [draftScope, setDraftScope] = useState<CalendarEventScope | null>(null);
    const [isStoredMissing, setIsStoredMissing] = useState(false);

    const open = useCallback(async () => {
        setIsOpen(true);
        setIsLoading(true);
        setError(null);
        setDraftScope(null);
        setIsStoredMissing(false);
        const result = await accommodationCalendarSyncApi.googleCalendars({ id: accommodationId });
        if (result.ok) {
            const list = result.data.calendars;
            setCalendars(list);
            const missing = result.data.storedCalendarMissing === true;
            const primaryId = list.find((c) => c.primary)?.id ?? null;
            setIsStoredMissing(missing);
            // HOS-4604: preselecting the primary here would let a save switch
            // calendars (and purge) without the host having chosen it.
            setDraftId(result.data.selectedCalendarId ?? (missing ? null : primaryId));
        } else {
            webLogger.warn('[GoogleCalendarPicker] list failed:', result.error);
            setCalendars([]);
            setError(
                t(
                    'host.properties.editor.calendarSync.picker.loadError',
                    'No pudimos leer tus calendarios de Google. Probá de nuevo.'
                )
            );
        }
        setIsLoading(false);
    }, [accommodationId, t]);

    const close = useCallback(() => {
        setIsOpen(false);
        setError(null);
    }, []);

    const save = useCallback(async () => {
        if (draftId === null) return;
        setIsSaving(true);
        setError(null);
        const result = await accommodationCalendarSyncApi.selectGoogleCalendar({
            id: accommodationId,
            calendarId: draftId,
            ...(draftScope === null ? {} : { eventScope: draftScope })
        });
        if (!result.ok) {
            webLogger.warn('[GoogleCalendarPicker] select failed:', result.error);
            setError(
                t(
                    'host.properties.editor.calendarSync.picker.saveError',
                    'No pudimos guardar el calendario elegido. Probá de nuevo.'
                )
            );
            setIsSaving(false);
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
    }, [accommodationId, draftId, draftScope, onSaved, t]);

    return {
        isOpen,
        isLoading,
        isSaving,
        calendars,
        draftId,
        error,
        isStoredMissing,
        draftScope,
        selectScope: setDraftScope,
        open,
        close,
        select: setDraftId,
        save
    };
}
