import { useTranslations } from '@repo/i18n';
import { formatCalendarDate, getLocalMonthWindow } from '@repo/utils';
import { useId, useState } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useAccommodationOccupancyQuery } from '../../hooks/useAccommodationOccupancyQuery';
import { useAccommodationUnits } from '../../hooks/useAccommodationUnits';
import { OccupancyTable } from './OccupancyTable';

const ROOT = 'admin-pages.accommodations.occupancy';
const ALL = 'all';
/** The days that name no unit. They are shown as they are, never given to one. */
const NO_UNIT = 'none';

/** The first day of another month, as `YYYY-MM-DD`. */
function shiftMonth(firstDay: string, months: number): string {
    const index = Number(firstDay.slice(0, 4)) * 12 + Number(firstDay.slice(5, 7)) - 1 + months;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

/**
 * The occupied days of a complex or hotel (HOS-55), one month at a time and by unit. With every
 * unit at once the same day may have a row for each. It only reads: nothing is blocked from here.
 */
export function UnitOccupancy({ accommodationId }: { readonly accommodationId: string }) {
    const { t, locale } = useTranslations();
    const selectId = useId();
    const [month, setMonth] = useState(
        () => getLocalMonthWindow({ instant: new Date() }).monthLabel
    );
    const [chosen, setChosen] = useState<string>(ALL);
    const occupancy = useAccommodationOccupancyQuery(accommodationId, {
        range: { from: month, to: shiftMonth(month, 1) }
    });
    const units = useAccommodationUnits({ accommodationId, enabled: true });

    const names = new Map(
        (units.data?.groups ?? []).flatMap((group) =>
            group.units.map(
                ({ id, name }) =>
                    [id, t(`${ROOT}.units.inGroup`, { name, group: group.name })] as const
            )
        )
    );
    const unitNameOf = (unitId: string | null): string => {
        if (unitId === null) return t(`${ROOT}.units.none`);
        return names.get(unitId) ?? t(`${ROOT}.units.${units.data ? 'unknown' : 'unnamed'}`);
    };

    const rows = occupancy.data ?? [];
    const hasLoose = rows.some(({ unitId }) => unitId === null);
    // A unit that is not there any more cannot keep the table empty without saying so.
    const isListed = names.has(chosen) || chosen === NO_UNIT;
    const selected = isListed ? chosen : ALL;
    const shown =
        selected === ALL ? rows : rows.filter(({ unitId }) => (unitId ?? NO_UNIT) === selected);
    const monthName =
        formatCalendarDate({
            value: month,
            locale,
            options: { month: 'long', year: 'numeric' }
        }) ?? month;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="space-y-1">
                    <Label htmlFor={selectId}>{t(`${ROOT}.units.label`)}</Label>
                    <select
                        id={selectId}
                        className="h-10 w-full min-w-56 rounded-md border border-input bg-background px-3 text-sm"
                        value={selected}
                        onChange={({ target }) => setChosen(target.value)}
                    >
                        <option value={ALL}>{t(`${ROOT}.units.all`)}</option>
                        {[...names].map(([id, name]) => (
                            <option
                                key={id}
                                value={id}
                            >
                                {name}
                            </option>
                        ))}
                        {hasLoose || selected === NO_UNIT ? (
                            <option value={NO_UNIT}>{t(`${ROOT}.units.none`)}</option>
                        ) : null}
                    </select>
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setMonth(shiftMonth(month, -1))}
                    >
                        {t(`${ROOT}.units.previousMonth`)}
                    </Button>
                    <p
                        aria-live="polite"
                        className="min-w-36 text-center font-medium text-sm"
                    >
                        {monthName}
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setMonth(shiftMonth(month, 1))}
                    >
                        {t(`${ROOT}.units.nextMonth`)}
                    </Button>
                </div>
            </div>

            {units.isError ? (
                <QueryErrorState
                    error={units.error}
                    title={t(`${ROOT}.units.namesError`)}
                    onRetry={() => void units.refetch()}
                />
            ) : null}

            {occupancy.isLoading || units.isLoading ? (
                <div
                    className="h-32 animate-pulse rounded-md bg-muted"
                    data-testid="occupancy-loading"
                />
            ) : occupancy.isError ? (
                <QueryErrorState
                    error={occupancy.error}
                    title={t(`${ROOT}.loadError`)}
                    onRetry={() => void occupancy.refetch()}
                />
            ) : shown.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    {t(`${ROOT}.units.${selected === ALL ? 'emptyMonth' : 'emptyUnit'}`)}
                </p>
            ) : (
                <OccupancyTable
                    rows={shown}
                    unitNameOf={unitNameOf}
                />
            )}
        </div>
    );
}
