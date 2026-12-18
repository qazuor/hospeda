import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getRefereeDiscount = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: { getRefereeDiscount }
}));

import { RefereeDiscountNotice } from '@/components/billing/RefereeDiscountNotice.client';

const percentOffer = {
    discountKind: 'PERCENTAGE' as const,
    value: 20,
    durationKind: 'FIRST_CHARGE' as const,
    durationCharges: null
};
const eligible = (offer: unknown = percentOffer) => ({
    ok: true,
    data: { eligible: true, offer }
});

beforeEach(() => {
    getRefereeDiscount.mockReset();
    document.documentElement.removeAttribute('data-pricing-billing');
});
afterEach(() => document.documentElement.removeAttribute('data-pricing-billing'));

describe('HOS-3104 referee discount notice', () => {
    it('shows the discount line for an eligible user with an offer', async () => {
        getRefereeDiscount.mockResolvedValue(eligible());
        render(
            <RefereeDiscountNotice
                locale="es"
                cycle="monthly"
            />
        );
        expect(await screen.findByTestId('referee-discount-line')).toHaveTextContent(
            '20% de descuento en tu primer pago mensual, gracias a tu referido.'
        );
        expect(screen.queryByTestId('referee-discount-monthly-only')).not.toBeInTheDocument();
    });

    it('shows the referral title and a decorative icon above the discount line', async () => {
        getRefereeDiscount.mockResolvedValue(eligible());
        render(
            <RefereeDiscountNotice
                locale="es"
                cycle="monthly"
            />
        );
        const notice = await screen.findByTestId('referee-discount-notice');
        expect(notice).toHaveTextContent('Descuento por referido');
        expect(notice.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    });

    it('shows a fixed discount as a formatted amount', async () => {
        getRefereeDiscount.mockResolvedValue(
            eligible({ ...percentOffer, discountKind: 'FIXED', value: 500000 })
        );
        render(
            <RefereeDiscountNotice
                locale="en"
                cycle="monthly"
            />
        );
        const line = await screen.findByTestId('referee-discount-line');
        expect(line).toHaveTextContent('off your first monthly payment');
        expect(line.textContent).toMatch(/5,000/);
    });

    it('pluralises a limited run of charges', async () => {
        getRefereeDiscount.mockResolvedValue(
            eligible({ ...percentOffer, durationKind: 'N_CHARGES', durationCharges: 3 })
        );
        render(
            <RefereeDiscountNotice
                locale="es"
                cycle="monthly"
            />
        );
        expect(await screen.findByTestId('referee-discount-line')).toHaveTextContent(
            '20% de descuento en tus primeros 3 pagos mensuales'
        );
    });

    it.each([
        ['not eligible', { ok: true, data: { eligible: false, offer: percentOffer } }],
        ['eligible without offer', { ok: true, data: { eligible: true, offer: null } }],
        ['a guest (401)', { ok: false, error: { status: 401, message: 'no' } }],
        ['a failed read', { ok: false, error: { status: 502, message: 'bad' } }]
    ])('shows nothing for %s', async (_name, result) => {
        getRefereeDiscount.mockResolvedValue(result);
        const { container } = render(
            <RefereeDiscountNotice
                locale="es"
                cycle="monthly"
            />
        );
        await waitFor(() => expect(getRefereeDiscount).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });

    it('shows nothing when the request throws', async () => {
        getRefereeDiscount.mockRejectedValue(new Error('network'));
        const { container } = render(
            <RefereeDiscountNotice
                locale="es"
                cycle="monthly"
            />
        );
        await waitFor(() => expect(getRefereeDiscount).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });

    it.each([
        'annual',
        'quarterly',
        'semiannual'
    ])('shows the monthly-only note and no discount line on a %s option', async (cycle) => {
        getRefereeDiscount.mockResolvedValue(eligible());
        render(
            <RefereeDiscountNotice
                locale="es"
                cycle={cycle}
            />
        );
        expect(await screen.findByTestId('referee-discount-monthly-only')).toHaveTextContent(
            'El descuento por referido aplica solo a planes mensuales.'
        );
        expect(screen.queryByTestId('referee-discount-line')).not.toBeInTheDocument();
    });

    it('shows no monthly-only note to a user who gets no discount', async () => {
        getRefereeDiscount.mockResolvedValue({
            ok: true,
            data: { eligible: false, offer: null }
        });
        const { container } = render(
            <RefereeDiscountNotice
                locale="es"
                cycle="annual"
            />
        );
        await waitFor(() => expect(getRefereeDiscount).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });

    it('claims nothing when the cycle is unknown', async () => {
        getRefereeDiscount.mockResolvedValue(eligible());
        const { container } = render(
            <RefereeDiscountNotice
                locale="es"
                cycle={null}
            />
        );
        await waitFor(() => expect(getRefereeDiscount).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });

    it('follows the plans page toggle when no cycle is given', async () => {
        getRefereeDiscount.mockResolvedValue(eligible());
        render(<RefereeDiscountNotice locale="es" />);
        expect(await screen.findByTestId('referee-discount-line')).toBeInTheDocument();
        await act(async () => {
            document.documentElement.setAttribute('data-pricing-billing', 'annual');
        });
        expect(await screen.findByTestId('referee-discount-monthly-only')).toBeInTheDocument();
        expect(screen.queryByTestId('referee-discount-line')).not.toBeInTheDocument();
        await act(async () => {
            document.documentElement.setAttribute('data-pricing-billing', 'monthly');
        });
        expect(await screen.findByTestId('referee-discount-line')).toBeInTheDocument();
    });
});
