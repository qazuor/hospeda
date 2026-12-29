import { type CommercialProposalSendResult, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useImperativeHandle, useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RichTextEditorProps } from '@/components/newsletter/RichTextEditor';
import { ProposalActionBar } from '@/features/billing-proposals/components/builder/ProposalActionBar';
import { ProposalSendControl } from '@/features/billing-proposals/components/send/ProposalSendControl';
import { SendProposalDialog } from '@/features/billing-proposals/components/send/SendProposalDialog';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal, sendVersion } from './send-fixtures';

vi.unmock('@/hooks/use-translations');
vi.mock('@/features/billing-proposals/hooks/use-proposal-send-history', () => ({
    useProposalSendHistory: () => ({
        status: 'ready',
        refresh: mocks.refresh
    })
}));
const mocks = vi.hoisted(() => ({
    request: vi.fn(),
    pdf: vi.fn(),
    issue: vi.fn(),
    renew: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    allowed: true
}));
vi.mock('@/lib/api/client', async (load) => ({
    ...(await load<object>()),
    fetchApi: (input: unknown) => mocks.request(input)
}));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: {
            email: 'staff@example.test',
            permissions: mocks.allowed ? [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE] : []
        }
    }),
    useHasPermission: () => mocks.allowed
}));
vi.mock('@tanstack/react-router', async (load) => ({
    ...(await load<object>()),
    useNavigate: () => mocks.navigate
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-pdf', () => ({
    useProposalPdf: () => ({ mutateAsync: mocks.pdf })
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-mutations', () => ({
    useIssueProposal: () => ({ mutateAsync: mocks.issue }),
    useCreateProposalVersion: () => ({ mutateAsync: mocks.renew })
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({
    RichTextEditor: (props: RichTextEditorProps) => {
        const pending = useRef<string | null>(null);
        const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
        const [text, setText] = useState('Hello');
        const flush = () => {
            clearTimeout(timer.current);
            if (pending.current !== null)
                props.onChange({
                    type: 'doc',
                    content: [
                        { type: 'paragraph', content: [{ type: 'text', text: pending.current }] }
                    ]
                });
            pending.current = null;
        };
        useImperativeHandle(props.ref, () => ({
            flush,
            hasPendingChanges: () => pending.current !== null
        }));
        return (
            <textarea
                aria-label={props.ariaLabel}
                disabled={props.disabled}
                data-dynamic={String(props.enableDynamicBlocks)}
                value={text}
                onChange={(event) => {
                    setText(event.target.value);
                    pending.current = event.target.value;
                    clearTimeout(timer.current);
                    timer.current = setTimeout(flush, 200);
                }}
            />
        );
    }
}));
const refusal = (reason: string) =>
    new ApiError('refused', {
        status: 409,
        body: { error: { code: 'CONFLICT', reason } }
    });
beforeEach(() => {
    vi.clearAllMocks();
    mocks.allowed = true;
    mocks.refresh.mockResolvedValue({ status: 'ready', detail: sendProposal });
    mocks.request.mockResolvedValue({ data: { status: 'sent', error: null } });
    mocks.pdf.mockResolvedValue({ blob: new Blob(['pdf']), fileName: 'proposal.pdf' });
    mocks.issue.mockResolvedValue({ id: sendProposal.id, number: 42, versionNumber: 1 });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
function setup() {
    const gone = vi.fn();
    const renew = vi.fn();
    const close = vi.fn();
    renderWithProviders(
        <SendProposalDialog
            proposal={sendProposal}
            version={sendVersion}
            open
            onGone={gone}
            onRenew={renew}
            onOpenChange={close}
        />
    );
    return { gone, renew, close };
}

it('prefills editable recipient and defaults, attachment and reply-to', () => {
    setup();
    expect(screen.getByLabelText('Para')).toHaveValue('ana@example.test');
    expect(screen.getByLabelText('Asunto')).toHaveValue('Proposal');
    expect(screen.getByText(/512 bytes/)).toHaveTextContent('hospeda-0042-v1.pdf');
    expect(screen.getByText(/Las respuestas/)).toHaveTextContent('staff@example.test');
    expect(screen.getByLabelText('Mensaje')).toHaveAttribute('data-dynamic', 'false');
});

it('flushes pending 200 ms edits before send, with the edited recipient and subject', async () => {
    setup();
    fireEvent.change(screen.getByLabelText('Para'), { target: { value: 'other@example.test' } });
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Edited subject' } });
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: 'Latest keystroke' } });
    submit();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
    expect(mocks.request.mock.calls[0]?.[0].body).toMatchObject({
        to: 'other@example.test',
        subject: 'Edited subject',
        bodyJson: { content: [{ content: [{ text: 'Latest keystroke' }] }] }
    });
});

it('flushes pending edits before preview and isolates HTML without scripts or same-origin', async () => {
    mocks.request.mockResolvedValue({ data: { html: '<p>Preview</p>', subject: 'Proposal' } });
    setup();
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: 'Preview keystroke' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vista previa del email' }));
    const frame = await screen.findByTitle('Vista previa del email');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame).toHaveAttribute('srcdoc', '<p>Preview</p>');
    expect(mocks.request.mock.calls[0]?.[0].body).toMatchObject({
        bodyJson: { content: [{ content: [{ text: 'Preview keystroke' }] }] }
    });
    expect(mocks.request.mock.calls[0]?.[0].body).not.toHaveProperty('to');
});

