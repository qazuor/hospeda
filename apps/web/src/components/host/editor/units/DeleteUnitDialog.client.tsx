/**
 * @file DeleteUnitDialog.client.tsx
 * @description The confirmation to delete a unit of a complex or hotel (HOS-55). When the unit has
 * dates taken ahead it shows them and asks again, as many times as they change.
 */

import type { UnitFutureOccupancyDetails } from '@repo/schemas';
import { useEffect, useId, useRef } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';
import { formatDayKey } from '../unit-calendar/unit-calendar-text';
import styles from './UnitRows.module.css';
import type { UnitWords } from './unit-words';
import type { UnitDeletion } from './use-unit-deletion';

const ROOT = 'accommodation-units.editor.units.delete';

/** Props of {@link DeleteUnitDialog}. */
export interface DeleteUnitDialogProps {
    readonly locale: SupportedLocale;
    /** The deletion being asked. `null` keeps the dialog closed. */
    readonly deletion: UnitDeletion | null;
    readonly words: UnitWords;
    /** The portals the unit is connected with now, by name. */
    readonly portals: readonly string[];
    /** Photos of the group are being saved. */
    readonly isPhotoBusy: boolean;
    readonly isDeleting: boolean;
    readonly onConfirm: () => void;
    readonly onCancel: () => void;
}

/** "del 10 de enero al 14 de enero", with the year when it is not this one. */
function describeRange({
    range: { from, to },
    locale
}: {
    readonly range: UnitFutureOccupancyDetails['ranges'][number];
    readonly locale: SupportedLocale;
}): string {
    const { t } = createTranslations(locale);
    const year = String(new Date().getFullYear());
    const format = (dateKey: string): string =>
        formatDayKey({ dateKey, locale, withYear: !dateKey.startsWith(year) });
    return t('accommodation-units.editor.calendar.block.dates', undefined, {
        from: format(from),
        to: format(to)
    });
}

/**
 * The dialog that deletes a unit.
 *
 * @param props - See {@link DeleteUnitDialogProps}.
 */
export function DeleteUnitDialog({
    locale,
    deletion,
    words,
    portals,
    isPhotoBusy,
    isDeleting,
    onConfirm,
    onCancel
}: DeleteUnitDialogProps) {
    const { t } = createTranslations(locale);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const descriptionId = useId();
    const occupancy = deletion?.occupancy ?? null;
    const token = occupancy?.occupancyToken;
    const isLastOfGroup = deletion?.isLastOfGroup ?? false;

    // The button that was just pressed now deletes something else: the focus goes to the safe one.
    useEffect(() => {
        if (token || isLastOfGroup) cancelRef.current?.focus();
    }, [token, isLastOfGroup]);

    const name = deletion?.unit.name ?? '';
    const { gender } = words;
    // Deleting the group would cut the photos that are going up to it.
    const mustWait = isLastOfGroup && isPhotoBusy;

    return (
        <Dialog
            open={deletion !== null}
            onOpenChange={(isOpen) => {
                if (!isOpen && !isDeleting) onCancel();
            }}
            title={t(`${ROOT}.title`, undefined, { name })}
            locale={locale}
            size="sm"
            role="alertdialog"
            hideCloseButton
            describedBy={descriptionId}
            dismissible={!isDeleting}
            claimHistoryEntry={false}
            initialFocus={cancelRef}
            footer={
                <>
                    <Button
                        ref={cancelRef}
                        variant="secondary"
                        size="lg"
                        aria-disabled={isDeleting || undefined}
                        onClick={() => {
                            if (!isDeleting) onCancel();
                        }}
                    >
                        {t('account.ui.cancel')}
                    </Button>
                    <Button
                        variant="danger"
                        size="lg"
                        loading={isDeleting}
                        disabled={mustWait}
                        onClick={({ detail }) => {
                            // The second tap of a double one: nobody has read the dates that came.
                            if (detail < 2) onConfirm();
                        }}
                    >
                        {t(`${ROOT}.${occupancy ? 'confirmAnyway' : 'confirm'}`)}
                    </Button>
                </>
            }
        >
            <div
                id={descriptionId}
                className={styles.body}
            >
                {/* Always there, so that what comes into it is announced. */}
                <div
                    aria-live="assertive"
                    className={styles.body}
                >
                    {occupancy ? (
                        <>
                            {deletion?.hasChanged ? (
                                <p className={styles.strong}>{t(`${ROOT}.changed`)}</p>
                            ) : null}
                            <p className={styles.text}>{t(`${ROOT}.dates`, undefined, { name })}</p>
                            <ul className={styles.dates}>
                                {occupancy.ranges.map((range) => (
                                    <li key={`${range.source}:${range.from}:${range.to}`}>
                                        {describeRange({ range, locale })}
                                    </li>
                                ))}
                            </ul>
                            {occupancy.total > occupancy.ranges.length ? (
                                <p className={styles.text}>
                                    {t(`${ROOT}.partial`, undefined, {
                                        total: occupancy.total,
                                        shown: occupancy.ranges.length
                                    })}
                                </p>
                            ) : null}
                        </>
                    ) : null}
                    {isLastOfGroup ? (
                        <p className={styles.strong}>{t(`${ROOT}.lastOfGroup.${gender}`)}</p>
                    ) : null}
                </div>
                {isLastOfGroup ? null : (
                    <p className={styles.text}>{t(`${ROOT}.help.${gender}`)}</p>
                )}
                {portals.length > 0 ? (
                    <p className={styles.text}>
                        {t(`${ROOT}.disconnects.${gender}`, undefined, {
                            sources: joinList({ items: portals, locale })
                        })}
                    </p>
                ) : occupancy ? (
                    <p className={styles.text}>{t(`${ROOT}.reservations`)}</p>
                ) : null}
                {mustWait ? (
                    <Alert
                        tone="warning"
                        locale={locale}
                    >
                        {t(`${ROOT}.photosBusy`)}
                    </Alert>
                ) : null}
                {deletion?.error ? (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {deletion.error}
                    </Alert>
                ) : null}
            </div>
        </Dialog>
    );
}
