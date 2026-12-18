import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getRefereeOffer = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/endpoints-public-referral', () => ({
    publicReferralApi: { getRefereeOffer }
}));

import { RefereeInvitedBanner } from '@/components/billing/RefereeInvitedBanner.client';

const offer = {
    discountKind: 'PERCENTAGE' as const,
    value: 15,
    durationKind: 'FIRST_CHARGE' as const,
    durationCharges: null
};

const visit = (search: string) => window.history.replaceState({}, '', `/es/auth/signup/${search}`);

beforeEach(() => getRefereeOffer.mockReset());
afterEach(() => visit(''));

describe('HOS-3104 signup invited banner', () => {
    it('shows the offer and the monthly-only note with ?referral=1 and an offer', async () => {
        visit('?referral=1');
        getRefereeOffer.mockResolvedValue({ ok: true, data: { offer } });
        render(<RefereeInvitedBanner locale="es" />);
        const banner = await screen.findByTestId('referee-invited-banner');
        expect(banner).toHaveTextContent(
            'Te invitaron: 15% de descuento en tu primer pago mensual.'
        );
        expect(banner).toHaveTextContent(
            'El descuento por referido aplica solo a planes mensuales.'
        );
    });

    it('renders a visual headline, the discount line and a decorative icon', async () => {
        visit('?referral=1');
        getRefereeOffer.mockResolvedValue({ ok: true, data: { offer } });
        render(<RefereeInvitedBanner locale="es" />);
        const banner = await screen.findByTestId('referee-invited-banner');
        expect(screen.getByTestId('referee-invited-title')).toHaveTextContent(
            '¡Te invitaron a Hospeda!'
        );
        expect(screen.getByTestId('referee-invited-line')).toHaveTextContent(
            'Te invitaron: 15% de descuento en tu primer pago mensual.'
        );
        expect(banner.querySelector('svg')).not.toBeNull();
        expect(banner.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    });

    it.each([
        ['no query', ''],
        ['another value', '?referral=0'],
        ['an unrelated query', '?returnUrl=%2Fmi-cuenta%2F']
    ])('shows nothing and reads nothing with %s', async (_name, search) => {
        visit(search);
        getRefereeOffer.mockResolvedValue({ ok: true, data: { offer } });
        const { container } = render(<RefereeInvitedBanner locale="es" />);
        await act(async () => {});
        expect(getRefereeOffer).not.toHaveBeenCalled();
        expect(container).toBeEmptyDOMElement();
    });

    it.each([
        ['a null offer', { ok: true, data: { offer: null } }],
        ['a failed read', { ok: false, error: { status: 500, message: 'x' } }]
    ])('shows nothing with ?referral=1 and %s', async (_name, result) => {
        visit('?referral=1');
        getRefereeOffer.mockResolvedValue(result);
        const { container } = render(<RefereeInvitedBanner locale="es" />);
        await waitFor(() => expect(getRefereeOffer).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(container).toBeEmptyDOMElement();
    });
});
