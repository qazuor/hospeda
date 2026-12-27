/**
 * Owner decision of 2026-12-27: signing up while Mercado Pago has not confirmed that the cancelled
 * subscription stopped charging warns about the double charge and never blocks.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignupCheckout } from '@/components/billing/SignupCheckout.client';
import { MERCADO_PAGO_SUBSCRIPTIONS_URL } from '@/lib/billing/mercado-pago-links';

const api = vi.hoisted(() => ({
    start: vi.fn(),
    cancelPendingAttempt: vi.fn(),
    signupNotice: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: api }));
vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: {
        getRefereeDiscount: vi.fn().mockResolvedValue({ ok: false, error: { status: 401 } })
    }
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

describe('SignupCheckout unconfirmed charge warning', () => {
    beforeEach(() => {
        api.start.mockReset();
        api.start.mockResolvedValue({ ok: false, error: { status: 500 } });
    });

    it('warns about the double charge and links to Mercado Pago', () => {
        render(
            <SignupCheckout
                {...props}
                unconfirmedCharge
            />
        );
        const notice = screen.getByTestId('signup-checkout-unconfirmed-charge');
        expect(notice).toHaveTextContent('podrías pagar dos veces');
        expect(within(notice).getByRole('link')).toHaveAttribute(
            'href',
            MERCADO_PAGO_SUBSCRIPTIONS_URL
        );
    });

    it('still lets the person sign up', async () => {
        render(
            <SignupCheckout
                {...props}
                unconfirmedCharge
            />
        );
        const confirm = screen.getByTestId('signup-checkout-confirm');
        expect(confirm).toBeEnabled();
        fireEvent.click(confirm);
        await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
    });

    it('says nothing when there is no unconfirmed charge', () => {
        render(<SignupCheckout {...props} />);
        expect(screen.queryByTestId('signup-checkout-unconfirmed-charge')).toBeNull();
    });
});
