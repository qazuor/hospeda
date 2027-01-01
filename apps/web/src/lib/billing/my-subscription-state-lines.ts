/**
 * @file my-subscription-state-lines.ts
 * @description What a subscription card says about its state: one paragraph per situation, with
 * the date that matters, whether it is charged and what happens to the listings.
 *
 * Each sentence states a rule of the billing core, so change them together:
 * - a customer pause takes listings down, a courtesy pause does not
 *   (`service-core/.../coverage/courtesy-sources.ts`);
 * - only active, grace and scheduled-cancellation subscriptions keep listings published
 *   (`service-core/.../coverage/subscription-sources.ts`).
 */
import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import type { z } from 'zod';
import { formatMinor } from '@/lib/billing/my-subscription-summary';
import { getPlanDisplayName } from '@/lib/billing/plan-name';
import { formatSelfCancelDate, resolveScheduledRenewal } from '@/lib/billing/self-cancel';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';

type OwnSubscriptions = z.infer<typeof OwnSubscriptionsResponseSchema>;
type Row = OwnSubscriptions['subscriptions'][number];

/** One paragraph of a card, with the testid it renders under. */
export interface MySubscriptionStateLine {
    readonly testId: string;
    readonly text: string;
}

/** What losing coverage takes away: published listings, or the plan's personal benefits. */
type CoverageEffect = 'listing' | 'benefits';

const LISTING_VERTICALS: readonly string[] = ['accommodation', 'venue', 'experience'];

/**
 * Tells whether a vertical publishes listings, to word what a stopped plan takes away.
 *
 * @param input.vertical - The subscription's vertical id.
 * @returns `listing` for publishing verticals, `benefits` for the rest.
 */
export function resolveCoverageEffect({ vertical }: { readonly vertical: string }): CoverageEffect {
    return LISTING_VERTICALS.includes(vertical) ? 'listing' : 'benefits';
}

/**
 * Whether the owner has anything to show under «Tus suscripciones». When not, the page shows
 * the running trial alone, or the empty state.
 *
 * @param input.result - The parsed own-subscriptions read.
 * @returns `true` when at least one card would be drawn.
 */
export function hasOwnSubscriptionContent({
    result
}: {
    readonly result: OwnSubscriptions;
}): boolean {
    return (
        result.subscriptions.length > 0 ||
        result.deferredCourtesies.length > 0 ||
        (result.permanentGrants?.length ?? 0) > 0 ||
        (result.endedSubscriptions?.length ?? 0) > 0
    );
}

/** Keep own-read errors and content visible, but omit empty sections beside an agreement or trial. */
export function shouldShowMySubscriptions({
    readFailed,
    hasOwnContent,
    hasAgreement,
    hasActiveTrial
}: {
    readonly readFailed: boolean;
    readonly hasOwnContent: boolean;
    /** `null` when the agreements could not be read: their retry shows, never the empty state. */
    readonly hasAgreement: boolean | null;
    readonly hasActiveTrial: boolean;
}): boolean {
    return readFailed || hasOwnContent || (hasAgreement === false && !hasActiveTrial);
}

interface LineInput {
    readonly row: Row;
    readonly t: TranslationFn;
    readonly locale: SupportedLocale;
}

/** The open plan change: target plan, price and deadline in one sentence. */
function planChangeLine({ row, t, locale }: LineInput): readonly MySubscriptionStateLine[] {
    if (!row.succession?.checkoutOpen) return [];
    const { target, checkoutDeadline } = row.succession;
    const suspended = row.status === 'SUSPENDED';
    const testId = 'my-subscription-plan-change-checkout';
    if (!target || !checkoutDeadline) {
        return [
            {
                testId,
                text: t(
                    suspended
                        ? 'account.subscription.mine.planChange.reason.successionCoverage'
                        : 'account.subscription.mine.planChange.reason.succession'
                )
            }
        ];
    }
    return [
        {
            testId,
            text: t(
                suspended
                    ? 'account.subscription.mine.planChange.pendingSuspended'
                    : 'account.subscription.mine.planChange.pendingAuthorization',
                undefined,
                {
                    plan: getPlanDisplayName({
                        plan: { slug: target.slug, name: target.name, description: '' },
                        vertical: row.vertical,
                        t
                    }),
                    amount: formatMinor({
                        amount: target.amount,
                        currency: target.currency,
                        locale
                    }),
                    cycle: t(SIGNUP_CYCLE_LABEL_KEY[target.cycle]),
                    date: formatSelfCancelDate({ iso: checkoutDeadline, locale }) ?? ''
                }
            )
        }
    ];
}

/** The last plan change, when Mercado Pago could not complete its payment (HOS-4525). */
function planChangeDeclinedLine({ row, t }: LineInput): readonly MySubscriptionStateLine[] {
    if (!row.declinedPlanChange || row.succession?.checkoutOpen) return [];
    // Any other state cannot change plan, and has its own, more urgent, thing to say.
    if (row.status !== 'ACTIVE' && row.status !== 'SUSPENDED') return [];
    const { slug, name } = row.declinedPlanChange.target;
    return [
        {
            testId: 'my-subscription-plan-change-declined',
            text: t(
                row.status === 'SUSPENDED'
                    ? 'account.subscription.mine.planChange.declinedSuspended'
                    : 'account.subscription.mine.planChange.declined',
                undefined,
                {
                    plan: getPlanDisplayName({
                        plan: { slug, name, description: '' },
                        vertical: row.vertical,
                        t
                    })
                }
            )
        }
    ];
}

