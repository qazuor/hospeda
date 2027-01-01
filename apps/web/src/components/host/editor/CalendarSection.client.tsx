/**
 * @file CalendarSection.client.tsx
 * @description Occupancy calendar section for the accommodation editor
 * (HOS-43 Phase 1).
 *
 * Renders a monthly grid, starting at the current month, with forward-only
 * navigation (occupancy is future-facing — past months are never shown).
 * The host marks days occupied with a "click start, click end" range
 * interaction (see `use-occupancy-selection.ts`) and applies the change via
 * the batch endpoint. Sync-sourced days (Google Calendar / Airbnb / Booking,
 * Phase 2/3) render as occupied with their origin and are not togglable while
 * their calendar is connected (US-3); once it is disconnected they can be
 * freed from the day cells and the event dialog (HOS-4609).
 *
 * Click-drag was considered and rejected: it requires tracking pointer
 * move across many small cells (fragile on touch), has no natural keyboard
 * equivalent, and is harder to drive from tests. Click-start/click-end works
 * identically with mouse, touch, and keyboard (Enter/Space on a focused
 * cell), and a single day is just a range collapsed to one cell.
 *
 * Source-scoped occupancy (HOS-162 Phase 3): a date can carry MULTIPLE rows
 * (one per source — unique index `(accommodationId, date, source)`). Rows are
 * grouped by date and a single "primary" row is resolved per date by source
 * priority — see `lib/calendar/occupancy-row-grouping.ts`.
 *
 * HOS-2503 split the component: month data (`use-occupancy-month`), selection
 * and edits (`use-occupancy-selection`), navigation (`CalendarMonthHeader`),
 * the grid (`CalendarMonthGrid`) and the range bar (`CalendarSelectionBar`).
 * It renders two flat kit `Section`s: the calendar itself and, below it, the
 * external calendar sync (its own section, not a button lost in the header).
 * Async states use the kit `Skeleton` and `ErrorState`.
 */

import { useCallback, useMemo } from 'react';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { Section } from '@/components/account/ui/Section';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { getMonthGridRange, toDateKey } from '@/lib/calendar/occupancy-calendar-grid';
import { formatDate } from '@/lib/format-utils';
import { sectionHelpId } from '@/lib/help/section-help-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { sourceFallbackLabel, sourceKeySuffix } from './CalendarDayCell.client';
import { CalendarLegend } from './CalendarLegend.client';
import { CalendarMonthGrid } from './CalendarMonthGrid.client';
import { CalendarMonthHeader } from './CalendarMonthHeader.client';
import styles from './CalendarSection.module.css';
import { CalendarSelectionBar } from './CalendarSelectionBar.client';
import { CalendarSyncLauncher } from './CalendarSyncLauncher.client';
import { OccupancyEventDetailsDialog } from './OccupancyEventDetailsDialog.client';
import { OccupancyEventEditDialog } from './OccupancyEventEditDialog.client';
import { useOccupancyMonth } from './use-occupancy-month';
import { useOccupancySelection } from './use-occupancy-selection';

/** Props for CalendarSection. */
export interface CalendarSectionProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
}

/**
 * Occupancy calendar section.
 *
 * Fetches occupancy rows for the currently-viewed month on mount and on
 * every month navigation. Mutations always go through the batch endpoint.
 */