it.each([
    ['sent', 'Propuesta enviada.'],
    ['failed', 'No se pudo enviar.'],
    ['suppressed', 'No se envió porque'],
    ['skipped', 'No se envió: dirección no permitida'],
    ['unknown', 'Puede haber salido.']
] as const)('renders the %s result honestly', async (status, text) => {
    mocks.request.mockResolvedValue({
        data: {
            status,
            error: status === 'failed' ? 'Provider rejected' : null
        } satisfies CommercialProposalSendResult
    });
    setup();
    submit();
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
    if (status === 'failed') expect(screen.getByText('Provider rejected')).toBeInTheDocument();
    if (status === 'suppressed') {
        fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }));
        await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
    }
});

it.each([
    'failed',
    'suppressed',
    'skipped'
] as const)('retries %s with an editable recipient and a new key without duplicate confirmation', async (status) => {
    mocks.request
        .mockResolvedValueOnce({ data: { status, error: 'Rejected' } })
        .mockResolvedValue({ data: { status: 'sent', error: null } });
    setup();
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    fireEvent.change(screen.getByLabelText('Para'), {
        target: { value: 'corrected@example.test' }
    });
    submit();
    await screen.findByText('Propuesta enviada.');
    expect(mocks.request.mock.calls[1]?.[0].body.idempotencyKey).not.toBe(
        mocks.request.mock.calls[0]?.[0].body.idempotencyKey
    );
    expect(mocks.request.mock.calls[1]?.[0].body.to).toBe('corrected@example.test');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('keeps the uncertain request after closing and reopening, and requires explicit resend confirmation', async () => {
    mocks.request
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValue({ data: { status: 'unknown', error: null } });
    renderWithProviders(
        <ProposalSendControl
            proposal={sendProposal}
            onGone={vi.fn()}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    submit();
    await screen.findByText(/Puede haber salido/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    expect(mocks.request).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a consultar' }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(mocks.request.mock.calls[1]?.[0].body).toEqual(mocks.request.mock.calls[0]?.[0].body);
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar de nuevo de todos modos' }));
    expect(screen.getByRole('button', { name: 'Enviar', hidden: true })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled();
    expect(screen.queryByText(/No pudimos completar/)).not.toBeInTheDocument();
});

it('warns before closing an in-flight send', async () => {
    let resolve!: (value: unknown) => void;
    mocks.request.mockImplementation(
        () =>
            new Promise((done) => {
                resolve = done;
            })
    );
    const { close } = setup();
    submit();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await act(async () => resolve({ data: { status: 'sent', error: null } }));
});

it('offers renewal when the proposal expires while open', async () => {
    mocks.request.mockRejectedValue(refusal('PROPOSAL_EXPIRED'));
    const { renew } = setup();
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Renovar' }));
    expect(renew).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
});

it('removes all personal fields immediately after PROPOSAL_ERASED', async () => {
    mocks.request.mockRejectedValue(refusal('PROPOSAL_ERASED'));
    const { gone } = setup();
    submit();
    await waitFor(() => expect(gone).toHaveBeenCalled());
    expect(screen.queryByDisplayValue('ana@example.test')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('does not offer sending expired, erased or unauthorized proposals', () => {
    const { rerender } = renderWithProviders(
        <ProposalSendControl
            proposal={{ ...sendProposal, versions: [{ ...sendVersion, validUntil: '2000-01-01' }] }}
            onGone={vi.fn()}
        />
    );
    expect(screen.queryByRole('button', { name: 'Enviar propuesta' })).not.toBeInTheDocument();
    rerender(
        <ProposalSendControl
            proposal={{ ...sendProposal, erasedAt: new Date() }}
            onGone={vi.fn()}
        />
    );
    expect(screen.queryByRole('button', { name: 'Enviar propuesta' })).not.toBeInTheDocument();
    mocks.allowed = false;
    rerender(
        <ProposalSendControl
            proposal={sendProposal}
            onGone={vi.fn()}
        />
    );
    expect(screen.queryByRole('button', { name: 'Enviar propuesta' })).not.toBeInTheDocument();
});

it('keeps the issued version and the send dialog open after issue-and-send fails', async () => {
    mocks.request.mockImplementation((input: { path: string }) =>
        Promise.resolve({
            data: input.path.endsWith('/send')
                ? { status: 'failed', error: 'Provider rejected' }
                : sendProposal
        })
    );
    const issued = vi.fn();
    renderWithProviders(
        <ProposalActionBar
            busy={false}
            blocked={null}
            onDiscard={vi.fn()}
            onRetryOptions={vi.fn()}
            onIssued={issued}
            onPrepare={async () => ({
                id: sendProposal.id,
                number: 42,
                versionNumber: 1,
                updatedAt: new Date()
            })}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Emitir y enviar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await screen.findByRole('dialog');
    submit();
    await screen.findByText('Provider rejected');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.issue).toHaveBeenCalledOnce();
    expect(issued).toHaveBeenCalledWith(sendProposal.id, true);
    expect(screen.queryByRole('button', { name: 'Guardar borrador' })).not.toBeInTheDocument();
});

it('asks before discarding an edited email, and discarding restores the defaults', async () => {
    const { close } = setup();
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Draft subject' } });
    const user = userEvent.setup({ delay: null });
    const closeButton = () => screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement;
    for (const dismiss of [() => user.click(closeButton()), () => user.keyboard('{Escape}')]) {
        await dismiss();
        await user.click(await screen.findByRole('button', { name: 'Seguir editando' }));
        expect(screen.getByLabelText('Asunto')).toHaveValue('Draft subject');
    }
    expect(close).not.toHaveBeenCalled();
    await user.click(closeButton());
    await user.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
    expect(close).toHaveBeenCalledWith(false);
    expect(screen.getByLabelText('Asunto')).toHaveValue('Proposal');
});

it('asks for a message edit still inside the editor debounce', () => {
    const { close } = setup();
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: 'Pending words' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
});

it('closes untouched prefilled values without asking', () => {
    const { close } = setup();
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement);
    expect(close).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('closes without asking after a successful send of edited values, also on reopening', async () => {
    renderWithProviders(
        <ProposalSendControl
            proposal={sendProposal}
            onGone={vi.fn()}
        />
    );
    const reopen = () => fireEvent.click(screen.getByRole('button', { name: 'Enviar propuesta' }));
    const closeDialog = () =>
        fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement);
    reopen();
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Sent subject' } });
    submit();
    await screen.findByText('Propuesta enviada.');
    for (let pass = 0; pass < 2; pass++) {
        closeDialog();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        if (pass === 0) reopen();
    }
    // Discarding a later edit goes back to the defaults, which are no draft either.
    reopen();
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Second subject' } });
    closeDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Descartar y salir' }));
    reopen();
    expect(screen.getByLabelText('Asunto')).toHaveValue('Proposal');
    closeDialog();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('does not send behind the question when closing is asked while preparing', async () => {
    let resolve!: (value: unknown) => void;
    mocks.refresh.mockImplementation(
        () =>
            new Promise((done) => {
                resolve = done;
            })
    );
    setup();
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Draft subject' } });
    submit();
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar' })[0] as HTMLElement);
    await act(async () => resolve({ status: 'ready', detail: sendProposal }));
    expect(mocks.request).not.toHaveBeenCalled();
});
