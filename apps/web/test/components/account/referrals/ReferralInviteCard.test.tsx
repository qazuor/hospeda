/**
 * @file ReferralInviteCard.test.tsx
 * @description The referral program's invitation island (HOS-3101): it shows
 * only for an eligible user of an enabled program, and renders NOTHING while
 * loading, on a failed read, for an ineligible user and for a disabled
 * program. Runs against the real es/en/pt copy.
 */

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockGetMine = vi.fn();

vi.mock('@/lib/api/endpoints-protected-referrals', () => ({
    referralsApi: { getMine: (...args: unknown[]) => mockGetMine(...args) }
}));

import { ReferralInviteCard } from '../../../../src/components/account/referrals/ReferralInviteCard.client';

const eligible = (rewardMonths = 1) => ({
    ok: true,
    data: {
        eligible: true,
        enabled: true,
        code: 'AB3K9X2Q',
        link: 'https://hospeda.com.ar/r/AB3K9X2Q/',
        program: { rewardMonths, annualCapMonths: 6 },
        referrals: [],
        summary: { monthsApplied: 0, monthsBanked: 0, capRemainingMonths: 6 }
    }
});

afterEach(() => {
    vi.clearAllMocks();
});

describe('ReferralInviteCard (HOS-3101)', () => {
    it('shows the headline and a link to the referrals page when the user is eligible', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(eligible());

        // Act
        render(
            <ReferralInviteCard
                locale="es"
                variant="home"
            />
        );

        // Assert
        expect(
            await screen.findByText('Invitá a un colega y ganá un mes gratis')
        ).toBeInTheDocument();
        expect(screen.getByTestId('referral-invite-cta')).toHaveAttribute(
            'href',
            '/es/mi-cuenta/referidos/'
        );
    });

    it('renders a decorative icon next to the headline', async () => {
        mockGetMine.mockResolvedValue(eligible());
        const { container } = render(<ReferralInviteCard locale="es" />);
        await screen.findByText('Invitá a un colega y ganá un mes gratis');
        expect(container.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    });

    it('takes the month count from the API, never from code', async () => {
        mockGetMine.mockResolvedValue(eligible(3));

        render(<ReferralInviteCard locale="es" />);

        expect(
            await screen.findByText('Invitá a un colega y ganá 3 meses gratis')
        ).toBeInTheDocument();
    });

    it('says something different after a payment, and links in the active locale', async () => {
        mockGetMine.mockResolvedValue(eligible());

        render(
            <ReferralInviteCard
                locale="en"
                variant="afterPayment"
            />
        );

        expect(await screen.findByText(/^If Hospeda works for you/)).toBeInTheDocument();
        expect(screen.getByText('Invite a colleague and earn a free month')).toBeInTheDocument();
        expect(screen.getByTestId('referral-invite-cta')).toHaveAttribute(
            'href',
            '/en/mi-cuenta/referidos/'
        );
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('never claims the payment was credited (%s): a plan change can be charged later', async (locale) => {
        mockGetMine.mockResolvedValue(eligible());

        render(
            <ReferralInviteCard
                locale={locale}
                variant="afterPayment"
            />
        );

        await screen.findByTestId('referral-invite-cta');
        expect(document.body.textContent).not.toMatch(/acreditad|credited|creditado/i);
    });

    it('renders nothing while the read is in flight', () => {
        mockGetMine.mockReturnValue(new Promise(() => {}));

        const { container } = render(<ReferralInviteCard locale="es" />);

        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing for a user who may not refer', async () => {
        mockGetMine.mockResolvedValue({ ok: true, data: { eligible: false, enabled: true } });

        const { container } = render(<ReferralInviteCard locale="es" />);

        await waitFor(() => expect(mockGetMine).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing for a customer whose only title is an agreement (HOS-3437)', async () => {
        const { code: _code, link: _link, ...history } = eligible().data;
        mockGetMine.mockResolvedValue({
            ok: true,
            data: { ...history, eligible: false, reason: 'AGREEMENT_ONLY' }
        });

        const { container } = render(<ReferralInviteCard locale="es" />);

        await waitFor(() => expect(mockGetMine).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when the program is disabled', async () => {
        mockGetMine.mockResolvedValue({ ok: true, data: { eligible: false, enabled: false } });

        const { container } = render(<ReferralInviteCard locale="es" />);

        await waitFor(() => expect(mockGetMine).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when an eligible answer says the program is off (defence in depth)', async () => {
        // The schema forbids this pair; the island must not rely on that.
        const answer = eligible();
        mockGetMine.mockResolvedValue({ ...answer, data: { ...answer.data, enabled: false } });

        const { container } = render(<ReferralInviteCard locale="es" />);

        await waitFor(() => expect(mockGetMine).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing, and no error, when the read fails', async () => {
        mockGetMine.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        const { container } = render(<ReferralInviteCard locale="es" />);

        await waitFor(() => expect(mockGetMine).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing when the read throws', async () => {
        mockGetMine.mockRejectedValue(new Error('network'));

        const { container } = render(<ReferralInviteCard locale="es" />);

        await waitFor(() => expect(mockGetMine).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(container).toBeEmptyDOMElement();
    });
});
