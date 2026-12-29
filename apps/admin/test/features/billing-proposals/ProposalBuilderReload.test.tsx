import type { CommercialProposalDetail, CommercialProposalOptions } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProposalBuilderEditor } from '@/features/billing-proposals/components/builder/ProposalBuilderEditor';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal, sendVersion } from './send-fixtures';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({
    save: vi.fn(),
    issue: vi.fn(),
    pdf: vi.fn(),
    discard: vi.fn(),
    navigate: vi.fn()
}));
vi.mock('@tanstack/react-router', async (load) => ({
    ...(await load<object>()),
    useNavigate: () => mocks.navigate
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/components/entity-form/fields/entity-selects/UserSelectField', () => ({
    UserSelectField: () => null
}));
vi.mock('@/features/billing-proposals/hooks', () => ({
    useCreateProposal: () => ({ mutateAsync: mocks.save }),
    useSaveProposalDraft: () => ({ mutateAsync: mocks.save }),
    useDiscardProposalDraft: () => ({ mutateAsync: mocks.discard }),
    useLinkProposalAccount: () => ({ mutateAsync: vi.fn() }),
    useProposalOptions: () => ({ data: options })
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-mutations', () => ({
    useIssueProposal: () => ({ mutateAsync: mocks.issue })
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-pdf', () => ({
    useProposalPdf: () => ({ mutateAsync: mocks.pdf })
}));
vi.mock('@/features/billing-proposals/components/send/IssuedProposalSend', () => ({
    IssuedProposalSend: () => <p>Send opened</p>
}));
const id = sendProposal.id;
const line = sendVersion.content.lines[0]!;
const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: line.vertical,
            plans: [
                {
                    planId: id,
                    planVersionId: id,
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
    cardAmountBounds: { floorMinor: 1, ceilingMinor: 99999999 }
};
const detail: CommercialProposalDetail = {
    ...sendProposal,
    status: 'DRAFT',
    versions: [{ ...sendVersion, status: 'DRAFT' }]
};
const fresh: CommercialProposalDetail = {
    ...detail,
    versions: [{ ...detail.versions[0]!, updatedAt: new Date('2026-12-09') }]
};
const conflict = () =>
    new ApiError('conflict', {
        status: 409,
        body: { error: { reason: 'PROPOSAL_DRAFT_CHANGED' } }
    });
const user = userEvent.setup({ delay: null });
const setup = () =>
    renderWithProviders(
        <ProposalBuilderEditor
            detail={detail}
            options={options}
            defaults={{ validityDays: 30, conditions: { es: 'Terms', en: 'Terms', pt: 'Terms' } }}
            onReload={async () => fresh}
        />
    );
const save = async () => {
    await act(async () => {
        fireEvent.submit(screen.getByRole('button', { name: 'Guardar borrador' }).closest('form')!);
    });
};
beforeEach(() => {
    vi.clearAllMocks();
    mocks.save.mockResolvedValue({
        id,
        number: 42,
        versionNumber: 1,
        updatedAt: '2026-12-02T00:00:00.000Z'
    });
    mocks.issue.mockResolvedValue({ id });
    mocks.pdf.mockRejectedValue(new Error('PDF unavailable'));
});

it.each([
    'save',
    'preview',
    'issue',
    'discard'
] as const)('uses the reloaded target for %s after a previous save', async (action) => {
    setup();
    await save();
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    mocks.save.mockRejectedValueOnce(conflict());
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Local' } });
    await save();
    await user.click(await screen.findByRole('button', { name: 'Recargar borrador' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveValue('Ana'));
    if (action === 'save') {
        await save();
        expect(mocks.save).toHaveBeenLastCalledWith({
            id,
            body: expect.objectContaining({ expectedUpdatedAt: '2026-12-09T00:00:00.000Z' })
        });
    } else if (action === 'preview') {
        await user.click(screen.getByRole('button', { name: 'Descargar PDF' }));
        expect(mocks.pdf).toHaveBeenCalledWith(
            expect.objectContaining({ id, updatedAt: new Date('2026-12-09') })
        );
    } else if (action === 'issue') {
        await user.click(screen.getByRole('button', { name: 'Emitir' }));
        await user.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(mocks.issue).toHaveBeenCalledWith({
            id,
            body: { expectedUpdatedAt: '2026-12-09T00:00:00.000Z' }
        });
    } else {
        await user.click(screen.getByRole('button', { name: 'Descartar borrador' }));
        await user.click(screen.getByRole('button', { name: 'Borrar propuesta' }));
        expect(mocks.discard).toHaveBeenCalledWith({ id });
    }
}, 20_000);

it.each([
    'Emitir',
    'Emitir y enviar'
])('does not issue or open sending when saving fails for %s', async (action) => {
    setup();
    await save();
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    mocks.save.mockRejectedValueOnce(new Error('Save failed'));
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Unsaved' } });
    await user.click(screen.getByRole('button', { name: action }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.issue).not.toHaveBeenCalled();
    expect(screen.queryByText('Send opened')).not.toBeInTheDocument();
});

it('offers explicit draft reload after an issuance conflict', async () => {
    mocks.issue.mockRejectedValueOnce(conflict());
    setup();
    await user.click(screen.getByRole('button', { name: 'Emitir' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByRole('button', { name: 'Recargar borrador' })).toBeVisible();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    // Let the dialog's deferred focus restoration complete before checking ownership.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    await waitFor(() => expect(document.activeElement).toHaveAttribute('role', 'alert'));
    expect(document.activeElement?.parentElement).toContainElement(
        screen.getByRole('button', { name: 'Recargar borrador' })
    );
});
