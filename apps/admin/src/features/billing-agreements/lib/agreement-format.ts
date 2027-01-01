import { formatDate, type TranslationKey } from '@repo/i18n';
import { AdminSubscriptionStatusSchema } from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { formatMinorUnits } from '@/lib/format-helpers';

/** An amount in centavos as pesos, with the currency spelled out: a bare `$` could read as dollars. */
export function formatAgreementAmount({ amountMinor }: { readonly amountMinor: number }): string {
    return `${formatMinorUnits({ amountMinor, currency: 'ARS' })} ARS`;
}

/** The day of an instant on the market's calendar, wherever the reader is; `—` without one. */
export function formatAgreementDay({
    date,
    locale
}: {
    readonly date: string | null;
    readonly locale: string;
}): string {
    if (!date) return '—';
    return formatDate({
        date,
        locale,
        options: { timeZone: MARKET_TIMEZONE, day: '2-digit', month: '2-digit', year: 'numeric' }
    });
}

/** A calendar day that already is the market's (`YYYY-MM-DD`): shifting its zone would move it. */
export function formatMarketDay({
    day,
    locale
}: {
    readonly day: string;
    readonly locale: string;
}): string {
    return formatDate({
        date: `${day}T00:00:00.000Z`,
        locale,
        options: { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }
    });
}

/** A persisted subscription status, as the admin contracts list them. */
export type SubscriptionStatus = (typeof AdminSubscriptionStatusSchema.options)[number];

/** Label of a subscription status. */
export function subscriptionStatusKey({
    status
}: {
    readonly status: SubscriptionStatus;
}): TranslationKey {
    return `admin-billing.subscriptionAdmin.statuses.${status}`;
}

/** Label of a status that arrives as free text: an unknown one is never shown raw. */
export function looseStatusKey({ status }: { readonly status: string }): TranslationKey {
    const known = AdminSubscriptionStatusSchema.safeParse(status);
    return known.success
        ? subscriptionStatusKey({ status: known.data })
        : 'admin-billing.agreements.blocking.unknownStatus';
}
