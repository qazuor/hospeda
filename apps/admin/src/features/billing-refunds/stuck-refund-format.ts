/**
 * @file stuck-refund-format.ts
 * Labels of the stuck-refund list and of the selectors that pick from it (HOS-2560).
 */

import type { TranslationKey } from '@repo/i18n';
import type { StuckRefund } from '@repo/schemas';
import { entityRefContext, entityRefTitle } from '@/components/entity-ref/entity-ref-text';
import type { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime, formatMinorUnits } from '@/lib/format-helpers';

type Translate = (key: TranslationKey, params?: Record<string, unknown>) => string;

const MINUTE_MS = 60 * 1000;

/**
 * How long ago an instant was, coarse: minutes under an hour, hours under two days, else days.
 *
 * @param input - The ISO instant, the current instant and the translator.
 * @returns For example «hace 30 h».
 */
export function formatStuckRefundAge({
    since,
    now,
    t
}: {
    readonly since: string;
    readonly now: Date;
    readonly t: Translate;
}): string {
    const minutes = Math.max(
        0,
        Math.floor((now.getTime() - new Date(since).getTime()) / MINUTE_MS)
    );
    if (minutes < 60)
        return t('admin-billing.proposedRefunds.stuck.age.minutes', { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return t('admin-billing.proposedRefunds.stuck.age.hours', { count: hours });
    return t('admin-billing.proposedRefunds.stuck.age.days', { count: Math.floor(hours / 24) });
}

/**
 * The selector label of a stuck refund: amount, person, email, plan, the payment it returns and when
 * it was created. The amount and the dates tell apart two refunds of the same person.
 *
 * @param input - The refund, the locale and the translator.
 * @returns For example «Devolución de $ 100,00 · Ana Pérez · ana@example.com · Profesional · pago:
 * $ 250,00 del 03/12/2026 · creada el 5/12/2026, 10:15».
 */
export function stuckRefundOptionLabel({
    refund,
    locale,
    t
}: {
    readonly refund: StuckRefund;
    readonly locale: string;
    readonly t: ReturnType<typeof useTranslations>['t'];
}): string {
    const { ref } = refund.payment;
    // Who and what only: an option is one line, and the list above shows the rest.
    const context = ref.context.filter((part) => part.kind === 'person' || part.kind === 'text');
    return [
        t('admin-billing.proposedRefunds.refundOf', {
            amount: formatMinorUnits({
                amountMinor: refund.amountMinor,
                currency: refund.currency
            })
        }),
        ref.status === 'ok' ? entityRefContext({ entity: { ...ref, context }, t }) : '',
        t('admin-billing.proposedRefunds.picker.payment', {
            payment: entityRefTitle({ entity: ref, t })
        }),
        t('admin-billing.proposedRefunds.picker.createdAt', {
            date: formatDateWithTime({ date: refund.createdAt, locale })
        })
    ]
        .filter(Boolean)
        .join(' · ');
}
