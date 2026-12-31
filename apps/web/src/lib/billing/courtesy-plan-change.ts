import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';

/**
 * Why the plan cannot be changed while it is free, and from when it can.
 *
 * @param input.vertical - Vertical of the subscription
 * @param input.paymentMethod - How it is paid
 * @param input.planChangeFrom - From when it can be changed, as the server resolved it
 * @param input.now - The current instant; a date already gone is not told
 * @returns The localized sentence, without a date when there is none to tell; `null` for whom never
 *   changes plans alone (a partner, a manual payer), so that nothing is promised to them
 */
export function courtesyPlanChangeText({
    vertical,
    paymentMethod,
    planChangeFrom,
    locale,
    t,
    now = new Date()
}: {
    readonly vertical: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly planChangeFrom?: string | null;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
    readonly now?: Date;
}): string | null {
    if (vertical === 'partner' || paymentMethod === 'MANUAL') return null;
    const date =
        planChangeFrom && new Date(planChangeFrom) > now
            ? formatNoticeInstant({ iso: planChangeFrom, locale })
            : null;
    return date
        ? t('account.subscription.mine.planChange.reason.courtesyDate', undefined, { date })
        : t('account.subscription.mine.planChange.reason.courtesy');
}
