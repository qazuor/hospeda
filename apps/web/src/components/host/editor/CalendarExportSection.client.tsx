/**
 * @file CalendarExportSection.client.tsx
 * @description Owner block to export an accommodation's blocked dates as a
 * secret iCal URL that Airbnb, Booking or Google can subscribe to (HOS-2588).
 *
 * Rendered below the import panel inside the calendar sync dialog, so it is
 * only reachable for a host whose plan grants `can_sync_external_calendar`.
 *
 * The URL is a secret and lives ONLY in this component's memory: the status
 * endpoint never returns it, it is not put in HTML, props, storage or logs,
 * and it is dropped when the dialog closes. A lost URL is regenerated, which
 * invalidates the previous one (inline confirmation first).
 *
 * With a `unit` it exports only the dates of that unit of a complex or hotel
 * (HOS-55), with its own URL.
 *
 * @module components/host/editor/CalendarExportSection
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import type { CalendarExportStatus } from '@/lib/api/endpoints-protected';
import { accommodationCalendarExportApi } from '@/lib/api/endpoints-protected';
import {
    type CalendarExportClient,
    createUnitCalendarExportApi
} from '@/lib/api/unit-calendar-endpoints';
import { visibleApiMessage } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './CalendarExportSection.module.css';
import { CalendarSyncMessage } from './CalendarSyncMessage.client';
import type { CalendarPanelUnit } from './calendar-panel-unit';
import { mayHaveHappened } from './units/unit-write-outcome';

/** Props for CalendarExportSection. */
export interface CalendarExportSectionProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** The unit to export. Without it, the whole listing. */
    readonly unit?: CalendarPanelUnit;
    /**
     * Whether the owner's plan grants issuing and regenerating. A downgraded
     * owner still sees the status and can revoke, but gets neither action
     * that would mint a new URL. @default true
     */
    readonly canIssue?: boolean;
}

type Busy = 'issuing' | 'revoking' | null;
type Feedback = { readonly kind: 'success' | 'error' | 'info'; readonly message: string };

/**
 * iCal export block: status, copy-on-issue, confirmed regeneration and revoke.
 */
