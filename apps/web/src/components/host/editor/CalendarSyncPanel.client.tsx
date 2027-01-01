/**
 * @file CalendarSyncPanel.client.tsx
 * @description Multi-provider external calendar connect/disconnect panel for
 * the occupancy calendar section (HOS-157 Phase 2 — Google Calendar; widened
 * HOS-162 Phase 3 — Layer F — to Airbnb / Booking.com / generic iCal feeds).
 *
 * Rendered at the top of `CalendarSection`, gated by the
 * `can_sync_external_calendar` entitlement. One row per provider
 * (`CalendarProviderRow.client.tsx`) lets a host:
 * - connect their Google Calendar (full-page OAuth round-trip) or an Airbnb/
 *   Booking.com/generic `.ics` feed (inline, no redirect),
 * - see each connection's last-sync health,
 * - trigger an on-demand sync per provider,
 * - disconnect per provider.
 *
 * Each provider's connect/sync/disconnect state is independent — syncing one
 * provider never disables the others' actions.
 *
 * The Google connect flow navigates the browser to Google's consent screen
 * and, after the API callback, returns here with a
 * `?calendarSync=connected|error` flag this panel reads on mount to show a
 * result banner (then cleans the URL). This part is Google-specific — iCal
 * providers connect inline via `connect-ical`, no redirect involved.
 *
 * The panel's root carries `id="calendar-sync"` so the broken-feed
 * notification email (which links to `.../editar#calendar-sync`) has a
 * scroll target; a mount-time effect also `scrollIntoView`s it when the URL
 * already has that hash on load (the browser's native anchor scroll can miss
 * a client-rendered island if it hydrates after the initial scroll attempt).
 *
 * With a `unit` the same panel works on one unit of a complex or hotel (HOS-55).
 * `UnitConnectionsSummary` reads the URL for it and tells how the owner came
 * back from Google in `unit.googleReturn`.
 *
 * @module components/host/editor/CalendarSyncPanel
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ErrorState } from '@/components/account/ui/ErrorState';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { CalendarProviderRow } from './CalendarProviderRow.client';
import { CalendarSyncMessage } from './CalendarSyncMessage.client';
import styles from './CalendarSyncPanel.module.css';
import type { CalendarPanelUnit } from './calendar-panel-unit';
import { UnitDisconnectDialog } from './unit-calendar/UnitDisconnectDialog.client';
import { useCalendarConnections } from './use-calendar-connections';
import { useGoogleCalendarPicker } from './use-google-calendar-picker';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Props for CalendarSyncPanel. */
export interface CalendarSyncPanelProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** The unit to connect. Without it, the panel connects the whole listing. */
    readonly unit?: CalendarPanelUnit;
    /**
     * Called whenever a sync finished (auto-sync on connect, "Sync now", or a
     * calendar change) so the occupancy grid can refetch without a page reload
     * (HOS-3113).
     */
    readonly onSynced?: () => void;
}

type Banner = { readonly kind: 'success' | 'error' | 'info'; readonly message: string };

/** Every provider this panel renders a row for, in display order. */
const PROVIDERS: readonly OccupancySourceEnum[] = [
    OccupancySourceEnum.GOOGLE_CALENDAR,
    OccupancySourceEnum.AIRBNB,
    OccupancySourceEnum.BOOKING,
    OccupancySourceEnum.OTHER
];

const UNIT_ROOT = 'accommodation-units.editor.calendar.connections';

