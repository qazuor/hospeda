import { PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProposalDetailPage } from '@/features/billing-proposals/components/detail/ProposalDetailPage';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
}));
const ID = '11111111-1111-4111-8111-111111111111';
const version = {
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
                vertical: 'partner',
                planId: ID,
                planVersionId: ID,
                planName: 'Partner',
                adjusted: false,
                entitlements: [],
                limits: [],
                complements: []
            }
        ],
        items: ['Support']
    },
    amountMinor: 10000,
    currency: 'ARS',
    cycle: 'monthly',
    paymentMethod: 'MANUAL',
    validityDays: 15,
    conditionsText: '',
    validUntil: '2099-12-31',
    issuedAt: '2026-12-01T00:00:00.000Z',
    issuedByName: null,
    createdByName: null,
    updatedAt: '2026-12-01T00:00:00.000Z',
    document: null,
    sends: []
};
const proposal = {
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
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    versions: [version],
    warnings: [],
    defaultEmail: null
};
const erased = {
    ...proposal,
    status: 'ERASED',
    erasedAt: '2026-12-02T00:00:00.000Z',
    versions: [{ ...version, recipientName: '', recipientEmail: '' }]
};
const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const refusal = (status: number, reason: string) =>
    new Response(JSON.stringify({ success: false, error: { code: 'X', message: 'no', reason } }), {
        status
    });
const fetchMock = vi.fn();
const user = userEvent.setup({ delay: null });
beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'http://api.test');
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it.each([
    200, 404, 500
])('recovers an erased action safely when the following read returns %s', async (status) => {
    fetchMock.mockResolvedValue(json(proposal));
    renderWithProviders(<ProposalDetailPage id={ID} />);
    await user.click(await screen.findByRole('button', { name: 'Marcar aceptada' }));
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => {
        resolve = done;
    });
    fetchMock.mockImplementation((url: string) =>
        url.endsWith('/outcome') ? Promise.resolve(refusal(409, 'PROPOSAL_ERASED')) : pending
    );
    await act(async () => {
        fireEvent.submit(
            (screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement)
                .form as HTMLFormElement
        );
    });
    await waitFor(() => expect(screen.queryByText(/ana@example.test/)).not.toBeInTheDocument());
    await act(async () => {
        resolve(status === 200 ? json(erased) : refusal(status, 'PROPOSAL_NOT_FOUND'));
    });
    if (status === 200) {
        expect(await screen.findByRole('note')).toHaveTextContent('Datos personales borrados');
        expect(screen.getByRole('heading', { name: 'P-0042' })).toBeInTheDocument();
    } else {
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'P-0042' })).not.toBeInTheDocument();
        if (status === 500) {
            fetchMock.mockResolvedValue(json(erased));
            await user.click(screen.getByRole('button', { name: /Reintentar/ }));
            expect(await screen.findByRole('note')).toHaveTextContent('Datos personales borrados');
        }
    }
    expect(screen.queryByText(/ana@example.test/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marcar aceptada' })).not.toBeInTheDocument();
});