export function CalendarExportSection({
    locale,
    accommodationId,
    unit,
    canIssue = true
}: CalendarExportSectionProps) {
    // Stable `t` identity: the load effect depends on it (see CalendarSyncPanel).
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const unitId = unit?.id;
    const client = useMemo<CalendarExportClient>(
        () =>
            unitId === undefined
                ? accommodationCalendarExportApi
                : createUnitCalendarExportApi({ unitId }),
        [unitId]
    );

    const [status, setStatus] = useState<CalendarExportStatus | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [busy, setBusy] = useState<Busy>(null);
    const [feedback, setFeedback] = useState<Feedback | null>(null);
    const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
    /** The secret URL, kept only in memory, only right after issuing. */
    const [url, setUrl] = useState<string | null>(null);
    const urlInputRef = useRef<HTMLInputElement>(null);
    /** State is late for two clicks in a row. */
    const inFlightRef = useRef(false);

    const loadStatus = useCallback(async () => {
        const result = await client.status({ id: accommodationId });
        if (result.ok) {
            setStatus(result.data);
            return result.data;
        }
        setStatus(null);
        setFeedback({
            kind: 'error',
            message: t(
                'host.properties.editor.calendarExport.loadError',
                'No pudimos cargar el estado de la exportación. Probá de nuevo más tarde.'
            )
        });
        return null;
    }, [accommodationId, client, t]);

    useEffect(() => {
        let cancelled = false;
        setIsLoading(true);
        loadStatus().finally(() => {
            if (!cancelled) setIsLoading(false);
        });
        return () => {
            cancelled = true;
        };
    }, [loadStatus]);

    /** Nothing was read: a link may exist, and issuing one now would silently kill it. */
    const isUnknown = !isLoading && status === null;

    const handleRetry = useCallback(async () => {
        setFeedback(null);
        setIsLoading(true);
        await loadStatus();
        setIsLoading(false);
    }, [loadStatus]);

    const handleIssue = useCallback(async () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        setBusy('issuing');
        setFeedback(null);
        setConfirmingRegenerate(false);
        const result = await client.issue({ id: accommodationId });
        if (result.ok) {
            setUrl(result.data.url);
            setStatus({
                active: true,
                issuedAt: result.data.issuedAt,
                rotatedAt: result.data.rotatedAt
            });
        } else if (unitId !== undefined && mayHaveHappened(result.error)) {
            // The URL travels once: if it was issued, nobody saw it and only a new one helps.
            setUrl(null);
            if (await loadStatus()) {
                setFeedback({
                    kind: 'error',
                    message: t('accommodation-units.editor.calendar.connections.exportUnconfirmed')
                });
            }
        } else {
            setFeedback({
                kind: 'error',
                message:
                    visibleApiMessage({ error: result.error }) ||
                    t(
                        'host.properties.editor.calendarExport.issueError',
                        'No pudimos generar el link. Probá de nuevo.'
                    )
            });
        }
        inFlightRef.current = false;
        setBusy(null);
    }, [accommodationId, client, loadStatus, t, unitId]);

    const handleRevoke = useCallback(async () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        setBusy('revoking');
        setFeedback(null);
        setConfirmingRegenerate(false);
        const result = await client.revoke({ id: accommodationId });
        const isUncertain = !result.ok && unitId !== undefined && mayHaveHappened(result.error);
        const now = isUncertain ? await loadStatus() : null;
        if (result.ok || now?.active === false) {
            setUrl(null);
            setStatus({ active: false, issuedAt: status?.issuedAt ?? null, rotatedAt: null });
            setFeedback({
                kind: 'info',
                message: t(
                    'host.properties.editor.calendarExport.revoked',
                    'Desactivamos el link. Los calendarios que lo usaban dejan de actualizarse.'
                )
            });
        } else {
            setFeedback({
                kind: 'error',
                message: t(
                    'host.properties.editor.calendarExport.revokeError',
                    'No pudimos desactivar el link. Probá de nuevo.'
                )
            });
        }
        inFlightRef.current = false;
        setBusy(null);
    }, [accommodationId, client, loadStatus, status, t, unitId]);

    const handleCopy = useCallback(async () => {
        if (!url) return;
        try {
            await navigator.clipboard.writeText(url);
            setFeedback({
                kind: 'success',
                message: t('host.properties.editor.calendarExport.copied', 'Link copiado.')
            });
        } catch {
            // No clipboard permission: select the text so the host can copy by hand.
            urlInputRef.current?.select();
            setFeedback({
                kind: 'info',
                message: t(
                    'host.properties.editor.calendarExport.copyManual',
                    'No pudimos copiarlo solo. Seleccionamos el link: copialo con Ctrl+C.'
                )
            });
        }
    }, [url, t]);

    const isActive = status?.active === true;
    const isBusy = busy !== null;

    return (
        <section
            className={styles.section}
            aria-label={t('host.properties.editor.calendarExport.title', 'Exportar tu calendario')}
        >
            <h3 className={styles.title}>
                {t('host.properties.editor.calendarExport.title', 'Exportar tu calendario')}
            </h3>
            <p className={styles.text}>
                {t(
                    'host.properties.editor.calendarExport.description',
                    'Generá un link privado para que Airbnb, Booking.com o Google Calendar lean las fechas que bloqueaste en Hospeda.'
                )}
            </p>
            <p className={styles.text}>
                {t(
                    'host.properties.editor.calendarExport.manualOnly',
                    'Solo se exportan las fechas que bloqueaste a mano acá. Las fechas que vienen de otros calendarios no se vuelven a exportar.'
                )}
            </p>

            {feedback && (
                <CalendarSyncMessage kind={feedback.kind}>{feedback.message}</CalendarSyncMessage>
            )}

            {isLoading ? (
                <p className={styles.text}>
                    {t('host.properties.editor.calendarExport.loading', 'Cargando...')}
                </p>
            ) : isUnknown ? (
                <div className={styles.actions}>
                    <Button
                        variant="secondary"
                        disabled={isBusy}
                        onClick={handleRetry}
                    >
                        {t('host.properties.error.retry', 'Reintentar')}
                    </Button>
                </div>
            ) : (
                <>
                    <p className={styles.status}>
                        {isActive
                            ? t('host.properties.editor.calendarExport.statusActive', 'Link activo')
                            : t(
                                  'host.properties.editor.calendarExport.statusInactive',
                                  'Sin link activo'
                              )}
                        {isActive && status?.rotatedAt
                            ? ` · ${t(
                                  'host.properties.editor.calendarExport.generatedOn',
                                  'generado el'
                              )} ${formatDate({ date: status.rotatedAt, locale })}`
                            : ''}
                    </p>

                    {url && (
                        <>
                            <CalendarSyncMessage kind="warning">
                                {t(
                                    'host.properties.editor.calendarExport.urlWarning',
                                    'Copiá el link ahora: no lo vamos a mostrar de nuevo. Si lo perdés, generá uno nuevo y el anterior deja de funcionar.'
                                )}
                            </CalendarSyncMessage>
                            <div className={styles.urlRow}>
                                <input
                                    ref={urlInputRef}
                                    className={styles.urlInput}
                                    type="text"
                                    readOnly
                                    value={url}
                                    aria-label={t(
                                        'host.properties.editor.calendarExport.urlLabel',
                                        'Link de exportación del calendario'
                                    )}
                                    onFocus={(event) => event.currentTarget.select()}
                                />
                                <Button
                                    variant="secondary"
                                    onClick={handleCopy}
                                >
                                    {t('host.properties.editor.calendarExport.copy', 'Copiar link')}
                                </Button>
                            </div>
                        </>
                    )}

                    {confirmingRegenerate && (
                        <CalendarSyncMessage kind="warning">
                            {t(
                                'host.properties.editor.calendarExport.regenerateConfirm',
                                'Al generar un link nuevo, el anterior deja de funcionar y vas a tener que actualizarlo en cada calendario donde lo usabas. ¿Seguimos?'
                            )}
                        </CalendarSyncMessage>
                    )}

                    <div className={styles.actions}>
                        {canIssue && !isActive && (
                            <Button
                                variant="primary"
                                loading={busy === 'issuing'}
                                disabled={isBusy}
                                onClick={handleIssue}
                            >
                                {t('host.properties.editor.calendarExport.create', 'Generar link')}
                            </Button>
                        )}
                        {canIssue && isActive && !confirmingRegenerate && (
                            <Button
                                variant="secondary"
                                disabled={isBusy}
                                onClick={() => setConfirmingRegenerate(true)}
                            >
                                {t(
                                    'host.properties.editor.calendarExport.regenerate',
                                    'Generar link nuevo'
                                )}
                            </Button>
                        )}
                        {canIssue && isActive && confirmingRegenerate && (
                            <>
                                <Button
                                    variant="danger"
                                    loading={busy === 'issuing'}
                                    disabled={isBusy}
                                    onClick={handleIssue}
                                >
                                    {t(
                                        'host.properties.editor.calendarExport.regenerateAction',
                                        'Sí, generar link nuevo'
                                    )}
                                </Button>
                                <Button
                                    variant="ghost"
                                    disabled={isBusy}
                                    onClick={() => setConfirmingRegenerate(false)}
                                >
                                    {t('host.properties.editor.calendarExport.cancel', 'Cancelar')}
                                </Button>
                            </>
                        )}
                        {isActive && (
                            <Button
                                variant="danger-ghost"
                                loading={busy === 'revoking'}
                                disabled={isBusy}
                                onClick={handleRevoke}
                            >
                                {t(
                                    'host.properties.editor.calendarExport.revoke',
                                    'Desactivar link'
                                )}
                            </Button>
                        )}
                    </div>
                </>
            )}

            <p className={styles.text}>
                {t(
                    'host.properties.editor.calendarExport.instructionsIntro',
                    'Pegá el link en el calendario que quieras mantener al día:'
                )}
            </p>
            <ul className={styles.instructions}>
                <li>
                    {t(
                        'host.properties.editor.calendarExport.instructionsAirbnb',
                        'Airbnb: Calendario, Disponibilidad, Conectar calendarios, Importar calendario.'
                    )}
                </li>
                <li>
                    {t(
                        'host.properties.editor.calendarExport.instructionsBooking',
                        'Booking.com: Tarifas y disponibilidad, Sincronizar calendarios, Importar calendario.'
                    )}
                </li>
                <li>
                    {t(
                        'host.properties.editor.calendarExport.instructionsGoogle',
                        'Google Calendar: Otros calendarios, Desde URL.'
                    )}
                </li>
            </ul>
            <p className={styles.text}>
                {t(
                    'host.properties.editor.calendarExport.delayNote',
                    'Cada plataforma actualiza el calendario a su propio ritmo, y puede tardar varias horas en reflejar un cambio.'
                )}
            </p>
            <p className={styles.text}>
                {t(
                    'host.properties.editor.calendarExport.loopWarning',
                    'No importes este mismo link de vuelta en Hospeda: las fechas que borres podrían quedar bloqueadas.'
                )}
            </p>
        </section>
    );
}
