import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
    findActiveSuccessor,
    MY_SUBSCRIPTION_PRICE_SHOWN,
    resolveMySubscriptionSummary,
    resolveMySubscriptionVerticalLabelKey
} from '../../../src/lib/billing/my-subscription-summary';
import { formatSelfCancelDate } from '../../../src/lib/billing/self-cancel';
import { formatPrice } from '../../../src/lib/format-utils';
import { createTranslations, type TranslationFn } from '../../../src/lib/i18n';

const fallbackT: TranslationFn = (key, fallback, params) =>
    `${fallback ?? key}${params ? ` ${JSON.stringify(params)}` : ''}`;
const translatedT: TranslationFn = (key, fallback) =>
    key === 'billing.plan.owner-basico.name' ? 'Básico' : (fallback ?? key);
type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];
const row = (overrides: Partial<Row> = {}): Row => ({
    id: '00000000-0000-4000-8000-000000000001',
    vertical: 'accommodation',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    serviceEndsAt: null,
    graceEndsAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    paidAfterCancellation: null,
    plan: { slug: 'owner-basico', name: 'Basic', amount: 18000, currency: 'ARS', cycle: 'monthly' },
    nextCharge: null,
    ...overrides
});

describe('resolveMySubscriptionSummary — TEST:1755:5', () => {
    it('resolves the plan slug translation and falls back to the anchored plan name', () => {
        expect(
            resolveMySubscriptionSummary({ row: row(), locale: 'es', t: translatedT }).title
        ).toBe('Básico');
        expect(
            resolveMySubscriptionSummary({
                row: row({ plan: { ...row().plan, slug: 'missing' } }),
                locale: 'es',
                t: fallbackT
            }).title
        ).toBe('Basic');
    });
});

describe('resolveMySubscriptionSummary tourist plan name — HOS-2752', () => {
    it.each([
        ['es', 'Turista VIP'],
        ['en', 'Tourist VIP'],
        ['pt', 'Turista VIP']
    ] as const)('shows the full plan name, not the bare catalog "VIP", in %s', (locale, name) => {
        const t = createTranslations(locale).t;
        const tourist = row({
            vertical: 'tourist',
            plan: { ...row().plan, slug: 'tourist-vip', name: 'VIP' }
        });
        expect(resolveMySubscriptionSummary({ row: tourist, locale, t }).title).toBe(name);
    });

    it('keeps the catalog name for every other vertical', () => {
        const t = createTranslations('es').t;
        expect(resolveMySubscriptionSummary({ row: row(), locale: 'es', t }).title).toBe('Básico');
    });
});

describe('resolveMySubscriptionSummary discount lines — HOS-2694', () => {
    const discounted = row({
        promo: { endsAt: null },
        nextCharge: { at: '2026-12-01T03:00:00.000Z', amount: 14000, currency: 'ARS' }
    });

    it('says the next charge is discounted and shows the normal price', () => {
        // Arrange / Act
        const summary = resolveMySubscriptionSummary({
            row: discounted,
            locale: 'es',
            t: fallbackT
        });
        // Assert
        expect(summary.nextChargeLine).toContain('account.subscription.mine.nextChargeDiscounted');
        expect(summary.priceLine).toContain('account.subscription.mine.listPrice');
    });

    it('HOS-2698 leads with the next charge and cuts the line around its amount', () => {
        const summary = resolveMySubscriptionSummary({
            row: discounted,
            locale: 'es',
            t: (key, _fallback, params) =>
                `<${key}|${String(params?.amount)}|${String(params?.date)}>`
        });
        expect(summary.emphasis).toBe('renewal');
        expect(summary.nextChargeParts).not.toBeNull();
        const parts = summary.nextChargeParts;
        expect(`${parts?.before}${parts?.amount}${parts?.after}`).toBe(summary.nextChargeLine);
        // HOS-2697: a discounted charge always shows its centavos, so the card matches the
        // redeem notice ("$ 70,00") instead of flipping to "$ 70" after the refresh.
        expect(parts?.amount).toBe(
            formatPrice({ amount: 140, currency: 'ARS', locale: 'es', showDecimals: true })
        );
    });

    it('HOS-2698 keeps the price leading and uncut without a discount', () => {
        const summary = resolveMySubscriptionSummary({
            row: { ...discounted, promo: null },
            locale: 'es',
            t: fallbackT
        });
        expect(summary.emphasis).toBe('price');
        expect(summary.nextChargeParts).toBeNull();
    });

    it('does not claim a discount without a promo', () => {
        const summary = resolveMySubscriptionSummary({
            row: { ...discounted, promo: null },
            locale: 'es',
            t: fallbackT
        });
        expect(summary.nextChargeLine).toContain('account.subscription.mine.nextCharge');
        expect(summary.nextChargeLine).not.toContain('Discounted');
        expect(summary.priceLine).toContain('account.subscription.mine.price');
    });
});

