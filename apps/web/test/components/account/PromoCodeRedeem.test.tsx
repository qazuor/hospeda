import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PromoCodeRedeem } from '@/components/account/PromoCodeRedeem.client';
import { SubscriptionNextCharge } from '@/components/account/SubscriptionNextCharge.client';
import { billingSubscriptionApi, promoCodeApi } from '@/lib/api/endpoints-protected';

vi.mock('@/lib/api/endpoints-protected', () => ({
    promoCodeApi: { redeem: vi.fn() },
    billingSubscriptionApi: { listMine: vi.fn() }
}));
beforeEach(() => vi.clearAllMocks());
const id = '123e4567-e89b-42d3-a456-426614174000';
const discount = (durationKind: 'N_CHARGES' | 'FIRST_CHARGE' | 'FOREVER') => ({
    ok: true as const,
    data: {
        kind: 'DISCOUNT' as const,
        redemptionId: id,
        previousAmountMinor: 8000,
        afterAmountMinor: 10000,
        amountMinor: 7000,
        currency: 'ARS',
        durationKind,
        remainingCharges:
            durationKind === 'N_CHARGES' ? 3 : durationKind === 'FIRST_CHARGE' ? 1 : null
    }
});

describe('AC:B9b:12 HOS-1591 TEST:B9b:12 (support) — promo redemption island', () => {
    it.each(['', '   '])('validates %j beside the field without redeeming', (value) => {
        render(
            <PromoCodeRedeem
                vertical="venue"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        expect(promoCodeApi.redeem).not.toHaveBeenCalled();
        expect(input).toHaveAccessibleDescription(/Ingresá un código promocional/);
    });

    it.each([
        [400, 'Revisá que el código esté completo'],
        [500, 'No pudimos canjear el código']
    ] as const)('distinguishes HTTP %s from the other error path', async (status, message) => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue({
            ok: false,
            error: { status, code: 'TEST', message: 'Request failed' }
        });
        render(
            <PromoCodeRedeem
                vertical="venue"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'BAD' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
    });

    it('HOS-3461 words the agreement refusal of a code', async () => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue({
            ok: false,
            error: { status: 409, code: 'TEST', message: 'x', reason: 'AGREEMENT_MANAGED' }
        } as never);
        render(
            <PromoCodeRedeem
                vertical="venue"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'CODE' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        expect(await screen.findByTestId('promo-redeem-error')).toHaveTextContent(
            'Para cambiar tu plan acordado, contactá a Hospeda.'
        );
    });

    it.each([
        'success',
        'request failed',
        'request rejected',
        'no row',
        'no quote'
    ] as const)('keeps the redeem notice visible when the quote refresh returns %s', async (outcome) => {
        const row = {
            id,
            vertical: 'venue',
            status: 'ACTIVE',
            paymentMethod: 'CARD',
            serviceEndsAt: null,
            graceEndsAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            paidAfterCancellation: null,
            pause: null,
            promo: null,
            succession: null,
            plan: { slug: 'test', name: 'Test', amount: 10000, currency: 'ARS', cycle: 'monthly' },
            nextCharge: { at: '2026-12-29T03:00:00.000Z', amount: 10000, currency: 'ARS' }
        } as const;
        vi.mocked(promoCodeApi.redeem).mockResolvedValue(discount('FIRST_CHARGE') as never);
        const read = vi.mocked(billingSubscriptionApi.listMine);
        if (outcome === 'request rejected') {
            read.mockRejectedValueOnce(new Error('Refresh failed'));
        } else if (outcome === 'request failed') {
            read.mockResolvedValueOnce({
                ok: false,
                error: { status: 500, code: 'TEST', message: 'Refresh failed' }
            });
        } else {
            const updated = {
                ...row,
                promo: { endsAt: null },
                nextCharge: outcome === 'no quote' ? null : { ...row.nextCharge, amount: 7000 }
            };
            read.mockResolvedValueOnce({
                ok: true,
                data: {
                    subscriptions: outcome === 'no row' ? [] : [updated],
                    deferredCourtesies: [],
                    declinedSignups: [],
                    expiredDeclinedSignups: []
                }
            });
        }
        render(
            <>
                <SubscriptionNextCharge
                    initialRow={row}
                    locale="es"
                />
                <PromoCodeRedeem
                    vertical="venue"
                    locale="es"
                    offer="SUBSCRIPTION"
                    subscriptionId={id}
                />
            </>
        );
        // Re-read on every use: a refresh that flips the line order remounts the lines.
        const header = {
            get current() {
                return screen.getByTestId('my-subscription-next-charge');
            }
        };
        expect(header.current).toHaveTextContent('$ 100');
        expect(header.current).not.toHaveTextContent('$ 100,00');
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ONE' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        expect(await screen.findByTestId('promo-redeem-notice')).toHaveTextContent('$ 70,00');
        const hint = 'El descuento se aplicó; el monto se actualiza al recargar la página.';
        if (outcome === 'success') {
            await waitFor(() => expect(header.current).toHaveTextContent('$ 70,00'));
            expect(header.current).not.toHaveTextContent(hint);
        } else {
            await waitFor(() => expect(header.current).toHaveTextContent(hint));
            expect(header.current).toHaveTextContent('$ 100');
        }
    });
    it('announces hydration with data-hydrated only after mount (HOS-2401)', () => {
        render(
            <PromoCodeRedeem
                vertical="accommodation"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        expect(screen.getByTestId('promo-redeem')).toHaveAttribute('data-hydrated', 'true');
    });

    it('shows N charges, discounted amount, later amount, and provider email', async () => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue(discount('N_CHARGES') as never);
        render(
            <PromoCodeRedeem
                vertical="accommodation"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        fireEvent.change(screen.getByLabelText(/código/i), { target: { value: ' save 20 ' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        const notice = await screen.findByTestId('promo-redeem-notice');
        expect(notice).toHaveTextContent('próximos 3 cobros');
        expect(notice).toHaveTextContent('$ 70,00');
        expect(notice).toHaveTextContent('$ 100,00');
        expect(notice).toHaveTextContent('Mercado Pago');
        expect(promoCodeApi.redeem).toHaveBeenCalledWith({
            code: 'SAVE20',
            vertical: 'accommodation'
        });
    });

    it('includes the promo-ending notice for the first charge', async () => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue(discount('FIRST_CHARGE') as never);
        render(
            <PromoCodeRedeem
                vertical="experience"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        fireEvent.change(screen.getByLabelText(/código/i), { target: { value: 'ONE' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        expect(await screen.findByTestId('promo-redeem-notice')).toHaveTextContent(
            'tu promo termina'
        );
    });

    it('does not promise a provider email for a forever discount', async () => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue(discount('FOREVER') as never);
        render(
            <PromoCodeRedeem
                vertical="venue"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        fireEvent.change(screen.getByLabelText(/código/i), { target: { value: 'FOREVER' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        const notice = await screen.findByTestId('promo-redeem-notice');
        expect(notice).toHaveTextContent('sin fecha de fin');
        expect(notice).not.toHaveTextContent('Mercado Pago');
    });

    it('states the number of trial days added', async () => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue({
            ok: true,
            data: { kind: 'TRIAL_EXTENSION', days: 14, replay: false }
        } as never);
        render(
            <PromoCodeRedeem
                vertical="venue"
                locale="es"
                offer="TRIAL"
            />
        );
        fireEvent.change(screen.getByLabelText(/código/i), { target: { value: 'TRIAL' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        expect(await screen.findByTestId('promo-redeem-notice')).toHaveTextContent('14 días');
    });

    it('shows the exact provider-minimum rejection copy', async () => {
        vi.mocked(promoCodeApi.redeem).mockResolvedValue({
            ok: false,
            error: { status: 422, message: 'rejected', reason: 'PROMO_BELOW_PROVIDER_MINIMUM' }
        } as never);
        render(
            <PromoCodeRedeem
                vertical="accommodation"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        fireEvent.change(screen.getByLabelText(/código/i), { target: { value: 'LOW' } });
        fireEvent.click(screen.getByRole('button', { name: /canjear/i }));
        await waitFor(() =>
            expect(screen.getByTestId('promo-redeem-error')).toHaveTextContent(
                'este código deja el importe por debajo del mínimo que Mercado Pago permite cobrar'
            )
        );
    });

    it('HOS-2599 labels the code input through the kit Field and keeps its id', () => {
        render(
            <PromoCodeRedeem
                vertical="accommodation"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        const input = screen.getByLabelText(/código/i);
        expect(input.id).toBe('promo-code-accommodation-SUBSCRIPTION');
        expect(input).toHaveAttribute('name', 'code');
        expect(screen.getByRole('button', { name: /canjear/i })).toHaveAttribute('type', 'submit');
    });

    it('HOS-2694 starts closed behind a summary and opens with one click, form still working', () => {
        render(
            <PromoCodeRedeem
                vertical="accommodation"
                locale="es"
                offer="SUBSCRIPTION"
            />
        );
        const root = screen.getByTestId('promo-redeem');
        const details = root.querySelector('details') as HTMLDetailsElement;
        expect(details).not.toBeNull();
        expect(details.open).toBe(false);
        const summary = screen.getByText('¿Tenés un código promocional?');
        expect(summary.closest('summary')).not.toBeNull();
        fireEvent.click(summary);
        expect(details.open).toBe(true);
        expect(details.querySelector('input[name="code"]')).not.toBeNull();
    });
});