/** Reads the `?calendarSync` flag left by the Google OAuth callback, and cleans the URL. */
function takeGoogleReturn(): string | null {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('calendarSync');
    if (flag) {
        params.delete('calendarSync');
        params.delete('accommodationId');
        const query = params.toString();
        window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${query ? `?${query}` : ''}`
        );
    }
    return flag;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * External calendar connect/sync/disconnect panel — one row per provider.
 */
export function CalendarSyncPanel({
    locale,
    accommodationId,
    unit,
    onSynced
}: CalendarSyncPanelProps) {
    // Memoize so `t` keeps a stable identity across renders. The mount effect
    // below depends on `t`; without this, `createTranslations` returns a fresh
    // `t` every render, re-running the effect → re-fetching status → infinite
    // render/fetch loop that hammers the API into a 429 (matches the
    // SearchHistoryList island pattern).
    const { t } = useMemo(() => createTranslations(locale), [locale]);

    const [isLoading, setIsLoading] = useState(true);
    const [oauthBanner, setOauthBanner] = useState<Banner | null>(null);
    /** The calendar of a unit whose disconnection waits for an answer. */
    const [leaving, setLeaving] = useState<OccupancySourceEnum | null>(null);
    const panelRef = useRef<HTMLElement>(null);
    // Set when the page was just reloaded by the Google consent redirect: once
    // the status is loaded, refresh the grid (the API already synced) and open
    // the calendar picker.
    const [returnedFromGoogle, setReturnedFromGoogle] = useState(false);
    const isUnit = unit !== undefined;
    const isLocked = unit?.isLocked === true;
    const unitGoogleReturn = unit?.googleReturn ?? null;

    // --- Scroll to this panel when the URL already carries #calendar-sync
    // (e.g. arriving from the broken-feed notification email link) ---
    useEffect(() => {
        if (typeof window === 'undefined') return;
        // Optional chain on the method itself, not just the ref — jsdom (test
        // environment) does not implement `scrollIntoView`.
        if (window.location.hash === '#calendar-sync') {
            panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }
    }, []);

    const calendars = useCalendarConnections({ accommodationId, unit, t, onSynced });
    const { connections, refreshStatus } = calendars;

    // --- Google calendar picker (HOS-3112) ---
    const picker = useGoogleCalendarPicker({
        accommodationId,
        unit,
        t,
        onSaved: async () => {
            await refreshStatus();
            onSynced?.();
        }
    });
    const openPicker = picker.open;

    // --- On mount: read the OAuth callback result flag, then load status ---
    useEffect(() => {
        const flag = isUnit ? unitGoogleReturn : takeGoogleReturn();
        if (flag === 'connected') {
            setReturnedFromGoogle(true);
            setOauthBanner({
                kind: 'success',
                message: t(
                    'host.properties.editor.calendarSync.connectedBanner',
                    'Tu Google Calendar quedó conectado y ya sincronizamos tus fechas ocupadas. Elegí abajo qué calendario usar.'
                )
            });
        } else if (flag === 'error') {
            setOauthBanner({
                kind: 'error',
                message: t(
                    'host.properties.editor.calendarSync.connectErrorBanner',
                    'No pudimos conectar tu Google Calendar. Probá de nuevo.'
                )
            });
        } else if (isUnit && flag === 'choose-calendar') {
            setReturnedFromGoogle(true);
            setOauthBanner({ kind: 'info', message: t(`${UNIT_ROOT}.result.chooseCalendar`) });
        } else if (isUnit && flag === 'duplicate') {
            setOauthBanner({ kind: 'error', message: t(`${UNIT_ROOT}.result.duplicate`) });
        }

        let cancelled = false;
        setIsLoading(true);
        refreshStatus().finally(() => {
            if (!cancelled) setIsLoading(false);
        });
        return () => {
            cancelled = true;
        };
    }, [refreshStatus, t, isUnit, unitGoogleReturn]);

    // After the consent redirect: refresh the grid and offer the calendar choice.
    useEffect(() => {
        if (!returnedFromGoogle || isLoading) return;
        setReturnedFromGoogle(false);
        onSynced?.();
        void openPicker();
    }, [returnedFromGoogle, isLoading, onSynced, openPicker]);

    /** The button that was pressed may be gone: the focus stays in its row. */
    function keepFocus(provider: OccupancySourceEnum): void {
        const active = document.activeElement;
        if (!isUnit || (active !== null && active !== document.body)) return;
        panelRef.current
            ?.querySelector<HTMLElement>(`[data-testid="calendar-provider-row-${provider}"]`)
            ?.focus();
    }

    const providers = PROVIDERS.filter((provider) => {
        if (!isLocked) return true;
        const { error, info } = calendars.rowOf(provider);
        return connections[provider]?.connected || error !== null || info !== null;
    });

    return (
        <section
            id="calendar-sync"
            ref={panelRef}
            className={styles.panel}
            aria-label={t(
                'host.properties.editor.calendarSync.title',
                'Sincronización de calendarios externos'
            )}
        >
            {!isLocked && (
                <p className={styles.description}>
                    {t(
                        'host.properties.editor.calendarSync.description',
                        'Conectá tus calendarios externos (Google, Airbnb, Booking.com u otro) y las fechas ocupadas se bloquearán automáticamente en tu calendario.'
                    )}
                </p>
            )}

            {oauthBanner && (
                <CalendarSyncMessage
                    kind={oauthBanner.kind}
                    className={styles.banner}
                >
                    {oauthBanner.message}
                </CalendarSyncMessage>
            )}

            {isLoading ? (
                <p className={styles.loading}>
                    {t('host.properties.editor.calendarSync.loading', 'Cargando conexiones...')}
                </p>
            ) : calendars.hasStatusError ? (
                <ErrorState
                    variant="inline"
                    locale={locale}
                    description={t(`${UNIT_ROOT}.loadError`)}
                    onRetry={async () => {
                        await refreshStatus();
                    }}
                />
            ) : (
                <div className={styles.providerList}>
                    {providers.map((provider) => (
                        <CalendarProviderRow
                            key={provider}
                            locale={locale}
                            t={t}
                            provider={provider}
                            connection={connections[provider]}
                            busy={calendars.rowOf(provider).busy}
                            inlineError={calendars.rowOf(provider).error}
                            inlineInfo={calendars.rowOf(provider).info}
                            isUnit={isUnit}
                            isLocked={isLocked}
                            googlePicker={
                                provider === OccupancySourceEnum.GOOGLE_CALENDAR
                                    ? picker
                                    : undefined
                            }
                            onConnectGoogle={() => void calendars.connectGoogle()}
                            onConnectIcal={async (feedUrl) => {
                                const isSaved = await calendars.connectIcal({ provider, feedUrl });
                                keepFocus(provider);
                                return isUnit && isSaved;
                            }}
                            onSync={() => void calendars.sync(provider)}
                            onDisconnect={() =>
                                isUnit
                                    ? setLeaving(provider)
                                    : void calendars.disconnect({ provider })
                            }
                        />
                    ))}
                </div>
            )}
            {unit && leaving ? (
                <UnitDisconnectDialog
                    locale={locale}
                    name={unit.name}
                    provider={leaving}
                    onAnswer={({ purgeFuture }) => {
                        setLeaving(null);
                        void calendars
                            .disconnect({ provider: leaving, purgeFuture })
                            .then(() => keepFocus(leaving));
                    }}
                    onClose={() => setLeaving(null)}
                />
            ) : null}
        </section>
    );
}
