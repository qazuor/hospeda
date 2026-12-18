/**
 * HOS-3143 regression: a referee with the 50% first-payment discount was charged $ 9.000 by
 * Mercado Pago while the checkout summary still said $ 18.000. The summary now shows the first
 * charge and the regular charge as two rows whenever a promo covers a limited number of charges,
 * and a typed code can be previewed with "Aplicar".
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignupCheckout } from '@/components/billing/SignupCheckout.client';

const api = vi.hoisted(() => ({
    start: vi.fn(),
    cancelPendingAttempt: vi.fn(),
    signupNotice: vi.fn()
}));
const getRefereeDiscount = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: api }));
vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: { getRefereeDiscount }
}));

const basePlan = {
    name: 'Básico',
    amount: 1800000,
    currency: 'ARS' as const,
    cycle: 'monthly' as const
};
const props = {
    locale: 'es' as const,
    billingOptionId: '123e4567-e89b-42d3-a456-426614174000',
    accountEmail: 'account@example.test',
    plansHref: '/es/planes/',
    trialNotice: null,
    touristVipNotice: null,
    pendingAttempt: null,
    manualPaymentOnly: false
};
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const notice = (plan: unknown) => ({
    ok: true,
    data: {
        plan,
        pendingAttempt: null,
        vertical: 'accommodation',
        touristVip: { status: 'NOT_AFFECTED' },
        trial: { status: 'NOT_RUNNING' }
    }
});

beforeEach(() => {
    vi.resetAllMocks();
    getRefereeDiscount.mockResolvedValue({ ok: false, error: { status: 401 } });
});

describe('HOS-3143 the summary states the first charge and the regular charge', () => {
    it('shows the referral first charge, the struck list price and the regular amount after it', () => {
        // Arrange + Act
        render(
            <SignupCheckout
                {...props}
                planSummary={{
                    ...basePlan,
                    promo: {
                        codes: ['REFERIDO-50'],
                        amount: 900000,
                        chargesLeft: 1,
                        referral: true
                    }
                }}
            />
        );

        // Assert
        const summary = screen.getByTestId('signup-checkout-plan-summary');
        expect(within(summary).getByText('Primer pago')).toBeInTheDocument();
        const first = within(summary).getByTestId('signup-checkout-first-charge');
        expect(within(first).getByText('$ 9.000')).toBeInTheDocument();
        expect(text(within(first).getByTestId('signup-checkout-list-price'))).toBe('$ 18.000');
        expect(text(within(first).getByTestId('signup-checkout-promo-badge'))).toBe(
            'Descuento por referido'
        );
        expect(within(summary).getByText('Desde el 2.º pago')).toBeInTheDocument();
        expect(text(within(summary).getByTestId('signup-checkout-regular-charge'))).toBe(
            '$ 18.000 por mes'
        );
        expect(within(summary).queryByText('Total por período')).toBeNull();
    });

    it('names the code and the number of discounted charges for a typed code', () => {
        render(
            <SignupCheckout
                {...props}
                planSummary={{
                    ...basePlan,
                    promo: { codes: ['VERANO20'], amount: 1440000, chargesLeft: 3 }
                }}
            />
        );

        const summary = screen.getByTestId('signup-checkout-plan-summary');
        expect(within(summary).getByText('Primeros 3 pagos')).toBeInTheDocument();
        expect(text(within(summary).getByTestId('signup-checkout-promo-badge'))).toBe(
            'Código VERANO20'
        );
        expect(within(summary).getByText('Desde el 4.º pago')).toBeInTheDocument();
    });

    it('keeps one total row with the regular amount when there is no promo', () => {
        render(
            <SignupCheckout
                {...props}
                planSummary={basePlan}
            />
        );

        const summary = screen.getByTestId('signup-checkout-plan-summary');
        expect(within(summary).getByText('Total por período')).toBeInTheDocument();
        expect(within(summary).getByText('$ 18.000')).toBeInTheDocument();
        expect(screen.queryByTestId('signup-checkout-first-charge')).toBeNull();
        expect(screen.queryByTestId('signup-checkout-regular-charge')).toBeNull();
    });
});

describe('HOS-3143 previewing a typed code', () => {
    it('applies the code: the summary shows the first charge the API previewed', async () => {
        // Arrange
        api.signupNotice.mockResolvedValue(
            notice({
                ...basePlan,
                promo: { codes: ['VERANO20'], amount: 1440000, chargesLeft: 1 }
            })
        );
        render(
            <SignupCheckout
                {...props}
                planSummary={basePlan}
            />
        );

        // Act
        fireEvent.change(screen.getByTestId('signup-checkout-promo-code'), {
            target: { value: 'verano 20' }
        });
        fireEvent.click(screen.getByTestId('signup-checkout-promo-apply'));

        // Assert
        await waitFor(() =>
            expect(screen.getByTestId('signup-checkout-first-charge')).toBeInTheDocument()
        );
        expect(api.signupNotice).toHaveBeenCalledWith({
            billingOptionId: props.billingOptionId,
            promoCode: 'VERANO20'
        });
        expect(text(screen.getByTestId('signup-checkout-first-charge'))).toContain('$ 14.400');
        expect(screen.getByTestId('signup-checkout-promo-code-applied')).toBeInTheDocument();
    });

    it('shows the refusal and keeps the list price when the code is refused', async () => {
        api.signupNotice.mockResolvedValue({
            ok: false,
            error: { status: 404, message: 'x', reason: 'PROMO_CODE_NOT_FOUND' }
        });
        render(
            <SignupCheckout
                {...props}
                planSummary={basePlan}
            />
        );

        fireEvent.change(screen.getByTestId('signup-checkout-promo-code'), {
            target: { value: 'NOPE' }
        });
        fireEvent.click(screen.getByTestId('signup-checkout-promo-apply'));

        expect(await screen.findByTestId('signup-checkout-promo-code-error')).toHaveTextContent(
            'No encontramos ese código. Revisalo o dejá el campo vacío.'
        );
        expect(screen.queryByTestId('signup-checkout-first-charge')).toBeNull();
        expect(screen.getByText('Total por período')).toBeInTheDocument();
    });

    it('drops the preview when the code is edited after applying it', async () => {
        api.signupNotice.mockResolvedValue(
            notice({
                ...basePlan,
                promo: { codes: ['VERANO20'], amount: 1440000, chargesLeft: 1 }
            })
        );
        render(
            <SignupCheckout
                {...props}
                planSummary={basePlan}
            />
        );
        const input = screen.getByTestId('signup-checkout-promo-code');
        fireEvent.change(input, { target: { value: 'VERANO20' } });
        fireEvent.click(screen.getByTestId('signup-checkout-promo-apply'));
        await screen.findByTestId('signup-checkout-first-charge');

        fireEvent.change(input, { target: { value: 'VERANO2' } });

        expect(screen.queryByTestId('signup-checkout-first-charge')).toBeNull();
        expect(screen.queryByTestId('signup-checkout-promo-code-applied')).toBeNull();
    });
});
