import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';

/**
 * Why the plan cannot be changed during gift months, and from when it can.
 *
 * @param input.expectedEndAt - The end of the pause as the server stored it, the one that
 *   reactivates the subscription; more gift months move it. Without it the text names no date.
 * @returns The localized sentence
 */
export function courtesyPlanChangeText({
    expectedEndAt,
    locale,
    t
}: {
    readonly expectedEndAt: string | null;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string {
    const date = expectedEndAt ? formatNoticeInstant({ iso: expectedEndAt, locale }) : null;
    return date
        ? t('account.subscription.mine.planChange.reason.courtesyDate', undefined, { date })
        : t('account.subscription.mine.planChange.reason.courtesy');
}
