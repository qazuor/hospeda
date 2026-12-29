import { type CommercialProposalDetail, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProposalSendControl } from '@/features/billing-proposals/components/send/ProposalSendControl';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal, sendVersion } from './send-fixtures';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/api/client', async (load) => ({
    ...(await load<object>()),
    fetchApi: (input: { method?: string }) =>
        input.method === 'POST' ? mocks.send(input) : mocks.read(input)
}));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: {
            email: 'staff@example.test',
            permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
        }
    })
}));
vi.mock('@tanstack/react-router', async (load) => ({
    ...(await load<object>()),
    useNavigate: () => vi.fn()
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({ RichTextEditor: () => null }));
const uncertain: CommercialProposalDetail = {
    ...sendProposal,
    versions: [
        {
            ...sendVersion,
            sends: [
                {
                    id: sendVersion.id,
                    to: 'previous@example.test',
                    subject: 'Previous',
                    status: 'unknown',
                    error: null,
                    createdAt: new Date('2026-12-09T12:00:00Z')
                }
            ]
        }
    ]
};
beforeEach(() => {
    vi.clearAllMocks();
    mocks.read.mockResolvedValue({ data: uncertain });
    mocks.send.mockResolvedValue({ data: { status: 'sent', error: null } });
});
const setup = (initiallyOpen = false) =>
    renderWithProviders(
        <ProposalSendControl
            proposal={sendProposal}
            initiallyOpen={initiallyOpen}
            onGone={vi.fn()}
        />
    );
const submit = async () => {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
};

it.each([
    false,
    true
])('refreshes history and confirms unknown sends, including builder entry (%s)', async (initiallyOpen) => {
    setup(initiallyOpen);
    if (!initiallyOpen) fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    await submit();
    const warning = await screen.findByRole('alertdialog');
    expect(warning).toHaveTextContent('previous@example.test');
    expect(warning).toHaveTextContent('09/12/2026');
    expect(warning).toHaveTextContent('09:00');
    expect(warning).toHaveTextContent('Puede haber salido');
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
});

it('requires confirmation again after leaving and remounting the page', async () => {
    const view = setup(true);
    await submit();
    await screen.findByRole('alertdialog');
    view.unmount();
    setup(true);
    await submit();
    await screen.findByRole('alertdialog');
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.send).not.toHaveBeenCalled();
});

it('reads again on reopening and notices an attempt from another tab', async () => {
    mocks.read.mockResolvedValueOnce({ data: sendProposal });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    await submit();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('previous@example.test');
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(mocks.send).not.toHaveBeenCalled();
});

it('blocks sends while loading and requires confirmation if history cannot be read', async () => {
    let reject!: (error: Error) => void;
    mocks.read.mockReturnValueOnce(
        new Promise((_resolve, fail) => {
            reject = fail;
        })
    );
    mocks.read.mockRejectedValue(new Error('Unavailable'));
    setup(true);
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    await act(async () => reject(new Error('Unavailable')));
    await submit();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
        'No pudimos consultar los envíos anteriores'
    );
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
});

it('does not authorize a reopened dialog with cached history while its second read is pending', async () => {
    let resolve!: (value: { data: CommercialProposalDetail }) => void;
    mocks.read.mockResolvedValueOnce({ data: sendProposal }).mockReturnValueOnce(
        new Promise((done) => {
            resolve = done;
        })
    );
    setup(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(mocks.send).not.toHaveBeenCalled();
    await act(async () => resolve({ data: uncertain }));
    await submit();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('previous@example.test');
    expect(mocks.send).not.toHaveBeenCalled();
});

it('removes personal fields when the fresh detail is erased', async () => {
    mocks.read.mockResolvedValueOnce({ data: { ...sendProposal, erasedAt: new Date() } });
    setup(true);
    await waitFor(() => expect(screen.queryByLabelText('Para')).not.toBeInTheDocument());
    expect(mocks.send).not.toHaveBeenCalled();
});

it('rechecks before a new send and confirms an uncertain attempt created while open', async () => {
    mocks.read.mockResolvedValueOnce({ data: sendProposal });
    setup(true);
    await submit();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('previous@example.test');
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
});

it('requires confirmation if the pre-send read fails', async () => {
    mocks.read
        .mockResolvedValueOnce({ data: sendProposal })
        .mockRejectedValue(new Error('offline'));
    setup(true);
    await submit();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
        'No pudimos consultar los envíos anteriores'
    );
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
});

it('does not reread history for a same-key uncertain retry', async () => {
    mocks.read.mockResolvedValue({ data: sendProposal });
    mocks.send.mockResolvedValue({ data: { status: 'unknown', error: null } });
    setup(true);
    await submit();
    await screen.findByRole('button', { name: 'Volver a consultar' });
    const reads = mocks.read.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Volver a consultar' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
    expect(mocks.read).toHaveBeenCalledTimes(reads);
    expect(mocks.send.mock.calls[1]?.[0].body).toEqual(mocks.send.mock.calls[0]?.[0].body);
});

it('requires another confirmation for a different uncertain attempt arriving during confirmation', async () => {
    setup(true);
    await submit();
    await screen.findByRole('alertdialog');
    mocks.read.mockResolvedValue({
        data: {
            ...uncertain,
            versions: [
                {
                    ...sendVersion,
                    sends: [
                        {
                            ...uncertain.versions[0]!.sends[0]!,
                            id: '123e4567-e89b-42d3-a456-426614174099',
                            to: 'new@example.test'
                        }
                    ]
                }
            ]
        }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() =>
        expect(screen.getByRole('alertdialog')).toHaveTextContent('new@example.test')
    );
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
});

it('does not send if the pre-send read discovers erasure', async () => {
    mocks.read
        .mockResolvedValueOnce({ data: sendProposal })
        .mockResolvedValue({ data: { ...sendProposal, erasedAt: new Date() } });
    setup(true);
    await submit();
    await waitFor(() => expect(screen.queryByLabelText('Para')).not.toBeInTheDocument());
    expect(mocks.send).not.toHaveBeenCalled();
});

it('starts an editable new-key session only after closing a sent result', async () => {
    mocks.read.mockResolvedValue({ data: sendProposal });
    setup(true);
    await submit();
    await screen.findByText('Propuesta enviada.');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    expect(screen.getByLabelText('Para')).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0]!);
    mocks.read.mockResolvedValue({
        data: {
            ...uncertain,
            versions: [
                {
                    ...sendVersion,
                    sends: [
                        {
                            ...uncertain.versions[0]!.sends[0]!,
                            status: 'sent',
                            to: 'ana@example.test'
                        }
                    ]
                }
            ]
        }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    await waitFor(() => expect(screen.getByLabelText('Para')).toBeEnabled());
    expect(screen.getByText(/Ya se envió/)).toHaveTextContent('ana@example.test');
    expect(screen.getByText(/Ya se envió/)).toHaveTextContent('09/12/2026');
    fireEvent.change(screen.getByLabelText('Para'), { target: { value: 'other@example.test' } });
    expect(screen.queryByText(/Ya se envió/)).not.toBeInTheDocument();
    await submit();
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
    expect(mocks.send.mock.calls[1]?.[0].body.to).toBe('other@example.test');
    expect(mocks.send.mock.calls[1]?.[0].body.idempotencyKey).not.toBe(
        mocks.send.mock.calls[0]?.[0].body.idempotencyKey
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});
