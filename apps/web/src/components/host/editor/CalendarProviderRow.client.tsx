/**
 * @file CalendarProviderRow.client.tsx
 * @description One provider's connect/sync/disconnect row inside
 * `CalendarSyncPanel.client.tsx` (HOS-162 Phase 3 — Layer F).
 *
 * Split out of the panel to keep it under the 500-line project limit and to
 * make each provider's connect/connected UI independently testable. Handles
 * two distinct connect flows:
 * - **Google** — full-page OAuth round-trip (`onConnectGoogle`), no local form.
 * - **Airbnb / Booking.com / Other** — inline `.ics` feed URL form
 *   (`onConnectIcal`), no redirect; the parent surfaces a 400 validation
 *   error next to this row via `inlineError`.
 *
 * Once connected (any provider), the row looks identical: status, last sync
 * time, "Sync now", and "Disconnect" — **except** a connected iCal provider
 * whose `lastSyncStatus` is `'ERROR'` (a broken feed): that row additionally
 * surfaces the specific `lastErrorMessage` and re-renders the feed-URL form
 * so the host can re-paste a corrected URL in place, without having to
 * Disconnect first (judgment-day fix A3/#3 — Google already had an
 * equivalent "Reconectar" affordance for its own terminal-error state).
 */

import {
    AlertCircleIcon,
    CheckCircleIcon,
    ClockIcon,
    GoogleIcon,
    SynchronizeIcon
} from '@repo/icons';
import { ConnectIcalBodySchema, OccupancySourceEnum } from '@repo/schemas';
import { useState } from 'react';
import type { CalendarProviderConnectionStatus } from '@/lib/api/endpoints-protected';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format-utils';
import { useZodForm } from '@/lib/forms/use-zod-form';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { sourceFallbackLabel, sourceKeySuffix } from './CalendarDayCell.client';
import { CalendarSyncMessage } from './CalendarSyncMessage.client';
import styles from './CalendarSyncPanel.module.css';
import { GoogleCalendarDetails } from './GoogleCalendarDetails.client';
import { IcalFeedForm } from './IcalFeedForm.client';
import type { UseGoogleCalendarPickerResult } from './use-google-calendar-picker';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Which action is in flight for this row, if any. */
export type ProviderRowBusy = 'connecting' | 'syncing' | 'disconnecting' | null;

