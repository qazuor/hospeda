import es from '@repo/i18n/locales/es/admin-commercial-proposals.json';
import { type CommercialProposalDetail, VerticalEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProposalAnswerPanel } from '@/features/billing-proposals/components/detail/ProposalAnswerPanel';
import { proposalKeys } from '@/features/billing-proposals/hooks';
import { ApiError } from '@/lib/errors';
import { expectDraftIsGuarded } from '../../helpers/expect-draft-is-guarded';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({
    answer: vi.fn(),
    undo: vi.fn(),
    version: vi.fn(),
    navigate: vi.fn()
}));
vi.mock('@tanstack/react-router', async (load) => ({
    ...(await load<object>()),
    useNavigate: () => mocks.navigate,
    Link: ({
        to,
        params,
        children
    }: {
        to: string;
        params: { id: string };
        children: ReactNode;
    }) => <a href={to.replace('$id', params.id)}>{children}</a>
}));
vi.mock('@/features/billing-proposals/hooks', async (load) => ({
    ...(await load<object>()),
    useAnswerProposal: () => ({ mutateAsync: mocks.answer }),
    useUndoProposalAnswer: () => ({ mutateAsync: mocks.undo }),
    useCreateProposalVersion: () => ({ mutateAsync: mocks.version })
}));
const ID = '11111111-1111-4111-8111-111111111111';
const proposal: CommercialProposalDetail = {
    defaultEmail: null,
    id: ID,
    number: 42,
    status: 'ISSUED',
    showsOutcome: null,
    linkedUserId: null,
    outcome: null,
    outcomeVersionNumber: null,
    outcomeNote: null,
    outcomeAt: null,
    outcomeByName: null,
    erasedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    warnings: [],
    versions: [
        {
            id: ID,
            versionNumber: 3,
            status: 'ISSUED',
            locale: 'es',
            recipientName: 'Ana',
            recipientEmail: 'ana@example.test',
            recipientCompany: null,
            content: {
                schemaVersion: 1,
                lines: [
                    {
                        vertical: VerticalEnum.PARTNER,
                        planId: ID,
                        planVersionId: ID,
                        planName: 'Partner',
                        adjusted: false,
                        entitlements: [],
                        limits: [],
                        complements: []
                    }
                ],
                items: []
            },
            amountMinor: 10000,
            currency: 'ARS',
            cycle: 'monthly',
            paymentMethod: 'MANUAL',
            validityDays: 15,
            conditionsText: '',
            validUntil: '2099-12-31',
            issuedAt: new Date(),
            issuedByName: 'Admin',
            createdByName: 'Admin',
            updatedAt: new Date(),
            document: { sha256: 'abc', byteSize: 10 },
            sends: []
        }
    ]
};
const user = userEvent.setup({ delay: null });
const confirm = async () => {
    await act(async () => {
        fireEvent.submit(
            (screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement)
                .form as HTMLFormElement
        );
    });
};
beforeEach(() => {
    vi.clearAllMocks();
    mocks.answer.mockResolvedValue({});
    mocks.undo.mockResolvedValue({});
    mocks.version.mockResolvedValue({ versionNumber: 4 });
});

