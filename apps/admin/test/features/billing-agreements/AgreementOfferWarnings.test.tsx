import { VerticalEnum } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgreementOfferWarnings } from '@/features/billing-agreements/components/AgreementOfferWarnings';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { BASE } from './private-plan-fixture';

vi.unmock('@/hooks/use-translations');
describe('server offer warnings', () => {
    it('shows a permanent grant as a team resolution, never a scheduled date', () => {
        renderWithProviders(
            <AgreementOfferWarnings
                warnings={[
                    {
                        reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                        serviceEndsAt: null,
                        row: {
                            id: BASE,
                            kind: 'PERMANENT_GRANT',
                            vertical: VerticalEnum.PARTNER,
                            status: 'ACTIVE',
                            paymentMethod: null
                        }
                    }
                ]}
            />
        );
        expect(screen.getByText(/no tiene una fecha de finalización programable/)).toBeVisible();
        expect(screen.queryByText(/Fin del servicio:/)).toBeNull();
    });
    it('formats the server-supplied end and never offers a cancellation button', () => {
        renderWithProviders(
            <AgreementOfferWarnings
                warnings={[
                    {
                        reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                        serviceEndsAt: '2027-02-01T03:00:00.000Z',
                        row: {
                            id: BASE,
                            kind: 'SUBSCRIPTION',
                            vertical: VerticalEnum.PARTNER,
                            status: 'CANCEL_SCHEDULED',
                            paymentMethod: 'CARD'
                        }
                    }
                ]}
            />
        );
        expect(screen.getByText('Fin del servicio: 01/02/2027')).toBeVisible();
        expect(screen.getByRole('link')).toBeVisible();
        expect(screen.queryByRole('button')).toBeNull();
    });
});