/** Props for CalendarProviderRow. */
export interface CalendarProviderRowProps {
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
    /** Which provider this row represents. */
    readonly provider: OccupancySourceEnum;
    /** The provider's current connection state, or `undefined` if never connected. */
    readonly connection: CalendarProviderConnectionStatus | undefined;
    readonly busy: ProviderRowBusy;
    /** Inline error from a failed `connect-ical`/sync/disconnect call, if any. */
    readonly inlineError: string | null;
    /** Inline result message from a successful sync/disconnect action, if any. */
    readonly inlineInfo: { readonly kind: 'success' | 'info'; readonly message: string } | null;
    /** Google only (HOS-3112) — the calendar picker state. */
    readonly googlePicker?: UseGoogleCalendarPickerResult;
    /** Google only — starts the OAuth round-trip. */
    readonly onConnectGoogle: () => void;
    /**
     * iCal providers only — connects the given feed URL. Resolves to whether the field
     * must be emptied: the address of a unit does not stay on screen once it was saved.
     */
    readonly onConnectIcal: (feedUrl: string) => Promise<boolean>;
    readonly onSync: () => void;
    readonly onDisconnect: () => void;
    /** The row belongs to a unit of a complex or hotel (HOS-55). @default false */
    readonly isUnit?: boolean;
    /** The plan lacks the calendars: the only action left is to disconnect. @default false */
    readonly isLocked?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** CSS module class for a provider's header dot indicator (Google uses a real icon instead). */
function providerDotClass(provider: OccupancySourceEnum): string {
    switch (provider) {
        case OccupancySourceEnum.AIRBNB:
            return styles.dotAirbnb;
        case OccupancySourceEnum.BOOKING:
            return styles.dotBooking;
        default:
            return styles.dotOther;
    }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/** One provider's connect/sync/disconnect row. */
export function CalendarProviderRow({
    locale,
    t,
    provider,
    connection,
    busy,
    inlineError,
    inlineInfo,
    googlePicker,
    onConnectGoogle,
    onConnectIcal,
    onSync,
    onDisconnect,
    isUnit = false,
    isLocked = false
}: CalendarProviderRowProps) {
    const isGoogle = provider === OccupancySourceEnum.GOOGLE_CALENDAR;
    const isConnected = connection?.connected ?? false;
    // A connected iCal (non-Google) provider whose last sync errored — the
    // host has no in-place way to fix it besides re-pasting the feed URL
    // (Disconnect + reconnect would also work, but this is the direct path).
    const isIcalBroken = !isGoogle && isConnected && connection?.lastSyncStatus === 'ERROR';
    // A calendar that was never chosen has nothing to read, so there is nothing to sync.
    const needsChoice = isUnit && isConnected && connection?.needsCalendarSelection === true;
    const isDisabled = busy !== null || (isUnit && googlePicker?.isSaving === true);
    const [feedUrl, setFeedUrl] = useState('');
    const { fieldErrors, validate, clearError } = useZodForm({ schema: ConnectIcalBodySchema, t });

    const providerLabel = t(
        `host.properties.editor.calendar.source.${sourceKeySuffix(provider)}`,
        sourceFallbackLabel(provider)
    );

    const lastSyncLabel = connection?.lastSyncAt
        ? formatDate({
              date: new Date(connection.lastSyncAt),
              locale,
              options: { dateStyle: 'medium', timeStyle: 'short' }
          })
        : null;

    const handleFeedUrlChange = (value: string) => {
        setFeedUrl(value);
        if (fieldErrors.feedUrl) {
            clearError('feedUrl');
        }
    };

    const handleConnectIcal = async () => {
        const trimmed = feedUrl.trim();
        const result = validate({ provider: sourceKeySuffix(provider), feedUrl: trimmed });
        if (!result.success) return;
        if (await onConnectIcal(trimmed)) setFeedUrl('');
    };

    // The specific reason a broken iCal feed failed, when the API provided
    // one — falls back to the generic connect-error copy otherwise.
    const icalBrokenMessage = connection?.lastErrorMessage
        ? `${t(
              'host.properties.editor.calendarSync.icalErrorPrefix',
              'No pudimos leer el calendario:'
          )} ${connection.lastErrorMessage}`
        : t(
              'host.properties.editor.calendarSync.connectIcalError',
              'No pudimos conectar ese calendario. Revisá la URL e intentá de nuevo.'
          );

    return (
        <div
            className={styles.providerCard}
            data-testid={`calendar-provider-row-${provider}`}
            // It takes the focus when the button that was pressed is not there any more.
            {...(isUnit ? { role: 'group', 'aria-label': providerLabel, tabIndex: -1 } : {})}
        >
            <div className={styles.providerHeader}>
                {isGoogle ? (
                    <GoogleIcon
                        size={16}
                        weight="regular"
                        aria-hidden="true"
                    />
                ) : (
                    <span
                        className={cn(styles.providerDot, providerDotClass(provider))}
                        aria-hidden="true"
                    />
                )}
                <span className={styles.providerTitle}>{providerLabel}</span>
                {isConnected && (
                    <span className={styles.connectedPill}>
                        {connection?.lastSyncStatus === 'ERROR' || needsChoice ? (
                            <AlertCircleIcon
                                size={12}
                                weight="fill"
                                aria-hidden="true"
                            />
                        ) : (
                            <CheckCircleIcon
                                size={12}
                                weight="fill"
                                aria-hidden="true"
                            />
                        )}
                        {needsChoice
                            ? t('accommodation-units.editor.calendar.connections.choose')
                            : connection?.requiresReconnect
                              ? t(
                                    'host.properties.editor.calendarSync.statusReconnect',
                                    'Hay que reconectar'
                                )
                              : connection?.lastSyncStatus === 'ERROR'
                                ? t(
                                      'host.properties.editor.calendarSync.statusError',
                                      'La última sincronización falló'
                                  )
                                : connection?.lastSyncStatus === 'OK'
                                  ? t(
                                        'host.properties.editor.calendarSync.statusOk',
                                        'Conectado y sincronizado'
                                    )
                                  : t(
                                        'host.properties.editor.calendarSync.statusPending',
                                        'Conectado, sincronización pendiente'
                                    )}
                    </span>
                )}
            </div>

            {isConnected ? (
                <div className={styles.connected}>
                    {lastSyncLabel && (
                        <p className={styles.lastSync}>
                            <ClockIcon
                                size={14}
                                weight="regular"
                                aria-hidden="true"
                            />
                            {t(
                                'host.properties.editor.calendarSync.lastSyncAt',
                                'Última sincronización:'
                            )}{' '}
                            {lastSyncLabel}
                        </p>
                    )}

                    {isGoogle && connection && googlePicker && !isLocked && (
                        <GoogleCalendarDetails
                            t={t}
                            connection={connection}
                            picker={googlePicker}
                            disabled={isDisabled}
                            hasRowError={inlineError !== null}
                            onReconnect={isUnit ? onConnectGoogle : undefined}
                        />
                    )}

                    {isIcalBroken && (
                        <p
                            className={styles.rowError}
                            role="alert"
                        >
                            {icalBrokenMessage}
                        </p>
                    )}

                    <div className={styles.actions}>
                        {!isLocked && !needsChoice && (
                            <button
                                type="button"
                                className={styles.primaryButton}
                                onClick={onSync}
                                disabled={isDisabled}
                            >
                                <SynchronizeIcon
                                    size={16}
                                    weight="regular"
                                    aria-hidden="true"
                                />
                                {busy === 'syncing'
                                    ? t(
                                          'host.properties.editor.calendarSync.syncing',
                                          'Sincronizando...'
                                      )
                                    : t(
                                          'host.properties.editor.calendarSync.syncNow',
                                          'Sincronizar ahora'
                                      )}
                            </button>
                        )}
                        {isGoogle && !isLocked && connection?.lastSyncStatus === 'ERROR' && (
                            <button
                                type="button"
                                className={styles.primaryButton}
                                onClick={onConnectGoogle}
                                disabled={isDisabled}
                            >
                                {t('host.properties.editor.calendarSync.reconnect', 'Reconectar')}
                            </button>
                        )}
                        <button
                            type="button"
                            className={styles.dangerButton}
                            onClick={onDisconnect}
                            disabled={isDisabled}
                        >
                            {busy === 'disconnecting'
                                ? t(
                                      'host.properties.editor.calendarSync.disconnecting',
                                      'Desconectando...'
                                  )
                                : t(
                                      'host.properties.editor.calendarSync.disconnect',
                                      'Desconectar'
                                  )}
                        </button>
                    </div>

                    {isIcalBroken && !isLocked && (
                        <IcalFeedForm
                            t={t}
                            provider={provider}
                            feedUrl={feedUrl}
                            onFeedUrlChange={handleFeedUrlChange}
                            onSubmitFeed={() => void handleConnectIcal()}
                            busy={busy}
                            submitLabel={t(
                                'host.properties.editor.calendarSync.reconnectIcal',
                                'Reconectar'
                            )}
                            submitBusyLabel={t(
                                'host.properties.editor.calendarSync.connectingSyncing',
                                'Conectando y sincronizando...'
                            )}
                            helpText={t(
                                'host.properties.editor.calendarSync.reconnectIcalHelp',
                                'Volvé a pegar la URL corregida del calendario para reconectarlo.'
                            )}
                            feedUrlError={fieldErrors.feedUrl}
                        />
                    )}
                </div>
            ) : isLocked ? null : isGoogle ? (
                <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={onConnectGoogle}
                    disabled={isDisabled}
                >
                    <GoogleIcon
                        size={16}
                        weight="regular"
                        aria-hidden="true"
                    />
                    {busy === 'connecting'
                        ? t('host.properties.editor.calendarSync.connecting', 'Conectando...')
                        : t(
                              'host.properties.editor.calendarSync.connect',
                              'Conectar Google Calendar'
                          )}
                </button>
            ) : (
                <IcalFeedForm
                    t={t}
                    provider={provider}
                    feedUrl={feedUrl}
                    onFeedUrlChange={handleFeedUrlChange}
                    onSubmitFeed={() => void handleConnectIcal()}
                    busy={busy}
                    submitLabel={t('host.properties.editor.calendarSync.connectIcal', 'Conectar')}
                    submitBusyLabel={t(
                        'host.properties.editor.calendarSync.connectingSyncing',
                        'Conectando y sincronizando...'
                    )}
                    helpText={t(
                        'host.properties.editor.calendarSync.feedUrlHelp',
                        'Pegá la URL de exportación del calendario en formato iCal (.ics) de esa plataforma.'
                    )}
                    feedUrlError={fieldErrors.feedUrl}
                />
            )}

            {inlineError && (
                <CalendarSyncMessage
                    kind="error"
                    compact
                >
                    {inlineError}
                </CalendarSyncMessage>
            )}
            {inlineInfo && (
                <CalendarSyncMessage
                    kind={inlineInfo.kind}
                    compact
                >
                    {inlineInfo.message}
                </CalendarSyncMessage>
            )}
        </div>
    );
}
