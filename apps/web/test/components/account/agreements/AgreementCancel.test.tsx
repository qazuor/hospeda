import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementCancel } from '../../../../src/components/account/agreements/AgreementCancel.client';
import { agreementEntry, agreementPayer } from '../../../lib/billing/agreed-plan-fixture';

const mocks = vi.hoisted(() => ({
    cancellationPreview: vi.fn(),
    cancel: vi.fn(),
    refresh: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: mocks }));
vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: mocks.refresh
}));
beforeEach(() => vi.resetAllMocks());
describe('AgreementCancel', () => {
    it.each([
        'ACTIVE',
        'GRACE_PERIOD',
        'SUSPENDED'
    ] as const)('H4 hides cancellation for a read-only %s payer', (status) => {
        render(
            <AgreementCancel
                entry={agreementEntry({ status: 'ACTIVE', payer: agreementPayer(status) })}
                locale="es"
                readOnly
            />
        );
        expect(screen.queryByRole('button')).toBeNull();
        expect(mocks.cancellationPreview).not.toHaveBeenCalled();
        expect(mocks.cancel).not.toHaveBeenCalled();
    });
    it.each([
        'ACTIVE',
        'GRACE_PERIOD',
        'SUSPENDED'
    ] as const)('AC-7.1/7.2 previews and cancels only the %s payer', async (status) => {
        const payer = agreementPayer(status);
        mocks.cancellationPreview.mockResolvedValue({
            ok: true,
            data: {
                subscriptionId: payer.subscriptionId,
                vertical: 'accommodation',
                paymentMethod: 'MANUAL',
                origin: status,
                serviceEndsAt: '2027-01-02T01:00:00Z',
                graceEndsAt: '2027-01-10T03:00:00Z',
                addons: []
            }
        });
        mocks.cancel.mockResolvedValue({
            ok: true,
            data: {
                outcome: status === 'ACTIVE' ? 'SCHEDULED' : 'CANCELLED',
                serviceEndsAt: status === 'ACTIVE' ? '2027-01-02T01:00:00Z' : null
            }
        });
        render(
            <AgreementCancel
                entry={agreementEntry({ status: 'ACTIVE', payer })}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar acuerdo' }));
        const end = await screen.findByTestId('self-cancel-end');
        expect(end.textContent).toContain(
            status === 'ACTIVE' ? '1 de enero de 2027' : 'termina ahora'
        );
        expect(
            screen.getByText('Se cancelan todos los planes incluidos en este acuerdo.')
        ).toBeTruthy();
        expect(mocks.cancellationPreview).toHaveBeenCalledWith({
            subscriptionId: payer.subscriptionId
        });
        expect(mocks.cancel).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('self-cancel-confirm'));
        await waitFor(() =>
            expect(mocks.cancel).toHaveBeenCalledWith({ subscriptionId: payer.subscriptionId })
        );
        expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });
    it('AC-7.1 trusts a newer server preview instead of the card status', async () => {
        const payer = agreementPayer('ACTIVE');
        mocks.cancellationPreview.mockResolvedValue({
            ok: true,
            data: {
                subscriptionId: payer.subscriptionId,
                vertical: 'accommodation',
                paymentMethod: 'CARD',
                origin: 'SUSPENDED',
                addons: []
            }
        });
        render(
            <AgreementCancel
                entry={agreementEntry({ status: 'ACTIVE', payer })}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar acuerdo' }));
        expect((await screen.findByTestId('self-cancel-end')).textContent).toContain(
            'termina ahora'
        );
    });
    it('AC-7.1 renders scheduled end in Argentina without another cancel button', () => {
        render(
            <AgreementCancel
                entry={agreementEntry({
                    status: 'ACTIVE',
                    payer: {
                        ...agreementPayer('CANCEL_SCHEDULED'),
                        serviceEndsAt: '2027-01-02T01:00:00Z'
                    }
                })}
                locale="es"
            />
        );
        expect(screen.getByText(/1 de enero de 2027/)).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });
    it.each([
        null,
        agreementPayer('PENDING_AUTHORIZATION')
    ])('AC-7.2 never offers cancellation for a pending manual offer', (payer) => {
        const entry = agreementEntry({ payer });
        entry.version.paymentMethod = 'MANUAL';
        render(
            <AgreementCancel
                entry={entry}
                locale="es"
            />
        );
        expect(screen.queryByRole('button')).toBeNull();
        expect(mocks.cancellationPreview).not.toHaveBeenCalled();
    });
});
