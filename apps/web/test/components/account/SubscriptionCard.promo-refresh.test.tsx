/**
 * @file SubscriptionCard.promo-refresh.test.tsx
 * @description HOS-2697 x HOS-2698 regression: on the composed card (the kit PlanSummary with
 * the island in its `money` slot, as MySubscriptions.astro mounts it), redeeming a first
 * discount on a plan with no discount must re-order the money lines and move the emphasis to
 * the new amount, not just swap the renewal text under a stale price-first layout.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromoCodeRedeem } from '@/components/account/PromoCodeRedeem.client';
import { SubscriptionNextCharge } from '@/components/account/SubscriptionNextCharge.client';
import { PlanSummary } from '@/components/account/ui';
import { billingSubscriptionApi, promoCodeApi } from '@/lib/api/endpoints-protected';

vi.mock('@/lib/api/endpoints-protected', () => ({
    promoCodeApi: { redeem: vi.fn() },
    billingSubscriptionApi: { listMine: vi.fn() }
}));
beforeEach(() => vi.clearAllMocks());

const id = '123e4567-e89b-42d3-a456-426614174000';
const base = {
    id,
    vertical: 'venue',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    serviceEndsAt: null,
    graceEndsAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    paidAfterCancellation: null,
    pause: null,
    succession: null,
    plan: { slug: 'test', name: 'Test', amount: 10000, currency: 'ARS', cycle: 'monthly' }
} as const;
const at = '2026-12-29T03:00:00.000Z';

describe('subscription card after redeeming a first discount', () => {
    it('leads with the next charge and emphasizes only its amount', async () => {
        const initial = {
            ...base,
            promo: null,
            nextCharge: { at, amount: 10000, currency: 'ARS' }
        };
        const updated = {
            ...base,
            promo: { endsAt: null },
            nextCharge: { at, amount: 7000, currency: 'ARS' }
        };
        vi.mocked(promoCodeApi.redeem).mockResolvedValue({
            ok: true,
            data: {
                kind: 'DISCOUNT',
                redemptionId: id,
                previousAmountMinor: 8000,
                afterAmountMinor: 10000,
                amountMinor: 7000,
                currency: 'ARS',
                durationKind: 'FIRST_CHARGE',
                remainingCharges: 1
            }
        } as never);
        vi.mocked(billingSubscriptionApi.listMine).mockResolvedValueOnce({
            ok: true,
            data: {
                subscriptions: [updated],
                deferredCourtesies: [],
                declinedSignups: [],
                expiredDeclinedSignups: []
            }
        } as never);
        render(
            <>
                <PlanSummary
                    name="Test"
                    money={
                        <SubscriptionNextCharge
                            initialRow={initial as never}
                            locale="es"
                        />
                    }
                />
                <PromoCodeRedeem
                    vertical="venue"
                    locale="es"
                    offer="SUBSCRIPTION"
                    subscriptionId={id}
                />
            </>
        );
        const lineOf = (testId: string) =>
            screen.getByTestId(testId).closest('p') as HTMLParagraphElement;
        // Before: no discount, the price leads.
        expect(
            lineOf('my-subscription-price').compareDocumentPosition(
                lineOf('my-subscription-next-charge')
            ) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();

        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ONE' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));

        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-next-charge')).toHaveTextContent('$ 70,00')
        );
        const next = lineOf('my-subscription-next-charge');
        const price = lineOf('my-subscription-price');
        expect(next.compareDocumentPosition(price) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(next.className).toMatch(/price/u);
        expect(price.className).not.toMatch(/price/u);
        expect(next.textContent).toBe(
            'Próximo pago: $\u00a070,00 el 29 de diciembre de 2026, con tu descuento.'
        );
        expect(next.querySelector('strong')?.textContent).toBe('$\u00a070,00');
        expect(price.textContent).toMatch(/^Precio normal: .*100/u);
        expect(document.querySelector('[data-emphasis]')).toHaveAttribute(
            'data-emphasis',
            'renewal'
        );
    });
});