it('answers the viewed version with a 500 character note and no automatic new version', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    const input = screen.getByLabelText('Nota (opcional)');
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'a'.repeat(500) } });
    await confirm();
    expect(mocks.answer).toHaveBeenCalledWith({
        id: ID,
        body: { outcome: 'ACCEPTED', versionNumber: 3, note: 'a'.repeat(500) }
    });
    expect(mocks.version).not.toHaveBeenCalled();
});
it('rejects an overlong note at the submit boundary', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar rechazada' }));
    fireEvent.change(screen.getByLabelText('Nota (opcional)'), {
        target: { value: 'a'.repeat(501) }
    });
    await confirm();
    expect(mocks.answer).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('500');
});
it('answers version three even when version four arrives while the dialog is open', async () => {
    const view = renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    view.rerender(
        <ProposalAnswerPanel
            proposal={{
                ...proposal,
                versions: proposal.versions.map((version) => ({ ...version, versionNumber: 4 }))
            }}
        />
    );
    await confirm();
    expect(mocks.answer).toHaveBeenCalledWith({
        id: ID,
        body: { outcome: 'ACCEPTED', versionNumber: 3, note: undefined }
    });
});
it('offers renewal and rejection for an expired proposal, never acceptance', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={{ ...proposal, status: 'EXPIRED' }} />);
    expect(screen.queryByRole('button', { name: 'Marcar aceptada' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marcar rechazada' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Renovar' }));
    expect(mocks.version).toHaveBeenCalledWith({ id: ID });
    expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/clientes/propuestas/$id/edit',
        params: { id: ID }
    });
});
it('opens an existing draft instead of offering another version or an answer', () => {
    renderWithProviders(
        <ProposalAnswerPanel
            proposal={{
                ...proposal,
                status: 'DRAFT',
                versions: proposal.versions.map((entry) => ({ ...entry, status: 'DRAFT' }))
            }}
        />
    );
    expect(screen.getByRole('link', { name: 'Editar borrador' })).toHaveAttribute(
        'href',
        `/clientes/propuestas/${ID}/edit`
    );
    expect(screen.queryByRole('button', { name: 'Marcar aceptada' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nueva versión' })).not.toBeInTheDocument();
});

it('creates a new version and opens its builder', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Nueva versión' }));
    expect(mocks.version).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/clientes/propuestas/$id/edit',
        params: { id: ID }
    });
});
it('warns before undoing an expired acceptance and returns focus on cancel', async () => {
    const expired = {
        ...proposal,
        status: 'ACCEPTED' as const,
        outcome: 'ACCEPTED' as const,
        versions: proposal.versions.map((version) => ({ ...version, validUntil: '2020-01-01' }))
    };
    renderWithProviders(<ProposalAnswerPanel proposal={expired} />);
    const opener = screen.getByRole('button', { name: 'Deshacer respuesta' });
    await user.click(opener);
    expect(screen.getByText(/La validez terminó/)).toBeInTheDocument();
    expect(mocks.undo).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(opener).toHaveFocus());
    await user.click(opener);
    await confirm();
    expect(mocks.undo).toHaveBeenCalledWith({ id: ID });
});
it.each([
    'PROPOSAL_NOT_LATEST_VERSION',
    'PROPOSAL_DRAFT_EXISTS',
    'PROPOSAL_OUTCOME_ALREADY_SET',
    'PROPOSAL_ALREADY_CONVERTED'
])('refreshes the detail after %s and announces the refusal', async (reason) => {
    mocks.answer.mockRejectedValue(
        new ApiError('conflict', { status: 409, body: { error: { reason } } })
    );
    const { queryClient } = renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    await confirm();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: proposalKeys.detail({ id: ID }) });
    expect(screen.getByRole('alert')).not.toHaveTextContent(reason);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
});
it('uses the same Spanish term for the note label and its length error', () => {
    expect(es.answer.note).toContain('Nota');
    expect(es.answer.noteLimit).toContain('nota');
});
it('offers renewal when the server reports expiration', async () => {
    mocks.answer.mockRejectedValue(
        new ApiError('expired', { status: 409, body: { error: { reason: 'PROPOSAL_EXPIRED' } } })
    );
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    await confirm();
    expect(screen.getByRole('button', { name: 'Renovar' })).toBeEnabled();
});
it.each([404, 409])('hides stale personal data after a gone action (%s)', async (status) => {
    const onGone = vi.fn();
    mocks.version.mockRejectedValue(
        new ApiError('gone', { status, body: { error: { reason: 'PROPOSAL_ERASED' } } })
    );
    const { queryClient } = renderWithProviders(
        <ProposalAnswerPanel
            proposal={proposal}
            onGone={onGone}
        />
    );
    const reset = vi.spyOn(queryClient, 'resetQueries');
    await user.click(screen.getByRole('button', { name: 'Nueva versión' }));
    await waitFor(() => expect(onGone).toHaveBeenCalled());
    expect(reset).toHaveBeenCalledWith({ queryKey: proposalKeys.detail({ id: ID }) });
    expect(reset).toHaveBeenCalledWith({ queryKey: proposalKeys.lists() });
    await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Nueva versión' })).not.toBeInTheDocument()
    );
});

it('asks before discarding a typed note and returns focus to the opener', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    const opener = screen.getByRole('button', { name: 'Marcar aceptada' });
    await user.click(opener);
    await user.type(screen.getByLabelText('Nota (opcional)'), 'Draft note');
    await expectDraftIsGuarded({
        user,
        field: () => screen.getByLabelText('Nota (opcional)'),
        value: 'Draft note',
        cancelName: 'Cancelar'
    });
    await waitFor(() => expect(opener).toHaveFocus());
    expect(mocks.answer).not.toHaveBeenCalled();
});
it('closes without asking when the note is empty again', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    await user.type(screen.getByLabelText('Nota (opcional)'), 'x');
    await user.clear(screen.getByLabelText('Nota (opcional)'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});
it('closes without asking after a successful answer with a note', async () => {
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    await user.type(screen.getByLabelText('Nota (opcional)'), 'Agreed');
    await confirm();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('cannot be closed, nor asks, while the answer is in flight', async () => {
    let resolve!: (value: unknown) => void;
    mocks.answer.mockImplementation(
        () =>
            new Promise((done) => {
                resolve = done;
            })
    );
    renderWithProviders(<ProposalAnswerPanel proposal={proposal} />);
    await user.click(screen.getByRole('button', { name: 'Marcar aceptada' }));
    await user.type(screen.getByLabelText('Nota (opcional)'), 'Agreed');
    await confirm();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await act(async () => resolve({}));
});
