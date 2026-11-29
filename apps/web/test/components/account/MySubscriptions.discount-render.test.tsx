/**
 * HOS-2698: a REAL render of the money lines of a subscription card.
 *
 * `MySubscriptions.astro` cannot render in Vitest (no Astro transform in this pipeline), so the
 * source tests there prove a prop is declared, not what the owner sees. Here the real
 * `resolveMySubscriptionSummary` (real es copy, real formatter) feeds the real kit `PlanSummary`
 * with exactly the props the Astro file passes (`emphasis`, `price`, `renewal` cut around the
 * amount), and the DOM is asserted: which line comes first, which one is secondary, and which
 * part is the prominent amount.
 */
import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { PlanSummary } from '@/components/account/ui';
import { resolveMySubscriptionSummary } from '@/lib/billing/my-subscription-summary';
import { createTranslations } from '@/lib/i18n';

type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];
const { t } = createTranslations('es');
const row = (overrides: Partial<Row> = {}): Row => ({
    id: '00000000-0000-4000-8000-000000000001',
    vertical: 'accommodation',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    serviceEndsAt: null,
    graceEndsAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    paidAfterCancellation: null,
    plan: {
        slug: 'owner-basico',
        name: 'Basic',
        amount: 18000_00,
        currency: 'ARS',
        cycle: 'monthly'
    },
    nextCharge: { at: '2026-12-29T03:00:00.000Z', amount: 14300_00, currency: 'ARS' },
    ...overrides
});

/** The same props `MySubscriptions.astro` hands to `PlanSummary`. */
function Card({ source }: { readonly source: Row }) {
    const summary = resolveMySubscriptionSummary({ row: source, locale: 'es', t });
    const parts = summary.nextChargeParts;
    return (
        <PlanSummary
            name={summary.title}
            emphasis={summary.emphasis}
            price={
                summary.priceLine ? <span data-testid="price">{summary.priceLine}</span> : undefined
            }
            renewal={
                summary.nextChargeLine ? (
                    <span data-testid="next-charge">
                        {parts ? (
                            <>
                                {parts.before}
                                <strong>{parts.amount}</strong>
                                {parts.after}
                            </>
                        ) : (
                            summary.nextChargeLine
                        )}
                    </span>
                ) : undefined
            }
        />
    );
}

const lineOf = (testId: string) => screen.getByTestId(testId).closest('p') as HTMLParagraphElement;

describe('subscription card money lines (real render)', () => {
    it('a discounted card leads with the next charge and demotes the normal price', () => {
        render(<Card source={row({ promo: { endsAt: null } })} />);

        const next = lineOf('next-charge');
        const price = lineOf('price');
        expect(next.compareDocumentPosition(price) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(next.className).toMatch(/price/u);
        expect(price.className).not.toMatch(/price/u);
        expect(price.className).toMatch(/line/u);
        expect(
            screen.getByRole('article').querySelector('.lines, [data-emphasis]')
        ).toHaveAttribute('data-emphasis', 'renewal');
        // Only the amount is prominent; the sentence around it stays readable.
        expect(next.querySelector('strong')?.textContent).toMatch(/14\.300/u);
        expect(next.textContent).toMatch(/con tu descuento/u);
        expect(next.textContent).toMatch(
            /^Próximo pago: .*14\.300.* el 29 de diciembre de 2026, con tu descuento\.$/u
        );
        expect(price.textContent).toMatch(/18\.000/u);
    });

    it('a card without a discount keeps the plan price as the leading line', () => {
        render(<Card source={row({ promo: null })} />);

        const next = lineOf('next-charge');
        const price = lineOf('price');
        expect(price.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(price.className).toMatch(/price/u);
        expect(next.className).not.toMatch(/price/u);
        expect(next.querySelector('strong')).toBeNull();
        expect(screen.getByRole('article').querySelector('[data-emphasis]')).toHaveAttribute(
            'data-emphasis',
            'price'
        );
    });
});