/** A pause: until when, that nothing is charged, and what is visible meanwhile. */
function pausedLine({ row, t, locale }: LineInput): readonly MySubscriptionStateLine[] {
    const date = row.pause?.expectedEndAt
        ? formatSelfCancelDate({ iso: row.pause.expectedEndAt, locale })
        : null;
    if (row.pause?.reason === 'COURTESY') {
        return date
            ? [
                  {
                      testId: 'my-subscription-paused',
                      text: t('account.subscription.mine.courtesyUntil', undefined, { date })
                  }
              ]
            : [];
    }
    const effect = resolveCoverageEffect({ vertical: row.vertical });
    return [
        {
            testId: 'my-subscription-paused',
            text: date
                ? t(`account.subscription.mine.pausedUntil.${effect}`, undefined, { date })
                : t('account.subscription.mine.planChange.reason.paused')
        }
    ];
}

/** A failed charge still in time: how to fix it and by when. */
function graceLine({ row, t, locale }: LineInput): readonly MySubscriptionStateLine[] {
    if (row.paymentMethod === 'MANUAL') {
        return [
            {
                testId: 'my-subscription-plan-change-grace',
                text: t('account.subscription.mine.graceNotice.MANUAL')
            }
        ];
    }
    const date = row.graceEndsAt ? formatSelfCancelDate({ iso: row.graceEndsAt, locale }) : null;
    return [
        {
            testId: 'my-subscription-grace',
            text: date
                ? t('account.subscription.mine.graceNotice.CARD', undefined, { date })
                : t('account.subscription.mine.graceChangePlan.CARD')
        },
        {
            testId: 'my-subscription-grace-steps',
            text: t('account.subscription.mine.updateCard.steps')
        }
    ];
}

/** A suspension: why, what it hides and the way back that exists today. */
function suspendedLine({ row, t }: LineInput): readonly MySubscriptionStateLine[] {
    // An open plan change is already the way back, told by its own line.
    if (row.succession?.checkoutOpen) return [];
    const effect = resolveCoverageEffect({ vertical: row.vertical });
    return [
        {
            testId: 'my-subscription-suspended',
            text: `${t(`account.subscription.mine.suspended.${effect}`)} ${t(
                `account.subscription.mine.suspended.next.${row.paymentMethod}`
            )}`
        }
    ];
}

/** A scheduled end: the last day of service and when they can subscribe again. */
function scheduledLine({ row, t, locale }: LineInput): readonly MySubscriptionStateLine[] {
    if (!row.serviceEndsAt) return [];
    const date = formatSelfCancelDate({ iso: row.serviceEndsAt, locale }) ?? '';
    const { kind, lineKey, addonsLineKey } = resolveScheduledRenewal({ row });
    const text = t(lineKey, undefined, { date });
    return [
        {
            testId: 'my-subscription-scheduled-end',
            text:
                kind === 'SCHEDULED_BY_OWNER'
                    ? `${text} ${t('account.subscription.mine.scheduledReturn')}`
                    : text
        },
        ...(addonsLineKey
            ? [
                  {
                      testId: 'my-subscription-scheduled-addons',
                      text: t(addonsLineKey, undefined, { date })
                  }
              ]
            : [])
    ];
}

/** A queued plan change of an active subscription: the plan it moves to, its price and date. */
function scheduledChangeLine({ row, t, locale }: LineInput): readonly MySubscriptionStateLine[] {
    if (row.status !== 'ACTIVE' || !row.scheduledChange) return [];
    const { target, effectiveAt } = row.scheduledChange;
    const date = formatSelfCancelDate({ iso: effectiveAt, locale }) ?? '';
    return [
        {
            testId: 'my-subscription-scheduled-change',
            text: target
                ? t('account.subscription.mine.planChange.scheduledTo', undefined, {
                      plan: getPlanDisplayName({
                          plan: { slug: target.slug, name: target.name, description: '' },
                          vertical: row.vertical,
                          t
                      }),
                      amount: formatMinor({
                          amount: target.amount,
                          currency: target.currency,
                          locale
                      }),
                      cycle: t(SIGNUP_CYCLE_LABEL_KEY[target.cycle]),
                      date
                  })
                : t('account.subscription.mine.planChange.downgrade', undefined, { date })
        }
    ];
}

const LINES_BY_STATUS: Partial<
    Record<Row['status'], (input: LineInput) => readonly MySubscriptionStateLine[]>
> = {
    PAUSED: pausedLine,
    GRACE_PERIOD: graceLine,
    SUSPENDED: suspendedLine,
    CANCEL_SCHEDULED: scheduledLine
};

/**
 * Resolves the paragraphs a subscription card shows about its state.
 *
 * @param input.row - One subscription of the owner.
 * @param input.locale - Page locale.
 * @param input.t - Translator.
 * @returns The lines in reading order; empty for an active subscription with nothing pending.
 */
export function resolveMySubscriptionStateLines(
    input: LineInput
): readonly MySubscriptionStateLine[] {
    return [
        ...(LINES_BY_STATUS[input.row.status]?.(input) ?? []),
        ...scheduledChangeLine(input),
        ...planChangeLine(input),
        ...planChangeDeclinedLine(input)
    ];
}
