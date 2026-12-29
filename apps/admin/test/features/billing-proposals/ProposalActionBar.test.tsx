import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProposalActionBar } from '@/features/billing-proposals/components/builder/ProposalActionBar';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({ pdf: vi.fn(), issue: vi.fn() }));
vi.mock('@/features/billing-proposals/hooks/use-proposal-pdf', () => ({
    useProposalPdf: () => ({ mutateAsync: mocks.pdf })
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-mutations', () => ({
    useIssueProposal: () => ({ mutateAsync: mocks.issue })
}));
const saved = {
    id: 'proposal',
    number: 42,
    versionNumber: 1,
    updatedAt: new Date('2026-12-01T12:00:00Z')
};
const tab = { opener: {}, closed: false, close: vi.fn(), location: { href: '' } };
let open: ReturnType<typeof vi.spyOn>;
let download: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    vi.clearAllMocks();
    tab.closed = false;
    tab.location.href = '';
    open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal(
        'URL',
        Object.assign(URL, {
            createObjectURL: vi.fn(() => 'blob:preview'),
            revokeObjectURL: vi.fn()
        })
    );
    mocks.pdf.mockResolvedValue({ blob: new Blob(['pdf']), fileName: 'proposal.pdf' });
    mocks.issue.mockResolvedValue(saved);
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

function setup(prepare = vi.fn().mockResolvedValue(saved)) {
    const issued = vi.fn();
    const reload = vi.fn();
    renderWithProviders(
        <ProposalActionBar
            busy={false}
            blocked={null}
            onDiscard={vi.fn()}
            onRetryOptions={vi.fn()}
            onPrepare={prepare}
            onIssued={issued}
            onConflict={reload}
        />
    );
    return { prepare, issued, reload };
}

it('reserves a tab synchronously, saves before PDF and revokes after consumption time', async () => {
    let resolve!: (value: typeof saved) => void;
    const prepare = vi.fn(
        () =>
            new Promise<typeof saved>((done) => {
                resolve = done;
            })
    );
    setup(prepare);
    fireEvent.click(screen.getByRole('button', { name: 'Vista previa del PDF' }));
    expect(open).toHaveBeenCalledWith('');
    expect(mocks.pdf).not.toHaveBeenCalled();
    await act(async () => resolve(saved));
    expect(mocks.pdf).toHaveBeenCalledWith(saved);
    expect(tab.location.href).toBe('blob:preview');
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});

it.each(['blocked', 'closed'])('downloads when the tab is %s', async (kind) => {
    if (kind === 'blocked') open.mockReturnValue(null);
    else tab.closed = true;
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Vista previa del PDF' }));
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
});

it('closes the blank tab and displays a PDF failure', async () => {
    mocks.pdf.mockRejectedValue(new Error('offline'));
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Vista previa del PDF' }));
    await waitFor(() => expect(tab.close).toHaveBeenCalledOnce());
    expect(screen.getByRole('alert')).toBeInTheDocument();
});

it('does not issue when saving fails', async () => {
    setup(vi.fn().mockResolvedValue(undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Emitir' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await act(async () => {});
    expect(mocks.issue).not.toHaveBeenCalled();
});

it('issues once with the newly saved timestamp and then navigates', async () => {
    let resolve!: (value: typeof saved) => void;
    mocks.issue.mockImplementation(
        () =>
            new Promise((done) => {
                resolve = done;
            })
    );
    const { issued } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Emitir' }));
    const confirm = screen.getByRole('button', { name: 'Confirmar' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.issue).toHaveBeenCalledOnce());
    expect(mocks.issue).toHaveBeenCalledWith({
        id: saved.id,
        body: { expectedUpdatedAt: saved.updatedAt.toISOString() }
    });
    expect(issued).not.toHaveBeenCalled();
    await act(async () => resolve(saved));
    expect(issued).toHaveBeenCalledWith(saved.id);
});

it.each([
    'PROPOSAL_DRAFT_CHANGED',
    'PROPOSAL_NO_DRAFT'
])('reloads detail after %s', async (reason) => {
    mocks.issue.mockRejectedValue(
        new ApiError('conflict', {
            status: 409,
            body: { error: { code: 'CONFLICT', details: { reason } } }
        })
    );
    const { reload } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Emitir' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
});
