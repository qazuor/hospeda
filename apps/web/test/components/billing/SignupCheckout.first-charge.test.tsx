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
                        later: [{ fromCharge: 2, amount: 1800000 }],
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
                    promo: {
                        codes: ['VERANO20'],
                        amount: 1440000,
                        chargesLeft: 3,
                        later: [{ fromCharge: 4, amount: 1800000 }]
                    }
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

    it('steps down as stackable promos of different lengths end, with the amounts the API sent', () => {
        // Arrange: 50% for 1 charge and 10% for 3 charges, composed by the API.
        render(
            <SignupCheckout
                {...props}
                planSummary={{
                    ...basePlan,
                    promo: {
                        codes: ['REFERIDO-50', 'OTONO10'],
                        amount: 810000,
                        chargesLeft: 1,
                        later: [
                            { fromCharge: 2, amount: 1620000 },
                            { fromCharge: 4, amount: 1800000 }
                        ]
                    }
                }}
            />
        );

        // Assert: never "list price from the 2nd payment" while the 10% still runs.
        const summary = screen.getByTestId('signup-checkout-plan-summary');
        expect(within(summary).getByText('Del 2.º al 3.º pago')).toBeInTheDocument();
        expect(text(within(summary).getByTestId('signup-checkout-later-charge-2'))).toBe(
            '$ 16.200 por mes'
        );
        expect(within(summary).getByText('Desde el 4.º pago')).toBeInTheDocument();
        expect(text(within(summary).getByTestId('signup-checkout-regular-charge'))).toBe(
            '$ 18.000 por mes'
        );
    });

    it('keeps a FOREVER promo after the first charge instead of the list price', () => {
        render(
            <SignupCheckout
                {...props}
                planSummary={{
                    ...basePlan,
                    promo: {
                        codes: ['REFERIDO-50', 'SIEMPRE10'],
                        amount: 810000,
                        chargesLeft: 1,
                        later: [{ fromCharge: 2, amount: 1620000 }]
                    }
                }}
            />
        );

        expect(screen.getByText('Desde el 2.º pago')).toBeInTheDocument();
        expect(text(screen.getByTestId('signup-checkout-regular-charge'))).toBe('$ 16.200 por mes');
    });

    it('names a single later charge on its own', () => {
        render(
            <SignupCheckout
                {...props}
                planSummary={{
                    ...basePlan,
                    promo: {
                        codes: ['A', 'B'],
                        amount: 810000,
                        chargesLeft: 1,
                        later: [
                            { fromCharge: 2, amount: 1620000 },
                            { fromCharge: 3, amount: 1800000 }
                        ]
                    }
                }}
            />
        );

        expect(screen.getByText('2.º pago')).toBeInTheDocument();
        expect(screen.getByText('Desde el 3.º pago')).toBeInTheDocument();
    });

    it('claims no regular amount when the API sent no schedule', () => {
        render(
            <SignupCheckout
                {...props}
                planSummary={{
                    ...basePlan,
                    promo: { codes: ['VERANO20'], amount: 1440000, chargesLeft: 1 }
                }}
            />
        );

        expect(screen.getByTestId('signup-checkout-first-charge')).toBeInTheDocument();
        expect(screen.queryByTestId('signup-checkout-regular-charge')).toBeNull();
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

    it('drops an answer that lands after the code was edited (stale response)', async () => {
        // Arrange: the preview of VERANO20 is still in flight.
        let answer: (value: unknown) => void = () => {};
        api.signupNotice.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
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

        // Act: the person edits the code, then the old answer arrives.
        fireEvent.change(input, { target: { value: 'VERANO2' } });
        answer(
            notice({
                ...basePlan,
                promo: { codes: ['VERANO20'], amount: 1440000, chargesLeft: 1 }
            })
        );

        // Assert: the summary keeps the list price for the code now in the field.
        await waitFor(() => expect(screen.getByText('Total por período')).toBeInTheDocument());
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(screen.queryByTestId('signup-checkout-first-charge')).toBeNull();
        expect(screen.queryByTestId('signup-checkout-promo-code-applied')).toBeNull();
    });

    it('shows the latest applied code when an older answer arrives after it', async () => {
        // Arrange: the first apply is slow, the second one answers at once.
        let slow: (value: unknown) => void = () => {};
        api.signupNotice
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    slow = resolve;
                })
            )
            .mockResolvedValueOnce(
                notice({
                    ...basePlan,
                    promo: { codes: ['OTONO10'], amount: 1620000, chargesLeft: 1 }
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
        fireEvent.change(input, { target: { value: 'OTONO10' } });
        fireEvent.click(screen.getByTestId('signup-checkout-promo-apply'));
        await waitFor(() =>
            expect(text(screen.getByTestId('signup-checkout-first-charge'))).toContain('$ 16.200')
        );

        // Act: the VERANO20 answer lands late.
        slow(
            notice({
                ...basePlan,
                promo: { codes: ['VERANO20'], amount: 1440000, chargesLeft: 1 }
            })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Assert
        expect(text(screen.getByTestId('signup-checkout-first-charge'))).toContain('$ 16.200');
        expect(text(screen.getByTestId('signup-checkout-first-charge'))).not.toContain('$ 14.400');
    });
});
