import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignupCheckout } from '@/components/billing/SignupCheckout.client';
import type { SIGNUP_PROMO_REJECTION_KEY } from '@/lib/billing/signup-promo';

const start = vi.hoisted(() => vi.fn());
const getRefereeDiscount = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: { start } }));
vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: { getRefereeDiscount }
}));

const props = {
    locale: 'es' as const,
    billingOptionId: '123e4567-e89b-42d3-a456-426614174000',
    accountEmail: 'account@example.test',
    plansHref: '/es/planes/',
    trialNotice: null,
    touristVipNotice: null,
    planSummary: null,
    pendingAttempt: null,
    manualPaymentOnly: false
};
const success = {
    ok: true,
    data: {
        subscriptionId: '123e4567-e89b-42d3-a456-426614174001',
        authorizationId: 'authorization-1',
        checkoutUrl: null,
        vertical: 'tourist',
        authorizationWindowEndsAt: '2026-10-13T02:30:00.000Z'
    }
};
const refusal = (status: number, reason: string) => ({
    ok: false,
    error: { status, message: 'api prose that must never show', reason }
});
const MESSAGES: Record<keyof typeof SIGNUP_PROMO_REJECTION_KEY, string> = {
    PROMO_CODE_NOT_FOUND: 'No encontramos ese código. Revisalo o dejá el campo vacío.',
    PROMO_CODE_NOT_FOR_VERTICAL: 'Este código no se puede usar con este plan.',
    PROMO_CODE_NOT_AVAILABLE: 'Este código ya no está disponible.',
    PROMO_UNSUPPORTED_CURRENCY: 'Este código no está disponible para la moneda de este plan.',
    PROMO_BELOW_PROVIDER_MINIMUM:
        'Con este código, el importe quedaría por debajo del mínimo que Mercado Pago permite cobrar.',
    PROMO_CODE_ALREADY_REDEEMED: 'Ya usaste este código.',
    PROMO_NOT_COMBINABLE: 'Este código no se puede combinar con tu descuento por referido.'
};
const STATUS: Record<keyof typeof SIGNUP_PROMO_REJECTION_KEY, number> = {
    PROMO_CODE_NOT_FOUND: 404,
    PROMO_CODE_NOT_FOR_VERTICAL: 400,
    PROMO_CODE_NOT_AVAILABLE: 400,
    PROMO_UNSUPPORTED_CURRENCY: 400,
    PROMO_BELOW_PROVIDER_MINIMUM: 400,
    PROMO_CODE_ALREADY_REDEEMED: 409,
    PROMO_NOT_COMBINABLE: 409
};

beforeEach(() => {
    start.mockReset();
    getRefereeDiscount.mockReset();
    getRefereeDiscount.mockResolvedValue({ ok: true, data: { eligible: false, offer: null } });
});

describe('HOS-3104 checkout promo code field', () => {
    it('sends the typed code, normalised, with the payer email', async () => {
        start.mockResolvedValue(success);
        render(<SignupCheckout {...props} />);
        fireEvent.change(screen.getByTestId('signup-checkout-promo-code'), {
            target: { value: ' amigos 10 ' }
        });
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));
        await screen.findByTestId('signup-checkout-pending');
        expect(start).toHaveBeenCalledWith({
            billingOptionId: props.billingOptionId,
            payerEmail: props.accountEmail,
            promoCode: 'AMIGOS10'
        });
    });

    it('omits the promo code when the field is empty', async () => {
        start.mockResolvedValue(success);
        render(<SignupCheckout {...props} />);
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));
        await screen.findByTestId('signup-checkout-pending');
        const sent = start.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(sent.promoCode).toBeUndefined();
    });

    it.each(
        Object.keys(MESSAGES) as (keyof typeof MESSAGES)[]
    )('shows the %s message next to the field and keeps the form open', async (reason) => {
        start.mockResolvedValue(refusal(STATUS[reason], reason));
        render(<SignupCheckout {...props} />);
        const input = screen.getByTestId('signup-checkout-promo-code');
        fireEvent.change(input, { target: { value: 'CODE1' } });
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));
        const error = await screen.findByTestId('signup-checkout-promo-code-error');
        expect(error).toHaveTextContent(MESSAGES[reason]);
        expect(error).not.toHaveTextContent('api prose');
        expect(input).toHaveAttribute('aria-invalid', 'true');
        expect(input.getAttribute('aria-describedby')?.split(/\s+/)).toContain(error.id);
        expect(input).toHaveValue('CODE1');
        expect(screen.queryByTestId('signup-checkout-rejection')).not.toBeInTheDocument();
        expect(screen.getByTestId('signup-checkout-confirm')).not.toBeDisabled();
    });

    it('clears the refusal when the code is edited and lets the next start go through', async () => {
        start.mockResolvedValueOnce(refusal(404, 'PROMO_CODE_NOT_FOUND'));
        render(<SignupCheckout {...props} />);
        const input = screen.getByTestId('signup-checkout-promo-code');
        fireEvent.change(input, { target: { value: 'BAD' } });
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));
        await screen.findByTestId('signup-checkout-promo-code-error');
        fireEvent.change(input, { target: { value: '' } });
        await waitFor(() =>
            expect(screen.queryByTestId('signup-checkout-promo-code-error')).not.toBeInTheDocument()
        );
        start.mockResolvedValueOnce(success);
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));
        await screen.findByTestId('signup-checkout-pending');
        expect((start.mock.calls[1]?.[0] as Record<string, unknown>).promoCode).toBeUndefined();
    });

    it('keeps the generic rejection for a failure that is not a promo refusal', async () => {
        start.mockResolvedValue(refusal(422, 'PLAN_NOT_FOR_SALE'));
        render(<SignupCheckout {...props} />);
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));
        expect(await screen.findByTestId('signup-checkout-rejection')).toHaveAttribute(
            'data-reason',
            'PLAN_NOT_FOR_SALE'
        );
        expect(screen.queryByTestId('signup-checkout-promo-code-error')).not.toBeInTheDocument();
    });
});

describe('HOS-3104 checkout referee notice', () => {
    const eligible = {
        ok: true,
        data: {
            eligible: true,
            offer: {
                discountKind: 'PERCENTAGE',
                value: 25,
                durationKind: 'FIRST_CHARGE',
                durationCharges: null
            }
        }
    };
    const plan = (cycle: string) => ({
        name: 'Básico',
        amount: 1800000,
        currency: 'ARS' as const,
        cycle: cycle as 'monthly'
    });

    it('shows the discount on a monthly option', async () => {
        getRefereeDiscount.mockResolvedValue(eligible);
        render(
            <SignupCheckout
                {...props}
                planSummary={plan('monthly')}
            />
        );
        expect(await screen.findByTestId('referee-discount-line')).toHaveTextContent(
            '25% de descuento en tu primer pago mensual'
        );
    });

    it('shows the monthly-only note on an annual option', async () => {
        getRefereeDiscount.mockResolvedValue(eligible);
        render(
            <SignupCheckout
                {...props}
                planSummary={plan('annual')}
            />
        );
        expect(await screen.findByTestId('referee-discount-monthly-only')).toBeInTheDocument();
        expect(screen.queryByTestId('referee-discount-line')).not.toBeInTheDocument();
    });
});
