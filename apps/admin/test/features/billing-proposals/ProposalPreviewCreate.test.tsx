import { VerticalEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ProposalBuilderEditor } from '@/features/billing-proposals/components/builder/ProposalBuilderEditor';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal } from './send-fixtures';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({ create: vi.fn(), discard: vi.fn(), navigate: vi.fn() }));
const options = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: sendProposal.id,
                    planVersionId: sendProposal.id,
                    name: 'Partner',
                    inheritsTouristVip: false,
                    entitlements: [],
                    limits: []
                }
            ],
            entitlements: [],
            limits: [],
            complements: []
        }
    ],
    cardAmountBounds: { floorMinor: 1, ceilingMinor: 100000 }
};
vi.mock('@/features/billing-proposals/hooks', () => ({
    useCreateProposal: () => ({ mutateAsync: mocks.create }),
    useDiscardProposalDraft: () => ({ mutateAsync: mocks.discard }),
    useSaveProposalDraft: () => ({ mutateAsync: vi.fn() }),
    useLinkProposalAccount: () => ({ mutateAsync: vi.fn() }),
    useProposalOptions: () => ({ data: options })
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-pdf', () => ({
    useProposalPdf: () => ({
        mutateAsync: async () => {
            throw new Error('PDF unavailable');
        }
    })
}));
vi.mock('@tanstack/react-router', async (load) => ({
    ...(await load<object>()),
    useNavigate: () => mocks.navigate
}));
vi.mock('@/features/billing-proposals/components/builder/ProposalDirtyGuard', () => ({
    ProposalDirtyGuard: () => null
}));
vi.mock('@/components/entity-form/fields/entity-selects/UserSelectField', () => ({
    UserSelectField: () => null
}));

it('discards the persisted draft created by preview even when the PDF subsequently fails', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mocks.create.mockResolvedValue({
        id: sendProposal.id,
        number: 42,
        versionNumber: 1,
        updatedAt: new Date()
    });
    mocks.discard.mockResolvedValue({ proposalDeleted: true });
    renderWithProviders(
        <ProposalBuilderEditor
            options={options}
            defaults={{ validityDays: 15, conditions: { es: 'Terms', en: 'Terms', pt: 'Terms' } }}
        />
    );
    const user = userEvent.setup({ delay: null });
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '100' } });
    await user.click(screen.getByRole('combobox', { name: 'Plan base' }));
    await user.click(screen.getByRole('option', { name: 'Partner' }));
    await user.click(screen.getByRole('button', { name: 'Vista previa del PDF' }));
    await screen.findByRole('alert');
    expect(mocks.create).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Descartar borrador' }));
    await user.click(screen.getByRole('button', { name: 'Borrar propuesta' }));
    await waitFor(() => expect(mocks.discard).toHaveBeenCalledWith({ id: sendProposal.id }));
    open.mockRestore();
}, 20_000);
