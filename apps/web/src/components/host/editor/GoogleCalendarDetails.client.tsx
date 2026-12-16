/**
 * @file GoogleCalendarDetails.client.tsx
 * @description Google-specific block of a connected provider row (HOS-3112):
 * which calendar is being read, the "no reservations found" notice, and the
 * calendar picker (radio list with each calendar's name and colour).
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
}

/** Calendar name + notice + picker for a connected Google row. */
export function GoogleCalendarDetails({
    t,
    connection,
    picker,
    disabled
}: GoogleCalendarDetailsProps) {
    const isPrimaryAlias = connection.externalCalendarId === 'primary';
    const currentName =
        connection.externalCalendarName ??
        (isPrimaryAlias
            ? t('host.properties.editor.calendarSync.picker.primaryName', 'Calendario principal')
            : (connection.externalCalendarId ?? ''));

    return (
        <div className={styles.details}>
            {currentName && (
                <p className={styles.current}>
                    <span className={styles.currentLabel}>
                        {t(
                            'host.properties.editor.calendarSync.picker.currentLabel',
                            'Calendario sincronizado:'
                        )}
                    </span>{' '}
                    <strong>{currentName}</strong>
                    {!picker.isOpen && (
                        <button
                            type="button"
                            className={styles.linkButton}
                            onClick={() => void picker.open()}
                            disabled={disabled}
                        >
                            {t(
                                'host.properties.editor.calendarSync.picker.change',
                                'Cambiar calendario'
                            )}
                        </button>
                    )}
                </p>
            )}

            {connection.noOccupancyFound && !picker.isOpen && (
                <CalendarSyncMessage
                    kind="warning"
                    compact
                >
                    {t(
                        'host.properties.editor.calendarSync.picker.noReservations',
                        'No encontramos reservas en este calendario. ¿Es el correcto?'
                    )}
                </CalendarSyncMessage>
            )}

            {picker.isOpen && (
                <fieldset
                    className={styles.picker}
                    disabled={picker.isSaving}
                >
                    <legend className={styles.legend}>
                        {t(
                            'host.properties.editor.calendarSync.picker.title',
                            'Elegí qué calendario sincronizar'
                        )}
                    </legend>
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
                    {picker.error && (
                        <CalendarSyncMessage
                            kind="error"
                            compact
                        >
                            {picker.error}
                        </CalendarSyncMessage>
                    )}
                    <div className={styles.pickerActions}>
                        <button
                            type="button"
                            className={styles.saveButton}
                            onClick={() => void picker.save()}
                            disabled={picker.isLoading || picker.draftId === null}
                        >
                            {picker.isSaving
                                ? t(
                                      'host.properties.editor.calendarSync.picker.saving',
                                      'Guardando y sincronizando...'
                                  )
                                : t(
                                      'host.properties.editor.calendarSync.picker.save',
                                      'Usar este calendario'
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
                </fieldset>
            )}
        </div>
    );
}
