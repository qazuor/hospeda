/**
 * The rows of the account home «Consultas» block (one per vertical). A React
 * component, rendered from Astro without hydration, so the kit list keeps a
 * clean `<ul><li>` tree.
 *
 * @module components/account/dashboard/OwnerInquiryRows
 */

import { DataList } from '@/components/account/ui/DataList';
import { ListRow } from '@/components/account/ui/ListRow';
import type { OwnerInquirySummaryRow } from '@/lib/account/owner-inquiry-summary';
import { createT, type SupportedLocale } from '@/lib/i18n';

/** Props of {@link OwnerInquiryRows}. */
export interface OwnerInquiryRowsProps {
    readonly locale: SupportedLocale;
    readonly rows: readonly OwnerInquirySummaryRow[];
}

/**
 * One kit row per vertical: its name and this month's inquiries.
 *
 * @param props - See {@link OwnerInquiryRowsProps}.
 * @returns The list.
 */
export function OwnerInquiryRows({ locale, rows }: OwnerInquiryRowsProps) {
    const t = createT(locale);
    const percent = new Intl.NumberFormat(locale, {
        style: 'percent',
        maximumFractionDigits: 1
    });
    const count = new Intl.NumberFormat(locale);

    const summarize = (row: OwnerInquirySummaryRow): string => {
        if (row.status === 'locked') return t('host.dashboard.analytics.locked.title');
        if (row.status !== 'ready') return t('host.dashboard.analytics.inquiries.error');
        return t('host.dashboard.analytics.inquiries.summary', undefined, {
            count: count.format(row.monthlyCount),
            rate: percent.format(row.responseRatePct / 100)
        });
    };

    return (
        <DataList label={t('host.dashboard.analytics.inquiries.title')}>
            {rows.map((row) => (
                <ListRow
                    key={row.vertical}
                    title={t(`account.favorites.tabs.${row.vertical}`)}
                    description={summarize(row)}
                />
            ))}
        </DataList>
    );
}
