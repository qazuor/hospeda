import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgreementTermsSummary } from '@/features/billing-agreements/components/AgreementTermsSummary';
import { AgreementVersionsTable } from '@/features/billing-agreements/components/AgreementVersionsTable';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');

/** Recovered from 25f9cd06c7, restricted to the two components used by these leaves. */
describe('AgreementTermsSummary', () => {
    it('uses complement names and quantities and keeps free items in order', () => {
        const version = agreementDetail().versions[0]!;
        render(
            <AgreementTermsSummary version={{ ...version, items: ['First item', 'Second item'] }} />
        );
        expect(screen.getByText('Extra photos × 2')).toBeInTheDocument();
        expect(
            within(screen.getByText('First item').closest('ol') as HTMLElement)
                .getAllByRole('listitem')
                .map((item) => item.textContent)
        ).toEqual(['First item', 'Second item']);
        expect(screen.getByText('3 días')).toBeInTheDocument();
        expect(screen.queryByText('extra')).not.toBeInTheDocument();
    });
    it('uses the MANUAL calendar instead of grace days', () => {
        render(
            <AgreementTermsSummary
                version={{
                    ...agreementDetail().versions[0]!,
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    items: []
                }}
            />
        );
        expect(
            screen.getByText('Se paga del 1 al 10. Sin pago registrado, se suspende el 11.')
        ).toBeInTheDocument();
        expect(screen.queryByText('Gracia')).not.toBeInTheDocument();
        expect(screen.queryByText('Ítems incluidos')).not.toBeInTheDocument();
    });
    it('orders versions newest first and formats dates in Argentina', () => {
        const version = agreementDetail().versions[0]!;
        render(
            <AgreementVersionsTable
                versions={[
                    version,
                    {
                        ...version,
                        versionId: 'new',
                        versionNumber: 2,
                        status: 'ACTIVE',
                        activatedAt: '2027-01-02T02:00:00.000Z'
                    }
                ]}
            />
        );
        const rows = screen.getAllByRole('row').slice(1);
        expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
            '2',
            '1'
        ]);
        expect(rows[0]).toHaveTextContent('Vigente');
        expect(rows[0]).not.toHaveTextContent('02/01/2027');
    });
});
