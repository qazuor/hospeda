import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProposalVersionHistory } from '@/features/billing-proposals/components/detail/ProposalVersionHistory';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal, sendVersion } from './send-fixtures';

vi.unmock('@/hooks/use-translations');

it.each([
    ['delivered', 'Entregado'],
    ['opened', 'Abierto'],
    ['bounced', 'Rebotó'],
    ['skipped', 'No enviado: dirección no permitida en este entorno']
] as const)('shows the %s webhook/send status in version history', (status, label) => {
    renderWithProviders(
        <ProposalVersionHistory
            id={sendProposal.id}
            number={42}
            isErased={false}
            versions={[
                {
                    ...sendVersion,
                    sends: [
                        {
                            id: sendVersion.id,
                            to: 'ana@example.test',
                            subject: 'Proposal',
                            status,
                            error: null,
                            createdAt: new Date('2026-12-01')
                        }
                    ]
                }
            ]}
        />
    );
    expect(screen.getByRole('list')).toHaveTextContent(label);
});
