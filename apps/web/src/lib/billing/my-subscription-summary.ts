import type { OwnSubscriptionsResponseSchema, VerticalEnum } from '@repo/schemas';
import type { z } from 'zod';
import { isNextChargeDiscounted } from '@/lib/billing/next-charge-discount';
import { getPlanDisplayName } from '@/lib/billing/plan-name';
import { formatSelfCancelDate, type OwnSubscriptionStatus } from '@/lib/billing/self-cancel';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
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

/**
 * A subscription named in one phrase, for surfaces that list several (the account home card,
 * the user menu): «Alojamiento Premium». The tourist plan already carries its vertical in the
 * display name («Turista VIP»), so it is not prefixed again.
 *
 * @param input.vertical - The subscription's vertical id.
 * @param input.planName - The plan name already resolved from the catalog.
 * @param input.t - Translator.
 * @returns The vertical and plan as one phrase.
 */
export function resolveVerticalPlanName({
    vertical,
    planName,
    t
}: {
    readonly vertical: string;
    readonly planName: string;
    readonly t: TranslationFn;
}): string {
    if (vertical === 'tourist')
        return getPlanDisplayName({ plan: { slug: '', name: planName }, vertical, t });
    return `${t(resolveMySubscriptionVerticalLabelKey({ vertical }))} ${planName}`;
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

/**
 * The money of a subscription card as labelled data tiles (HOS-2892, the `feature` card):
 * each tile is a short label over its value, the label carrying what the sentence form
 * says in words (a regular price, a discounted next payment). `null` where the sentence
 * form has no line either.
 */
export interface MySubscriptionFacts {
    /** «Precio» / «Precio normal» (discounted card). */
    readonly priceLabel: string | null;
    /** The plan price and its cycle, e.g. «$ 18.000 por mes». */
    readonly priceValue: string | null;
    /** «Próximo cobro» / «Próximo pago, con tu descuento» (discounted card). */
    readonly nextChargeLabel: string | null;
    /** The next charge date and amount, e.g. «6 de enero de 2027, por $ 18.000». */
    readonly nextChargeValue: string | null;
}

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
    /** Which money line leads the card: the next charge when it is discounted (HOS-2698). */
    readonly emphasis: 'price' | 'renewal';
    /**
     * The next-charge line cut around its amount, so the card can make only the AMOUNT
     * prominent while the rest of the sentence stays readable. Only for a discounted card;
     * `null` otherwise. `before + amount + after` is exactly `nextChargeLine`.
     */
    readonly nextChargeParts: {
        readonly before: string;
        readonly amount: string;
        readonly after: string;
    } | null;
    /** The same money as labelled data tiles, for the `feature` card (HOS-2892). */
    readonly facts: MySubscriptionFacts;
} {
    const title = getPlanDisplayName({
        plan: { slug: row.plan.slug, name: row.plan.name, description: '' },
        vertical: row.vertical,
        t
    });
    const discount = isNextChargeDiscounted({ row });
    const priceKey = discount
        ? 'account.subscription.mine.listPrice'
        : 'account.subscription.mine.price';
    const priceParams = {
        amount: formatMinor({ amount: row.plan.amount, currency: row.plan.currency, locale }),
        cycle: t(SIGNUP_CYCLE_LABEL_KEY[row.plan.cycle])
    };
    const priceShown = MY_SUBSCRIPTION_PRICE_SHOWN[row.status];
    const priceLine = priceShown ? t(priceKey, undefined, priceParams) : null;
    const nextChargeAmount = row.nextCharge
        ? formatMinor({
              amount: row.nextCharge.amount,
              currency: row.nextCharge.currency,
              locale,
              showDecimals: discount || row.nextCharge.amount % 100 !== 0
          })
        : null;
    const nextChargeParams = row.nextCharge
        ? {
              date: formatSelfCancelDate({ iso: row.nextCharge.at, locale }),
              amount: nextChargeAmount
          }
        : null;
    const nextChargeLine = nextChargeParams
        ? t(
              discount
                  ? 'account.subscription.mine.nextChargeDiscounted'
                  : 'account.subscription.mine.nextCharge',
              undefined,
              nextChargeParams
          )
        : null;
    const facts: MySubscriptionFacts = {
        priceLabel: priceShown
            ? t(
                  discount
                      ? 'account.subscription.mine.facts.listPrice'
                      : 'account.subscription.mine.facts.price'
              )
            : null,
        priceValue: priceShown
            ? t('account.subscription.mine.price', undefined, priceParams)
            : null,
        nextChargeLabel: nextChargeParams
            ? t(
                  discount
                      ? 'account.subscription.mine.facts.nextChargeDiscounted'
                      : 'account.subscription.mine.facts.nextCharge'
              )
            : null,
        nextChargeValue: nextChargeParams
            ? t('account.subscription.mine.facts.nextChargeValue', undefined, nextChargeParams)
            : null
    };
    const amountAt =
        discount && nextChargeLine && nextChargeAmount
            ? nextChargeLine.indexOf(nextChargeAmount)
            : -1;
    const nextChargeParts =
        amountAt >= 0 && nextChargeLine && nextChargeAmount
            ? {
                  before: nextChargeLine.slice(0, amountAt),
                  amount: nextChargeAmount,
                  after: nextChargeLine.slice(amountAt + nextChargeAmount.length)
              }
            : null;
    return {
        title,
        verticalLabelKey: resolveMySubscriptionVerticalLabelKey({ vertical: row.vertical }),
        priceLine,
        nextChargeLine,
        emphasis: discount ? 'renewal' : 'price',
        nextChargeParts,
        facts
    };
}

/**
 * Formats a catalog amount in minor units, with decimals only when it has cents.
 *
 * @returns The localized price.
 */
export function formatMinor({
    amount,
    currency,
    locale,
    showDecimals = amount % 100 !== 0
}: {
    readonly amount: number;
    readonly currency: string;
    readonly locale: SupportedLocale;
    readonly showDecimals?: boolean;
}): string {
    return formatPrice({
        amount: amount / 100,
        currency,
        locale,
        showDecimals
    });
}
