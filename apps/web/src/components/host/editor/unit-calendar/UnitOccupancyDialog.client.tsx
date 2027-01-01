/**
 * @file UnitOccupancyDialog.client.tsx
 * @description One occupancy of the calendar of a complex or hotel (HOS-55). What the owner entered
 * can be removed; what came from another calendar is only for reading.
 *
 * The dates and the note are not edited here. The API frees nights and takes nights in two
 * requests, and between them the unit would be free for anybody else, with the change lost if the
 * second one fails. Until there is a single request for it, the dialog says to remove and mark
 * again, which the owner sees happen.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { KeyValueList } from '@/components/account/ui/KeyValueList';
import { unitOccupancyApi } from '@/lib/api/unit-occupancy-endpoints';
import { translateApiError } from '@/lib/api-errors';
import type { DateKey } from '@/lib/calendar/occupancy-calendar-grid';
import type { UnitOccupancy } from '@/lib/calendar/unit-occupancy-bars';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { mayHaveHappened } from '../units/unit-write-outcome';
import styles from './unit-calendar-dialogs.module.css';
import { formatDayKey, formatStayDates, nameSource } from './unit-calendar-text';

const ROOT = 'accommodation-units.editor.calendar';
const COMMON_ROOT = 'host.properties.editor.calendar';

/** Props of {@link UnitOccupancyDialog}. */
export interface UnitOccupancyDialogProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly occupancy: UnitOccupancy;
    /** The name of its unit. */
    readonly name: string;
    /** The unit is sold by the bed. */
    readonly isDorm: boolean;
    /** The nights were freed. Receives what to tell the owner. */
    readonly onRemoved: (message: string) => void;
    /** The calendar was read again and this is not there any more. */
    readonly isGone: boolean;
    /**
     * The request failed: the calendar on screen may be old. A long stay goes in parts, and
     * `freedUntil` is where the ones that were freed end.
     */
    readonly onStale: (input?: { readonly freedUntil?: DateKey }) => void;
    readonly onClose: () => void;
}

/**
 * The occupancy.
 *
 * @param props - See {@link UnitOccupancyDialogProps}.
 */
export function UnitOccupancyDialog({
    locale,
    accommodationId,
    occupancy: { unitId, source, title, note, startKey, checkOutKey },
    name,
    isDorm,
    isGone,
    onRemoved,
    onStale,
    onClose
}: UnitOccupancyDialogProps) {
    const { t } = createTranslations(locale);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** State is late for two clicks in a row. */
    const isSavingRef = useRef(false);
    /** What to say if reading the calendar again shows that the lost request did remove it. */
    const [lostMessage, setLostMessage] = useState<string | null>(null);
    const isManual = source === OccupancySourceEnum.MANUAL;
    const origin = nameSource({ source, t });
    const facts = [
        { key: 'arrive', label: t(`${ROOT}.stay.arrive`), date: startKey },
        { key: 'leave', label: t(`${ROOT}.stay.leave`), date: checkOutKey }
    ].map(({ key, label, date }) => ({
        key,
        label,
        value: formatDayKey({ dateKey: date, locale, withYear: true })
    }));
    const text = isManual
        ? { key: 'note', label: t(`${ROOT}.stay.note`), value: note }
        : { key: 'event', label: t(`${COMMON_ROOT}.eventDetails.eventLabel`), value: title };

    useEffect(() => {
        if (isGone && lostMessage !== null) onRemoved(lostMessage);
    }, [isGone, lostMessage, onRemoved]);

    async function remove(): Promise<void> {
        if (isSavingRef.current) return;
        isSavingRef.current = true;
        setLostMessage(null);
        setIsSaving(true);
        setError(null);
        const result = await unitOccupancyApi.free({
            accommodationId,
            unitId,
            from: startKey,
            to: checkOutKey
        });
        isSavingRef.current = false;
        setIsSaving(false);
        const removed = t(`${ROOT}.stay.${isDorm ? 'removedDorm' : 'removed'}`, undefined, {
            name,
            dates: formatStayDates({ from: startKey, to: checkOutKey, locale, t })
        });
        if (!result.ok) {
            const { freedUntil } = result;
            if (freedUntil) {
                // The rest may be out of the month on screen, so not seeing it proves nothing.
                setError(
                    t(`${ROOT}.stay.partly`, undefined, {
                        date: formatDayKey({ dateKey: freedUntil, locale, withYear: true })
                    })
                );
                onStale({ freedUntil });
                return;
            }
            if (mayHaveHappened(result.error)) setLostMessage(removed);
            setError(
                mayHaveHappened(result.error)
                    ? t(`${ROOT}.stay.unconfirmed`)
                    : translateApiError({
                          error: result.error,
                          t,
                          fallback: t(`${ROOT}.stay.error`)
                      })
            );
            onStale();
            return;
        }
        // Another calendar may hold some of those nights too: then the unit is not free.
        const others = new Set(
            result.data.occupancy.map((row) => nameSource({ source: row.source, t }))
        );
        onRemoved(
            others.size > 0
                ? t(`${ROOT}.stay.stillTaken`, undefined, { name, source: [...others].join(', ') })
                : removed
        );
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open && !isSaving) onClose();
            }}
            title={name}
            description={isDorm ? `${t(`${ROOT}.full`)} · ${origin}` : origin}
            locale={locale}
            size="sm"
            dismissible={!isSaving}
            footer={
                isManual ? (
                    <Button
                        variant="danger"
                        size="lg"
                        loading={isSaving}
                        aria-disabled={isSaving || undefined}
                        onClick={() => void remove()}
                    >
                        {t(`${ROOT}.stay.${isDorm ? 'removeDorm' : 'remove'}`)}
                    </Button>
                ) : undefined
            }
        >
            <div className={styles.content}>
                {error ? (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {error}
                    </Alert>
                ) : null}
                <KeyValueList items={text.value ? [...facts, text] : facts} />
                <p className={styles.hint}>
                    {isManual
                        ? t(`${ROOT}.stay.change`)
                        : source === OccupancySourceEnum.OTHER
                          ? t(`${ROOT}.stay.syncedOther`)
                          : t(`${ROOT}.stay.synced`, undefined, { source: origin })}
                </p>
            </div>
        </Dialog>
    );
}
