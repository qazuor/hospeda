import type { UnitFutureOccupancyDetails } from '@repo/schemas';
import { formatCalendarDate } from '@repo/utils';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useDeleteUnit, useDeleteUnitGroup } from '../../hooks/useAccommodationUnits';
import { describeUnitError, readFutureOccupancy } from '../../utils/unit-errors';

const ROOT = 'admin-pages.accommodations.units.delete';

/** Props of {@link UnitDeleteDialog}. */
export interface UnitDeleteDialogProps {
    readonly accommodationId: string;
    readonly reason: string;
    /** What is deleted. */
    readonly target: {
        readonly kind: 'unit' | 'group';
        readonly id: string;
        readonly name: string;
    };
    readonly onOpenChange: (open: boolean) => void;
    readonly onDeleted: () => void;
}

/**
 * Deletes a unit or a group (HOS-55). With future dates taken, the API refuses and lists them: they
 * are shown and the person decides. If they changed in the meantime it refuses again, and the new
 * ones have to be confirmed too. Nothing is ever retried on its own.
 */
export function UnitDeleteDialog({
    accommodationId,
    reason,
    target,
    onOpenChange,
    onDeleted
}: UnitDeleteDialogProps) {
    const { t, tPlural, locale } = useTranslations();
    const deleteUnit = useDeleteUnit({ accommodationId, reason });
    const deleteGroup = useDeleteUnitGroup({ accommodationId, reason });
    const [occupancy, setOccupancy] = useState<UnitFutureOccupancyDetails | null>(null);
    const [error, setError] = useState<string | null>(null);
    const isDeleting = deleteUnit.isPending || deleteGroup.isPending;
    const formatDate = (value: string): string =>
        formatCalendarDate({ value, locale, options: { dateStyle: 'medium' } }) ?? value;

    async function confirm(): Promise<void> {
        setError(null);
        const input = { id: target.id, occupancyToken: occupancy?.occupancyToken };
        try {
            await (target.kind === 'unit'
                ? deleteUnit.mutateAsync(input)
                : deleteGroup.mutateAsync(input));
            onDeleted();
            onOpenChange(false);
        } catch (reason) {
            const dates = readFutureOccupancy(reason);
            if (!dates) {
                setError(describeUnitError({ error: reason, t }).message);
                return;
            }
            if (occupancy) setError(t(`${ROOT}.changed`));
            setOccupancy(dates);
        }
    }

    /** A deletion on its way cannot be cancelled: closing would say that it was. */
    const requestClose = (open: boolean): void => {
        if (!isDeleting) onOpenChange(open);
    };
    const more = occupancy ? occupancy.total - occupancy.ranges.length : 0;

    return (
        <Dialog
            open
            onOpenChange={requestClose}
        >
            <DialogContent className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {t(`${ROOT}.${target.kind}Title`, { name: target.name })}
                    </DialogTitle>
                    <DialogDescription>{t(`${ROOT}.${target.kind}Description`)}</DialogDescription>
                </DialogHeader>
                {error ? (
                    <p
                        role="alert"
                        className="text-destructive text-sm"
                    >
                        {error}
                    </p>
                ) : null}
                {occupancy ? (
                    <div className="space-y-2 text-sm">
                        <p role="status">{t(`${ROOT}.occupancy`)}</p>
                        <ul className="list-disc space-y-1 pl-5">
                            {occupancy.ranges.map(({ unitId, name, source, from, to }) => (
                                <li key={`${unitId}-${source}-${from}`}>
                                    {t(`${ROOT}.range`, {
                                        name,
                                        from: formatDate(from),
                                        to: formatDate(to),
                                        source: t(
                                            `admin-pages.accommodations.occupancy.sourceLabels.${source}`
                                        )
                                    })}
                                </li>
                            ))}
                        </ul>
                        {more > 0 ? <p>{tPlural(`${ROOT}.more`, more)}</p> : null}
                    </div>
                ) : null}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={isDeleting}
                        onClick={() => requestClose(false)}
                    >
                        {t('admin-pages.accommodations.units.form.cancel')}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        disabled={isDeleting}
                        onClick={() => void confirm()}
                    >
                        {t(
                            `${ROOT}.${isDeleting ? 'deleting' : occupancy ? 'confirmOccupied' : 'confirm'}`
                        )}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
