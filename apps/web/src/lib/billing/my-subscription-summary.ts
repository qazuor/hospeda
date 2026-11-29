import type { OwnSubscriptionsResponseSchema, VerticalEnum } from '@repo/schemas';
import type { z } from 'zod';
import { resolveNextChargeDiscount } from '@/lib/billing/next-charge-discount';
import { formatSelfCancelDate, type OwnSubscriptionStatus } from '@/lib/billing/self-cancel';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
import { getPlanName } from '@/lib/billing-i18n';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';

type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];

/** Copy key of the line that says what to do, for the two states without a self-service action. */
export const MY_SUBSCRIPTION_TODO_KEY = {
    PENDING_AUTHORIZATION: 'account.subscription.mine.pendingAuthorizationTodo',
    CHARGE_DECLINED: 'account.subscription.mine.chargeDeclinedTodo'
} as const;

/** Find an active successor in the owner's own subscription list. */
export function findActiveSuccessor({
    row,
    subscriptions
}: {
    readonly row: Row;
    readonly subscriptions: readonly Row[];
}): Row | null {
    return (
        subscriptions.find(
            (candidate) => candidate.predecessorId === row.id && candidate.status === 'ACTIVE'
        ) ?? null
    );
}

/** Translation key for each supported business vertical on the subscription page. */
export const MY_SUBSCRIPTION_VERTICAL_LABEL_KEY: Record<VerticalEnum, string> = {
    accommodation: 'account.subscription.mine.vertical.accommodation',
    venue: 'account.subscription.mine.vertical.venue',
    experience: 'account.subscription.mine.vertical.experience',
    tourist: 'account.subscription.mine.vertical.tourist',
    partner: 'account.subscription.mine.vertical.partner'
};

/** Translation key used when an API row contains an unsupported vertical. */
export const MY_SUBSCRIPTION_VERTICAL_UNKNOWN_KEY = 'account.subscription.mine.vertical.unknown';

/** Resolve a subscription vertical to its account-page translation key. */
export function resolveMySubscriptionVerticalLabelKey({
    vertical
}: {
    readonly vertical: string;
}): string {
    return Object.hasOwn(MY_SUBSCRIPTION_VERTICAL_LABEL_KEY, vertical)
        ? MY_SUBSCRIPTION_VERTICAL_LABEL_KEY[vertical as VerticalEnum]
        : MY_SUBSCRIPTION_VERTICAL_UNKNOWN_KEY;
}

/** States whose subscription cards show the anchored list price. */
export const MY_SUBSCRIPTION_PRICE_SHOWN: Record<OwnSubscriptionStatus, boolean> = {
    ACTIVE: true,
    GRACE_PERIOD: true,
    SUSPENDED: false,
    PAUSED: false,
    CANCEL_SCHEDULED: false,
    PENDING_AUTHORIZATION: false,
    CHARGE_DECLINED: false
};

/** Resolve all plan, vertical, price, and next-charge copy for a subscription card. */
export function resolveMySubscriptionSummary({
    row,
    locale,
    t
}: {
    readonly row: Row;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): {
    readonly title: string;
    readonly verticalLabelKey: string;
    readonly priceLine: string | null;
    readonly nextChargeLine: string | null;
    /** «The discount lasts until …», only for a discounted next charge whose promo has an end. */
    readonly discountEndsLine: string | null;
} {
    const title = getPlanName({
        plan: { slug: row.plan.slug, name: row.plan.name, description: '' },
        t
    });
    const discount = resolveNextChargeDiscount({ row });
    const priceKey = discount
        ? 'account.subscription.mine.listPrice'
        : 'account.subscription.mine.price';
    const priceLine = MY_SUBSCRIPTION_PRICE_SHOWN[row.status]
        ? t(priceKey, undefined, {
              amount: formatMinor({ amount: row.plan.amount, currency: row.plan.currency, locale }),
              cycle: t(SIGNUP_CYCLE_LABEL_KEY[row.plan.cycle])
          })
        : null;
    const nextChargeLine = row.nextCharge
        ? t(
              discount
                  ? 'account.subscription.mine.nextChargeDiscounted'
                  : 'account.subscription.mine.nextCharge',
              undefined,
              {
                  date: formatSelfCancelDate({ iso: row.nextCharge.at, locale }),
                  amount: formatMinor({
                      amount: row.nextCharge.amount,
                      currency: row.nextCharge.currency,
                      locale
                  })
              }
          )
        : null;
    const discountEnd = discount?.endsAt
        ? formatSelfCancelDate({ iso: discount.endsAt, locale })
        : null;
    const discountEndsLine = discountEnd
        ? t('account.subscription.mine.discountEnds', undefined, { date: discountEnd })
        : null;
    return {
        title,
        verticalLabelKey: resolveMySubscriptionVerticalLabelKey({ vertical: row.vertical }),
        priceLine,
        nextChargeLine,
        discountEndsLine
    };
}

function formatMinor({
    amount,
    currency,
    locale
}: {
    readonly amount: number;
    readonly currency: string;
    readonly locale: SupportedLocale;
}): string {
    return formatPrice({
        amount: amount / 100,
        currency,
        locale,
        showDecimals: amount % 100 !== 0
    });
}
