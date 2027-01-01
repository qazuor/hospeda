import { VerticalEnumSchema } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits, formatShortDate } from '@/lib/format-helpers';

/** Labels known vertical identifiers without presenting arbitrary values as labels. */
export function useInsightVerticalLabel() {
    const { t } = useTranslations();
    return (value: string | null) => {
        if (value === 'agreement') return t('admin-billing.insights.agreement');
        const vertical = VerticalEnumSchema.safeParse(value);
        return vertical.success
            ? t(`admin-billing.subscriptionAdmin.verticals.${vertical.data}`)
            : t('admin-billing.insights.noData');
    };
}

/** Formats insight amounts and dates without turning missing values into zeroes. */
export function useInsightFormatting() {
    const { t } = useTranslations();
    const noData = t('admin-billing.insights.noData');
    return {
        noData,
        money: (value: number | null) =>
            value === null ? noData : formatMinorUnits({ amountMinor: value, currency: 'ARS' }),
        date: (value: string | null, timeZone?: string) =>
            value === null ? noData : formatShortDate({ date: value, locale: 'es-AR', timeZone })
    };
}
