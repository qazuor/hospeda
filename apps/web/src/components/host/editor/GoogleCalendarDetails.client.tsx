/**
 * @file GoogleCalendarDetails.client.tsx
 * @description Google-specific block of a connected provider row (HOS-3112):
 * which calendar is being read, which events block days (HOS-4604), the "no
 * reservations found" and "access lost" notices, and the picker for both.
 *
 * @module components/host/editor/GoogleCalendarDetails
 */

import type { CalendarProviderConnectionStatus } from '@/lib/api/endpoints-protected';
import type { TranslationFn } from '@/lib/i18n';
import { CalendarSyncMessage } from './CalendarSyncMessage.client';
import styles from './GoogleCalendarDetails.module.css';
import type { UseGoogleCalendarPickerResult } from './use-google-calendar-picker';

/** Props for GoogleCalendarDetails. */
export interface GoogleCalendarDetailsProps {
    readonly t: TranslationFn;
    readonly connection: CalendarProviderConnectionStatus;
    readonly picker: UseGoogleCalendarPickerResult;
    /** Another action (sync, disconnect...) is in flight. */
    readonly disabled: boolean;
    /** The row already shows an action error, so the standing notice stays out. */
    readonly hasRowError: boolean;
    /**
     * Gives the permission again. Only for a unit (HOS-55), whose status does not say which
     * calendar it reads: the name may be an email address.
     */
    readonly onReconnect?: () => void;
}

