import { act, fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProposalActionBar } from '@/features/billing-proposals/components/builder/ProposalActionBar';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({ issue: vi.fn(), confirm: () => {} }));
vi.mock('@/features/billing-proposals/hooks/use-proposal-mutations', () => ({
    useIssueProposal: () => ({ mutateAsync: mocks.issue })
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-pdf', () => ({
    useProposalPdf: () => ({ mutateAsync: vi.fn() })
}));
vi.mock('@/features/billing-proposals/components/IssueProposalDialog', () => ({
    IssueProposalDialog: ({ onConfirm }: { onConfirm: () => void }) => {
        mocks.confirm = onConfirm;
        return null;
    }
}));

it('rejects two confirmation callbacks before React can repaint disabled buttons', async () => {
    const saved = {
        id: 'proposal',
        number: 42,
        versionNumber: 1,
        updatedAt: new Date('2026-12-09')
    };
    const prepare = vi.fn().mockResolvedValue(saved);
    mocks.issue.mockResolvedValue(saved);
    renderWithProviders(
        <ProposalActionBar
            busy={false}
            blocked={null}
            onRetryOptions={vi.fn()}
            onDiscard={vi.fn()}
            onPrepare={prepare}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Emitir' }));
    const confirm = mocks.confirm;
    await act(async () => {
        confirm();
        confirm();
    });
    expect(prepare).toHaveBeenCalledOnce();
    expect(mocks.issue).toHaveBeenCalledOnce();
});
