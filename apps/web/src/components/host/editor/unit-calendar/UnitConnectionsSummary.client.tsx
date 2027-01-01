/**
 * @file UnitConnectionsSummary.client.tsx
 * @description Which units of a complex or hotel have calendars connected and how each one is, a
 * row per unit (HOS-55). Each row opens the calendars of its unit. It also answers the address of
 * the page: the unit of a failure email, and the way back from Google.
 */

import type { OwnerUnit } from '@repo/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { ErrorState } from '@/components/account/ui/ErrorState';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import type { GoogleReturn } from '../calendar-panel-unit';
import { describeConnections } from '../units/unit-calendar-links';
import type { UnitWords } from '../units/unit-words';
import { clearCalendarReturn, readCalendarReturn } from './calendar-return-params';
import { UnitConnectionsDrawer } from './UnitConnectionsDrawer.client';
import styles from './unit-connections.module.css';
import { useUnitConnections } from './use-unit-connections';

const ROOT = 'accommodation-units.editor.calendar.connections';

/** Props of {@link UnitConnectionsSummary}. */
export interface UnitConnectionsSummaryProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** The name of the listing, to tell its units from the ones of another. */
    readonly listingName?: string;
    /** Every unit of the listing, whatever the calendar is filtered by. */
    readonly units: readonly OwnerUnit[];
    readonly words: UnitWords;
    /** The occupied dates may have changed. */
    readonly onSynced: () => void;
}

/** The unit whose calendars are open. */
interface OpenUnit {
    readonly id: string;
    readonly googleReturn?: GoogleReturn;
}

/**
 * The calendars of the units.
 *
 * @param props - See {@link UnitConnectionsSummaryProps}.
 */
export function UnitConnectionsSummary({
    locale,
    accommodationId,
    listingName,
    units,
    words,
    onSynced
}: UnitConnectionsSummaryProps) {
    const { t } = createTranslations(locale);
    const { connections, hasError, reload } = useUnitConnections({ accommodationId });
    const [arrival] = useState(readCalendarReturn);
    // A unit that is not of this listing opens nothing, and nothing is said about it.
    const [isArrivalKnown] = useState(() => units.some(({ id }) => id === arrival.unitId));
    const [open, setOpen] = useState<OpenUnit | null>(() =>
        arrival.unitId !== null && isArrivalKnown
            ? { id: arrival.unitId, googleReturn: arrival.googleReturn ?? undefined }
            : null
    );
    const listRef = useRef<HTMLUListElement>(null);
    /** The unit whose row takes the focus when its calendars close. */
    const returnIdRef = useRef<string | null>(open?.id ?? null);
    const unit = units.find(({ id }) => id === open?.id);
    const openId = unit?.id;
    const openName = unit?.name;
    const googleReturn = open?.googleReturn;
    const panelUnit = useMemo(
        () =>
            openId === undefined || openName === undefined
                ? null
                : { id: openId, name: openName, listingName, googleReturn },
        [openId, openName, listingName, googleReturn]
    );

    useEffect(clearCalendarReturn, []);

    // Opened from the address there is no button to go back to, so the row is looked up.
    useEffect(() => {
        if (openId !== undefined || returnIdRef.current === null) return;
        listRef.current
            ?.querySelector<HTMLElement>(`[data-unit="${returnIdRef.current}"]`)
            ?.focus();
        returnIdRef.current = null;
    }, [openId]);

    const handleChanged = useCallback(() => {
        void reload();
        onSynced();
    }, [reload, onSynced]);

    return (
        <div className={styles.summary}>
            {arrival.isUnitGone ? (
                <Alert
                    tone="warning"
                    locale={locale}
                >
                    {t(`${ROOT}.result.unitGone.${words.gender}`, undefined, { noun: words.noun })}
                </Alert>
            ) : null}
            {arrival.googleReturn === 'error' && !isArrivalKnown ? (
                <Alert
                    tone="danger"
                    locale={locale}
                >
                    {t(
                        'host.properties.editor.calendarSync.connectErrorBanner',
                        'No pudimos conectar tu Google Calendar. Probá de nuevo.'
                    )}
                </Alert>
            ) : null}
            {units.length > 0 ? (
                <>
                    <h3 className={styles.title}>{t(`${ROOT}.title`)}</h3>
                    <p className={styles.text}>
                        {t(`${ROOT}.description`, undefined, { noun: words.noun })}
                    </p>
                    {hasError ? (
                        <ErrorState
                            variant="inline"
                            locale={locale}
                            description={t(`${ROOT}.loadError`)}
                            onRetry={reload}
                        />
                    ) : null}
                    <ul
                        ref={listRef}
                        className={styles.list}
                    >
                        {units.map(({ id, name }) => (
                            <li
                                key={id}
                                className={styles.row}
                            >
                                <div className={styles.facts}>
                                    <p className={styles.name}>{name}</p>
                                    {connections
                                        ? describeConnections({
                                              connections: connections.get(id) ?? [],
                                              gender: words.gender,
                                              locale,
                                              t
                                          }).map((line) => (
                                              <p
                                                  key={line}
                                                  className={styles.text}
                                              >
                                                  {line}
                                              </p>
                                          ))
                                        : null}
                                </div>
                                <Button
                                    variant="secondary"
                                    size="lg"
                                    data-unit={id}
                                    aria-label={t(`${ROOT}.openOf`, undefined, { name })}
                                    onClick={() => {
                                        returnIdRef.current = id;
                                        setOpen({ id });
                                    }}
                                >
                                    {t(`${ROOT}.open`)}
                                </Button>
                            </li>
                        ))}
                    </ul>
                </>
            ) : null}
            {panelUnit ? (
                <UnitConnectionsDrawer
                    key={panelUnit.id}
                    locale={locale}
                    accommodationId={accommodationId}
                    unit={panelUnit}
                    onChanged={handleChanged}
                    onClose={() => setOpen(null)}
                />
            ) : null}
        </div>
    );
}
