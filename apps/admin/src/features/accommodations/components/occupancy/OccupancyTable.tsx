import { type TranslationKey, useTranslations } from '@repo/i18n';
import type { AccommodationOccupancy } from '@repo/schemas';
import { OccupancySourceEnum } from '@repo/schemas';
import { formatCalendarDate } from '@repo/utils';
import { Badge } from '@/components/ui/badge';

/** Props for {@link OccupancyTable}. */
export interface OccupancyTableProps {
    readonly rows: readonly AccommodationOccupancy[];
    /** Names the unit of each row in its own column. Without it there is no column. */
    readonly unitNameOf?: (unitId: string | null) => string;
}

/** Maps each occupancy `source` to its i18n label key. */
const SOURCE_LABEL_KEYS: Record<OccupancySourceEnum, TranslationKey> = {
    [OccupancySourceEnum.MANUAL]: 'admin-pages.accommodations.occupancy.sourceLabels.MANUAL',
    [OccupancySourceEnum.GOOGLE_CALENDAR]:
        'admin-pages.accommodations.occupancy.sourceLabels.GOOGLE_CALENDAR',
    [OccupancySourceEnum.AIRBNB]: 'admin-pages.accommodations.occupancy.sourceLabels.AIRBNB',
    [OccupancySourceEnum.BOOKING]: 'admin-pages.accommodations.occupancy.sourceLabels.BOOKING',
    [OccupancySourceEnum.OTHER]: 'admin-pages.accommodations.occupancy.sourceLabels.OTHER'
};

/**
 * Manual (host-toggled) rows get the neutral "secondary" badge; every synced
 * source (Phase 2/3) gets "outline" so operators can spot external-origin
 * rows at a glance.
 */
function getSourceBadgeVariant(source: OccupancySourceEnum): 'secondary' | 'outline' {
    return source === OccupancySourceEnum.MANUAL ? 'secondary' : 'outline';
}

/**
 * Formats a plain `YYYY-MM-DD` occupancy date for display.
 *
 * The DB column is a timezone-less Postgres `date`, so the day must not be
 * read through the viewer's own timezone — that would shift it backward for
 * anyone west of UTC (e.g. Argentina, UTC-3). This file used to pin
 * `timeZone: 'UTC'` by hand, which was correct; it now delegates so the rule
 * lives in one place. Four screens got it wrong while this one had it right,
 * and nothing connected them (smoke agosto 2026, H-09/H-63/H-73/H-84).
 */
function formatOccupancyDate(date: string, locale: string): string {
    return formatCalendarDate({ value: date, locale, options: { dateStyle: 'medium' } }) ?? '—';
}

/** The occupied days as a read-only table: one row per day, source and unit. */
export function OccupancyTable({ rows, unitNameOf }: OccupancyTableProps) {
    const { t, locale } = useTranslations();
    const sortedOccupancy = sortOccupancyByDate(rows);

    return (
        <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-muted-foreground">
                    <tr>
                        <th className="px-4 py-2 font-medium">
                            {t('admin-pages.accommodations.occupancy.columns.date')}
                        </th>
                        {unitNameOf ? (
                            <th className="px-4 py-2 font-medium">
                                {t('admin-pages.accommodations.occupancy.columns.unit')}
                            </th>
                        ) : null}
                        <th className="px-4 py-2 font-medium">
                            {t('admin-pages.accommodations.occupancy.columns.source')}
                        </th>
                        <th className="px-4 py-2 font-medium">
                            {t('admin-pages.accommodations.occupancy.columns.note')}
                        </th>
                    </tr>
                </thead>
                <tbody className="divide-y">
                    {sortedOccupancy.map((row) => (
                        <tr key={`${row.unitId ?? ''}:${row.id}`}>
                            <td className="px-4 py-2 font-medium text-foreground">
                                {formatOccupancyDate(row.date, locale)}
                            </td>
                            {unitNameOf ? (
                                <td className="px-4 py-2">{unitNameOf(row.unitId ?? null)}</td>
                            ) : null}
                            <td className="px-4 py-2">
                                <Badge variant={getSourceBadgeVariant(row.source)}>
                                    {t(SOURCE_LABEL_KEYS[row.source])}
                                </Badge>
                            </td>
                            <td className="px-4 py-2 text-muted-foreground">
                                {row.note ?? (
                                    <span className="italic">
                                        {t('admin-pages.accommodations.occupancy.noNote')}
                                    </span>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** Returns a new array of occupancy rows sorted ascending by `date`. */
function sortOccupancyByDate(
    occupancy: readonly AccommodationOccupancy[]
): AccommodationOccupancy[] {
    return [...occupancy].sort((a, b) => a.date.localeCompare(b.date));
}