/** Calendar name + notice + picker for a connected Google row. */
export function GoogleCalendarDetails({
    t,
    connection,
    picker,
    disabled,
    hasRowError,
    onReconnect
}: GoogleCalendarDetailsProps) {
    const isUnit = onReconnect !== undefined;
    const needsChoice = isUnit && connection.needsCalendarSelection === true;
    const isPrimaryAlias = connection.externalCalendarId === 'primary';
    // HOS-4604: without a known name, never fall back to the internal id.
    const currentName =
        connection.externalCalendarName ??
        (isPrimaryAlias
            ? t('host.properties.editor.calendarSync.picker.primaryName', 'Calendario principal')
            : t('host.properties.editor.calendarSync.picker.unknownName', 'Calendario de Google'));
    const storedScope = connection.eventScope ?? 'ALL';
    const shownScope = picker.draftScope ?? storedScope;
    const scopeOptions = [
        {
            value: 'ALL' as const,
            label: t('host.properties.editor.calendarSync.picker.scopeAll', 'Todos los eventos')
        },
        {
            value: 'BUSY_ONLY' as const,
            label: t(
                'host.properties.editor.calendarSync.picker.scopeBusyOnly',
                'Sólo los marcados como Ocupado'
            )
        }
    ];
    const scopeLegend = t(
        'host.properties.editor.calendarSync.picker.scopeTitle',
        'Qué eventos bloquean días'
    );

    return (
        <div className={styles.details}>
            {connection.requiresReconnect && !hasRowError && (
                <CalendarSyncMessage
                    kind="warning"
                    compact
                >
                    {t(
                        'host.properties.editor.calendarSync.syncReconnect',
                        'Se perdió el acceso a tu Google Calendar. Reconectá para seguir sincronizando.'
                    )}
                </CalendarSyncMessage>
            )}

            {!isUnit && (
                <p className={styles.current}>
                    <span className={styles.currentLabel}>
                        {t(
                            'host.properties.editor.calendarSync.picker.currentLabel',
                            'Calendario sincronizado:'
                        )}
                    </span>{' '}
                    <strong>{currentName}</strong>
                </p>
            )}
            <p className={styles.current}>
                <span className={styles.currentLabel}>{`${scopeLegend}:`}</span>{' '}
                <strong>
                    {scopeOptions.find((option) => option.value === storedScope)?.label}
                </strong>
                {!picker.isOpen && (
                    <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() => void picker.open()}
                        disabled={disabled}
                    >
                        {needsChoice
                            ? t('accommodation-units.editor.calendar.connections.chooseAction')
                            : t(
                                  'host.properties.editor.calendarSync.picker.change',
                                  'Cambiar calendario o eventos'
                              )}
                    </button>
                )}
            </p>

            {connection.noOccupancyFound && !picker.isOpen && (
                <CalendarSyncMessage
                    kind="warning"
                    compact
                >
                    {t(
                        'host.properties.editor.calendarSync.picker.noReservations',
                        'No encontramos reservas en este calendario. ¿Es el correcto?'
                    )}
                    {storedScope === 'BUSY_ONLY' &&
                        ` ${t(
                            'host.properties.editor.calendarSync.picker.noReservationsBusyOnly',
                            'Los eventos marcados como «Disponible» no se cargan.'
                        )}`}
                </CalendarSyncMessage>
            )}

            {picker.isOpen && (
                <div className={styles.picker}>
                    <fieldset
                        className={styles.group}
                        disabled={picker.isSaving}
                    >
                        <legend className={styles.legend}>
                            {t(
                                'host.properties.editor.calendarSync.picker.title',
                                'Elegí qué calendario sincronizar'
                            )}
                        </legend>
                        {picker.isStoredMissing && (
                            <CalendarSyncMessage
                                kind="warning"
                                compact
                            >
                                {t(
                                    'host.properties.editor.calendarSync.picker.storedMissing',
                                    'El calendario que se estaba usando ya no aparece en tu cuenta. Elegí cuál usar.'
                                )}
                            </CalendarSyncMessage>
                        )}
                        {picker.isLoading ? (
                            <p className={styles.hint}>
                                {t(
                                    'host.properties.editor.calendarSync.picker.loading',
                                    'Cargando tus calendarios...'
                                )}
                            </p>
                        ) : (
                            <ul className={styles.list}>
                                {picker.calendars.map((calendar) => (
                                    <li key={calendar.id}>
                                        <label className={styles.option}>
                                            <input
                                                type="radio"
                                                name="google-calendar-choice"
                                                value={calendar.id}
                                                checked={picker.draftId === calendar.id}
                                                onChange={() => picker.select(calendar.id)}
                                            />
                                            <span
                                                className={styles.swatch}
                                                style={
                                                    calendar.color
                                                        ? { backgroundColor: calendar.color }
                                                        : undefined
                                                }
                                                aria-hidden="true"
                                            />
                                            <span className={styles.name}>{calendar.name}</span>
                                            {calendar.primary && (
                                                <span className={styles.badge}>
                                                    {t(
                                                        'host.properties.editor.calendarSync.picker.primaryBadge',
                                                        'Principal'
                                                    )}
                                                </span>
                                            )}
                                        </label>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </fieldset>
                    <fieldset
                        className={styles.group}
                        disabled={picker.isSaving}
                        aria-describedby="google-calendar-scope-hint"
                    >
                        <legend className={styles.legend}>{scopeLegend}</legend>
                        {scopeOptions.map((option) => (
                            <label
                                key={option.value}
                                className={styles.option}
                            >
                                <input
                                    type="radio"
                                    name="google-calendar-event-scope"
                                    value={option.value}
                                    checked={shownScope === option.value}
                                    onChange={() => picker.selectScope(option.value)}
                                />
                                <span className={styles.name}>{option.label}</span>
                            </label>
                        ))}
                        <p
                            id="google-calendar-scope-hint"
                            className={styles.hint}
                        >
                            {t(
                                'host.properties.editor.calendarSync.picker.scopeHint',
                                'Bloquean los eventos de día completo o que terminan otro día. Con «Todos los eventos» también cuentan los recordatorios y cumpleaños de día completo que cargaste a mano. Los que Google crea solo nunca bloquean.'
                            )}
                        </p>
                    </fieldset>
                    {picker.error && (
                        <CalendarSyncMessage
                            kind="error"
                            compact
                        >
                            {picker.error}
                        </CalendarSyncMessage>
                    )}
                    {picker.needsReconnect && onReconnect && (
                        <button
                            type="button"
                            className={styles.saveButton}
                            onClick={onReconnect}
                            disabled={disabled}
                        >
                            {t('host.properties.editor.calendarSync.reconnect', 'Reconectar')}
                        </button>
                    )}
                    <div className={styles.pickerActions}>
                        <button
                            type="button"
                            className={styles.saveButton}
                            onClick={() => void picker.save()}
                            disabled={
                                picker.isSaving || picker.isLoading || picker.draftId === null
                            }
                        >
                            {picker.isSaving
                                ? t(
                                      'host.properties.editor.calendarSync.picker.saving',
                                      'Guardando y sincronizando...'
                                  )
                                : t(
                                      'host.properties.editor.calendarSync.picker.save',
                                      'Guardar y sincronizar'
                                  )}
                        </button>
                        <button
                            type="button"
                            className={styles.linkButton}
                            onClick={picker.close}
                            disabled={picker.isSaving}
                        >
                            {t('host.properties.editor.calendarSync.picker.cancel', 'Cancelar')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