describe('findActiveSuccessor — HOS-2220', () => {
    it('finds the active successor so the predecessor can be shown as replaced', () => {
        const predecessor = row({ id: 'old-subscription' });
        const successor = row({ id: 'new-subscription', predecessorId: predecessor.id });
        expect(
            findActiveSuccessor({ row: predecessor, subscriptions: [predecessor, successor] })
        ).toBe(successor);
    });

    it('does not treat a pending or inactive successor as a replacement', () => {
        const predecessor = row({ id: 'old-subscription' });
        const successor = row({
            id: 'new-subscription',
            status: 'SUSPENDED',
            predecessorId: predecessor.id
        });
        expect(
            findActiveSuccessor({ row: predecessor, subscriptions: [predecessor, successor] })
        ).toBeNull();
    });
});

describe('resolveMySubscriptionVerticalLabelKey — TEST:1755:6', () => {
    it.each([
        ['accommodation', 'accommodation'],
        ['venue', 'venue'],
        ['experience', 'experience'],
        ['tourist', 'tourist'],
        ['partner', 'partner']
    ])('maps %s to the account label key', (vertical, key) => {
        expect(resolveMySubscriptionVerticalLabelKey({ vertical })).toBe(
            `account.subscription.mine.vertical.${key}`
        );
    });
    it('maps an unknown vertical to the unknown key', () => {
        expect(resolveMySubscriptionVerticalLabelKey({ vertical: 'otra' })).toBe(
            'account.subscription.mine.vertical.unknown'
        );
    });
});

describe('resolveMySubscriptionSummary — TEST:1755:7', () => {
    it('shows list price and cycle only in active and grace states', () => {
        expect(MY_SUBSCRIPTION_PRICE_SHOWN).toEqual({
            ACTIVE: true,
            GRACE_PERIOD: true,
            SUSPENDED: false,
            CANCEL_SCHEDULED: false,
            PAUSED: false,
            PENDING_AUTHORIZATION: false,
            CHARGE_DECLINED: false
        });
        const expected = `account.subscription.mine.price ${JSON.stringify({
            amount: formatPrice({
                amount: 180,
                currency: 'ARS',
                locale: 'es',
                showDecimals: false
            }),
            cycle: 'billing.checkout.signup.cycle.monthly'
        })}`;
        expect(
            resolveMySubscriptionSummary({ row: row(), locale: 'es', t: fallbackT }).priceLine
        ).toBe(expected);
        expect(
            resolveMySubscriptionSummary({
                row: row({ status: 'GRACE_PERIOD' }),
                locale: 'es',
                t: fallbackT
            }).priceLine
        ).toBe(expected);
        expect(
            resolveMySubscriptionSummary({
                row: row({ plan: { ...row().plan, amount: 18050 } }),
                locale: 'es',
                t: fallbackT
            }).priceLine
        ).toBe(
            `account.subscription.mine.price ${JSON.stringify({
                amount: formatPrice({
                    amount: 180.5,
                    currency: 'ARS',
                    locale: 'es',
                    showDecimals: true
                }),
                cycle: 'billing.checkout.signup.cycle.monthly'
            })}`
        );
        for (const status of ['SUSPENDED', 'CANCEL_SCHEDULED'] as const)
            expect(
                resolveMySubscriptionSummary({ row: row({ status }), locale: 'es', t: fallbackT })
                    .priceLine
            ).toBeNull();
    });
});

describe('resolveMySubscriptionSummary — TEST:1755:8', () => {
    it('formats the API-provided next charge date and amount, or returns null', () => {
        const nextCharge = { at: '2026-11-12T12:00:00.000Z', amount: 14400, currency: 'ARS' };
        expect(
            resolveMySubscriptionSummary({ row: row({ nextCharge }), locale: 'es', t: fallbackT })
                .nextChargeLine
        ).toBe(
            `account.subscription.mine.nextCharge ${JSON.stringify({ date: formatSelfCancelDate({ iso: nextCharge.at, locale: 'es' }), amount: formatPrice({ amount: 144, currency: 'ARS', locale: 'es', showDecimals: false }) })}`
        );
        expect(
            resolveMySubscriptionSummary({ row: row(), locale: 'es', t: fallbackT }).nextChargeLine
        ).toBeNull();
    });
});