export function CalendarSection({ locale, accommodationId }: CalendarSectionProps) {
    const { t, tPlural } = createTranslations(locale);
    const month = useOccupancyMonth({ accommodationId });
    const selection = useOccupancySelection({
        accommodationId,
        t,
        setOccupancyByDate: month.setOccupancyByDate,
        reload: month.reload,
        occupancyByDate: month.occupancyByDate
    });
    const { occupancyByDate } = month;

    const todayKey = useMemo(() => toDateKey({ date: new Date() }), []);
    /**
     * Formats a `YYYY-MM-DD` occupancy key for display.
     *
     * Parsed as local noon rather than through `new Date('YYYY-MM-DD')`, which
     * JS reads as UTC midnight — in Argentina (UTC-3) that renders as the
     * PREVIOUS day, which on a calendar telling a host why a specific day is
     * blocked would be the one error nobody would forgive.
     */
    const formatOccupancyDateKey = useCallback(
        (dateKey: string): string => {
            const [year, monthNumber, day] = dateKey.split('-').map(Number);
            if (!year || !monthNumber || !day) return dateKey;
            return formatDate({
                date: new Date(year, monthNumber - 1, day, 12),
                locale,
                options: { day: 'numeric', month: 'long', year: 'numeric' }
            });
        },
        [locale]
    );

    // The fetched rows also hold the trailing next-month cells and the
    // continuation of stays crossing the grid's edges (HOS-3023), so both
    // derived values below are scoped explicitly instead of read off the map.
    const { hasAnyOccupiedDayInMonth, presentSources } = useMemo(() => {
        const { first, last } = getMonthGridRange({ month: month.viewedMonth });
        const firstKey = toDateKey({ date: first });
        const lastKey = toDateKey({ date: last });
        const monthPrefix = toDateKey({ date: month.viewedMonth }).slice(0, 7);
        const entries = Object.entries(occupancyByDate);
        return {
            // «No blocked day this month»: only days of the viewed month count.
            hasAnyOccupiedDayInMonth: entries.some(
                ([key, rows]) => key.startsWith(monthPrefix) && rows.length > 0
            ),
            // Which sources appear on screen — drives the legend so it never
            // lists a sync source the host never connected (HOS-175).
            presentSources: new Set(
                entries
                    .filter(([key]) => key >= firstKey && key <= lastKey)
                    .flatMap(([, rows]) => rows.map((r) => r.source))
            )
        };
    }, [occupancyByDate, month.viewedMonth]);
    const { viewingEvent } = selection;
    const helpId = sectionHelpId({ vertical: 'accommodation', slug: 'calendario' });

    return (
        // HOS-4604: the two cards need air between them.
        <div className={styles.stack}>
            <Section
                title={t('host.properties.editor.calendar.title', 'Calendario de ocupación')}
                description={t(
                    'host.properties.editor.calendar.description',
                    'Marcá los días en los que tu alojamiento está ocupado. Esas fechas no aparecerán disponibles en las búsquedas.'
                )}
                helpId={helpId}
            >
                <CalendarMonthHeader
                    locale={locale}
                    t={t}
                    viewedMonth={month.viewedMonth}
                    canGoPrev={month.canGoPrev}
                    onPrev={month.goPrev}
                    onNext={month.goNext}
                />

                {month.loadError && (
                    <ErrorState
                        variant="inline"
                        locale={locale}
                        description={t(
                            'host.properties.editor.calendar.loadError',
                            'No pudimos cargar el calendario. Intentá de nuevo.'
                        )}
                        onRetry={month.reload}
                    />
                )}

                {month.isLoading ? (
                    <Skeleton
                        shape="block"
                        locale={locale}
                        className={styles.gridSkeleton}
                    />
                ) : (
                    <>
                        <CalendarMonthGrid
                            locale={locale}
                            t={t}
                            viewedMonth={month.viewedMonth}
                            occupancyByDate={occupancyByDate}
                            todayKey={todayKey}
                            selection={selection.selection}
                            pendingStart={selection.pendingStart}
                            onSelectDay={selection.handleDayClick}
                            onEditEvent={selection.setEditingEvent}
                            onViewEvent={selection.setViewingEvent}
                        />

                        {!hasAnyOccupiedDayInMonth && (
                            <p className={styles.emptyHint}>
                                {t(
                                    'host.properties.editor.calendar.emptyMonth',
                                    'Ningún día bloqueado este mes'
                                )}
                            </p>
                        )}
                    </>
                )}

                {selection.pendingStart && !selection.selection && (
                    <p className={styles.hint}>
                        {t(
                            'host.properties.editor.calendar.rangeHint',
                            'Hacé clic en otro día para completar el rango, o clic de nuevo en el mismo día para elegir solo esa fecha.'
                        )}
                    </p>
                )}

                {selection.selection && selection.selection.length > 0 && (
                    <CalendarSelectionBar
                        locale={locale}
                        t={t}
                        tPlural={tPlural}
                        count={selection.selection.length}
                        note={selection.note}
                        onNoteChange={selection.setNote}
                        isSubmitting={selection.isSubmitting}
                        submitError={selection.submitError}
                        onBlock={() => void selection.handleBlock()}
                        isReleasing={selection.isReleasingSelection}
                        onRelease={
                            selection.releasableSources.length > 0
                                ? () => void selection.handleReleaseSelection()
                                : undefined
                        }
                        onCancel={selection.handleCancelSelection}
                    />
                )}

                <CalendarLegend
                    t={t}
                    presentSources={presentSources}
                />

                <OccupancyEventEditDialog
                    isOpen={selection.editingEvent !== null}
                    t={t}
                    event={selection.editingEvent}
                    minDate={todayKey}
                    isSubmitting={selection.editSubmitting}
                    error={selection.editError}
                    onSave={selection.handleEditSave}
                    onDelete={selection.handleEditDelete}
                    onClose={selection.handleEditClose}
                />

                <OccupancyEventDetailsDialog
                    isOpen={viewingEvent !== null}
                    t={t}
                    event={
                        viewingEvent
                            ? {
                                  startKey: viewingEvent.startKey,
                                  endKey: viewingEvent.endKey,
                                  title: viewingEvent.title,
                                  isReleasable: viewingEvent.isReleasable,
                                  sourceLabel: t(
                                      `host.properties.editor.calendar.source.${sourceKeySuffix(viewingEvent.source)}`,
                                      sourceFallbackLabel(viewingEvent.source)
                                  )
                              }
                            : null
                    }
                    formatDateKey={formatOccupancyDateKey}
                    onClose={() => selection.setViewingEvent(null)}
                    onRelease={() => void selection.handleRelease()}
                    isReleasing={selection.releaseSubmitting}
                    releaseError={selection.releaseError}
                />
            </Section>

            {/*
             * External calendar sync, its own section. The launcher button is
             * ALWAYS shown; the launcher itself checks the
             * can_sync_external_calendar entitlement and opens an upgrade nudge
             * instead of the connect panel when the plan lacks it (HOS-175).
             */}
            <Section
                title={t(
                    'host.properties.editor.calendarSync.title',
                    'Sincronización de calendarios externos'
                )}
                description={t(
                    'host.properties.editor.calendarSync.description',
                    'Conectá tus calendarios externos (Google, Airbnb, Booking.com u otro) y las fechas ocupadas se bloquearán automáticamente en tu calendario.'
                )}
                helpId={helpId}
            >
                <CalendarSyncLauncher
                    locale={locale}
                    accommodationId={accommodationId}
                    onSynced={month.reload}
                />
            </Section>
        </div>
    );
}
