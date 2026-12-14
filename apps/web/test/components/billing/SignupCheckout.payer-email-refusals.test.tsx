/**
 * HOS-3021: the checkout warns about a `+` in the payer email before submit (never blocking it)
 * and tells apart the two Mercado Pago refusals the person fixes by typing another email.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignupCheckout } from '@/components/billing/SignupCheckout.client';

const start = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: { start } }));

const props = {
    locale: 'es' as const,
    billingOptionId: '123e4567-e89b-42d3-a456-426614174000',
    accountEmail: 'account@example.test',
    plansHref: '/es/planes/',
    trialNotice: null,
    touristVipNotice: null,
    planSummary: null,
    pendingAttempt: null
};

function refusedWith(cause: string) {
    return {
        ok: false,
        error: {
            status: 422,
            code: 'VALIDATION_ERROR',
            reason: 'PROVIDER_REJECTED',
            details: { cause }
        }
    };
}

beforeEach(() => vi.resetAllMocks());

describe('TEST:3021:3 the `+` warning on the checkout payer email', () => {
    it('shows the warning while the email contains `+` and hides it without one', () => {
        // Arrange
        render(<SignupCheckout {...props} />);
        const input = screen.getByTestId('signup-checkout-payer-email');
        expect(screen.queryByTestId('signup-checkout-payer-email-plus-warning')).toBeNull();

        // Act
        fireEvent.change(input, { target: { value: 'nombre+algo@gmail.com' } });

        // Assert
        expect(screen.getByTestId('signup-checkout-payer-email-plus-warning')).toHaveTextContent(
            'Mercado Pago no acepta emails con «+»'
        );
        fireEvent.change(input, { target: { value: 'nombre@gmail.com' } });
        expect(screen.queryByTestId('signup-checkout-payer-email-plus-warning')).toBeNull();
    });

    it('is a warning, not a block: the signup still starts with the `+` email', async () => {
        // Arrange
        start.mockResolvedValue(refusedWith('CREATION_FAILED'));
        render(<SignupCheckout {...props} />);
        fireEvent.change(screen.getByTestId('signup-checkout-payer-email'), {
            target: { value: 'nombre+algo@gmail.com' }
        });

        // Act
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));

        // Assert
        await waitFor(() =>
            expect(start).toHaveBeenCalledWith({
                billingOptionId: props.billingOptionId,
                payerEmail: 'nombre+algo@gmail.com'
            })
        );
    });
});

describe('TEST:3021:4 the checkout says why the email was refused', () => {
    it('explains that Mercado Pago does not accept `+` only when the refused email has one', async () => {
        // Arrange
        start.mockResolvedValue(refusedWith('PAYER_EMAIL_NOT_ACCEPTED'));
        render(
            <SignupCheckout
                {...props}
                accountEmail="nombre+algo@gmail.com"
            />
        );

        // Act
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));

        // Assert
        const note = await screen.findByTestId('signup-checkout-payer-email-refused');
        expect(note.textContent).toContain('no acepta emails con «+»');
        expect(note.textContent).toContain('sin el alias');
    });

    it('keeps the neutral text when the refused email has no `+`', async () => {
        // Arrange
        start.mockResolvedValue(refusedWith('PAYER_EMAIL_NOT_ACCEPTED'));
        render(<SignupCheckout {...props} />);

        // Act
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));

        // Assert
        const note = await screen.findByTestId('signup-checkout-payer-email-refused');
        expect(note.textContent).not.toContain('«+»');
        expect(note.textContent).toContain('Mercado Pago no aceptó ese email');
    });

    it('lists the plus warning region in the input description', () => {
        // Arrange
        render(<SignupCheckout {...props} />);
        const input = screen.getByTestId('signup-checkout-payer-email');
        fireEvent.change(input, { target: { value: 'a+b@gmail.com' } });

        // Act
        const warning = screen.getByTestId('signup-checkout-payer-email-plus-warning');

        // Assert
        const region = warning.parentElement;
        expect(region?.getAttribute('aria-live')).toBe('polite');
        expect(input.getAttribute('aria-describedby')?.split(/\s+/)).toContain(region?.id);
    });

    it('says the email belongs to an account of another country on a site mismatch', async () => {
        // Arrange
        start.mockResolvedValue(refusedWith('PAYER_SITE_MISMATCH'));
        render(<SignupCheckout {...props} />);

        // Act
        fireEvent.click(screen.getByTestId('signup-checkout-confirm'));

        // Assert
        const note = await screen.findByTestId('signup-checkout-payer-email-refused');
        expect(note.textContent).toContain('otro país');
        expect(note.textContent).toContain('Mercado Pago Argentina');
        expect(note.textContent).not.toContain('«+»');
    });
});
