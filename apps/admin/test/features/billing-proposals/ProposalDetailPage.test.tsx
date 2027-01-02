/** The detail of a proposal over a stubbed API, with the Spanish texts (HOS-3308). */

import { PermissionEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProposalDetailPage } from '@/features/billing-proposals/components/detail/ProposalDetailPage';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => auth.permissions
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>
}));

const ID = '11111111-1111-4111-8111-111111111111';
const V1 = '22222222-2222-4222-8222-222222222221';
const V2 = '22222222-2222-4222-8222-222222222222';
const API = `http://api.test/api/v1/admin/commercial-proposals/${ID}`;

const line = {
    vertical: 'accommodation',
    planId: ID,
    planVersionId: ID,
    planName: 'Pro',
    adjusted: true,
    entitlements: [
        { key: 'publish', label: 'Publicar', quota: null },
        { key: 'ai', label: 'Textos con IA', quota: 25 }
    ],
    limits: [
        { key: 'max', label: 'Publicaciones', value: 4 },
        { key: 'photos', label: 'Fotos', value: UNLIMITED_LIMIT_VALUE }
    ],
    complements: [
        { addonId: ID, addonVersionId: ID, slug: 'extra', name: 'Fotos extra', quantity: 2 }
    ]
};
const send = {
    id: ID,
    to: 'ana@example.test',
    subject: 'Tu propuesta',
    status: 'delivered',
    error: null,
    createdAt: '2026-12-02T02:30:00.000Z'
};
const issued = {
    id: V1,
    versionNumber: 1,
    status: 'ISSUED',
    locale: 'es',
    recipientName: 'Ana Gómez',
    recipientEmail: 'ana@example.test',
    recipientCompany: 'Cabañas del Río',
    content: { schemaVersion: 1, lines: [line], items: ['Capacitación inicial'] },
    amountMinor: 250_000_000,
    currency: 'ARS',
    cycle: 'monthly',
    paymentMethod: 'CARD',
    validityDays: 15,
    conditionsText: 'Condiciones de la versión',
    validUntil: '2026-12-16',
    // 23:30 of the 1st in Argentina.
    issuedAt: '2026-12-02T02:30:00.000Z',
    issuedByName: 'Leandro',
    createdByName: 'Marina',
    updatedAt: '2026-12-02T02:30:00.000Z',
    document: { sha256: 'abc', byteSize: 10 },
    sends: [send]
};
const draft = {
    ...issued,
    id: V2,
    versionNumber: 2,
    status: 'DRAFT',
    recipientName: 'Ana María Gómez',
    amountMinor: 300_000_000,
    validUntil: null,
    issuedAt: null,
    issuedByName: null,
    document: null,
    sends: []
};
const proposal = {
    id: ID,
    number: 42,
    status: 'ISSUED',
    showsOutcome: null,
    linkedUserId: null,
    outcome: null as string | null,
    outcomeVersionNumber: null as number | null,
    outcomeNote: null as string | null,
    outcomeAt: null as string | null,
    outcomeByName: null as string | null,
    erasedAt: null,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-02T12:00:00.000Z',
    versions: [issued] as readonly unknown[],
    warnings: [],
    defaultEmail: null
};

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = ({ status, reason }: { readonly status: number; readonly reason: string }) =>
    json({ success: false, error: { code: 'X', message: 'no', reason } }, status);

/** Answers the detail with a proposal, and each PDF with `pdf`. */
function serve({
    data = proposal,
    pdf
}: {
    readonly data?: unknown;
    readonly pdf?: () => Response;
} = {}) {
    fetchMock.mockImplementation(async (url: string) =>
        url.endsWith('/pdf') && pdf ? pdf() : json({ success: true, data })
    );
}

const user = userEvent.setup({ delay: null });
const text = (element: HTMLElement) => element.textContent?.replace(/\s/g, ' ');
const open = async () => {
    const view = renderWithProviders(<ProposalDetailPage id={ID} />);
    await screen.findByRole('heading', { name: 'P-0042' });
    return view;
};
/** The proposal once its personal data was erased. */
const erasedVersion = {
    ...issued,
    recipientName: '',
    recipientEmail: '',
    recipientCompany: null,
    document: null,
    sends: [] as readonly unknown[]
};
const erasedProposal = {
    ...proposal,
    status: 'ERASED',
    erasedAt: '2028-12-11T02:00:00.000Z',
    versions: [erasedVersion] as readonly unknown[]
};
const summary = () => screen.getByRole('region', { name: /^Versión actual/ });
const history = () => screen.getByRole('region', { name: 'Historial de versiones' });

beforeEach(() => {
    auth.permissions = [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE];
    fetchMock.mockReset();
    addToast.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'http://api.test');
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('content', () => {
    it('should show the recipient, the status and the validity', async () => {
        serve();
        await open();
        expect(
            screen.getByText('Ana Gómez · Cabañas del Río · ana@example.test')
        ).toBeInTheDocument();
        expect(screen.getByText('Emitida', { selector: 'div' })).toBeInTheDocument();
        expect(screen.getByText('Válida hasta el 16/12/2026.')).toBeInTheDocument();
    });

    it('should sum up the current version and mark the plan as internal', async () => {
        serve();
        await open();
        const region = within(summary());
        expect(region.getByRole('heading', { name: 'Alojamientos' })).toBeInTheDocument();
        expect(region.getByText('Interno · Plan base: Pro')).toBeInTheDocument();
        expect(region.getByText('Interno · Ajustado')).toBeInTheDocument();
        expect(region.getAllByRole('listitem').map(text)).toEqual([
            'Publicar',
            'Textos con IA: 25',
            'Publicaciones: 4',
            'Fotos: Ilimitado',
            'Fotos extra × 2',
            'Capacitación inicial'
        ]);
        expect(region.getAllByRole('definition').map(text)).toEqual([
            '$ 2.500.000,00 ARS',
            'Mensual',
            'Tarjeta'
        ]);
        expect(region.getByText('Condiciones de la versión')).toBeInTheDocument();
    });

    it('should not mark a plan without changes as adjusted', async () => {
        const content = { ...issued.content, lines: [{ ...line, adjusted: false }] };
        serve({ data: { ...proposal, versions: [{ ...issued, content }] } });
        await open();
        expect(screen.queryByText(/Ajustado/)).not.toBeInTheDocument();
    });

    it('should show a draft beside what is already issued', async () => {
        serve({ data: { ...proposal, status: 'DRAFT', versions: [issued, draft] } });
        await open();
        expect(summary()).toHaveAccessibleName('Versión actual: 2 (borrador)');
        expect(screen.getByText(/^Ana María Gómez/)).toBeInTheDocument();
        expect(
            screen.getByText(/La versión 1 ya está emitida, con validez hasta el 16\/12\/2026/)
        ).toBeInTheDocument();
        expect(within(summary()).queryByRole('button')).not.toBeInTheDocument();
    });

    it('should say when nothing was issued', async () => {
        serve({ data: { ...proposal, status: 'DRAFT', versions: [draft] } });
        await open();
        expect(screen.getByText('Todavía no se emitió ninguna versión.')).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('should show the answer with its date, author and note, and ask to renew nothing (AC-4.9)', async () => {
        serve({
            data: {
                ...proposal,
                status: 'ACCEPTED',
                outcome: 'ACCEPTED',
                outcomeVersionNumber: 1,
                outcomeNote: 'Paga por transferencia',
                outcomeAt: '2026-12-11T02:00:00.000Z',
                outcomeByName: 'Marina'
            }
        });
        await open();
        expect(
            screen.getByText('Versión 1 aceptada el 10/12/2026. Lo registró Marina.')
        ).toBeInTheDocument();
        expect(screen.getByText('Nota: Paga por transferencia')).toBeInTheDocument();
        expect(screen.queryByText(/renovar/i)).not.toBeInTheDocument();
    });

    it('should offer the agreement only with both permissions (AC-6.8)', async () => {
        serve({ data: { ...proposal, status: 'ACCEPTED', outcome: 'ACCEPTED' } });
        const view = await open();
        expect(screen.queryByText('Crear acuerdo')).not.toBeInTheDocument();
        view.unmount();

        auth.permissions = [
            PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
            PermissionEnum.BILLING_MANAGE_AGREEMENTS
        ];
        await open();
        expect(screen.getByText('Crear acuerdo')).toBeInTheDocument();
        expect(screen.queryByText('Ver el acuerdo')).not.toBeInTheDocument();
    });

    it('should link the agreement of a converted one and offer no action (AC-6.4)', async () => {
        auth.permissions = [
            PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
            PermissionEnum.BILLING_MANAGE_AGREEMENTS
        ];
        serve({ data: { ...proposal, status: 'CONVERTED', agreementId: V2 } });
        await open();
        expect(screen.getByText('Ver el acuerdo')).toBeInTheDocument();
        expect(screen.queryByText('Crear acuerdo')).not.toBeInTheDocument();
    });

    it('should keep everything but the personal data of an erased proposal (AC-7.2)', async () => {
        const erased = {
            ...issued,
            recipientName: '',
            recipientEmail: '',
            recipientCompany: null,
            document: null,
            sends: [{ ...send, to: '', subject: '' }]
        };
        serve({
            data: {
                ...proposal,
                status: 'ERASED',
                showsOutcome: 'REJECTED',
                outcome: 'REJECTED',
                outcomeVersionNumber: 1,
                outcomeAt: '2026-12-10T12:00:00.000Z',
                outcomeByName: 'Marina',
                erasedAt: '2028-12-11T02:00:00.000Z',
                versions: [erased]
            }
        });
        await open();
        expect(screen.getByRole('note')).toHaveTextContent(
            'Datos personales borrados el 10/12/2028.'
        );
        expect(screen.getByText('Rechazada')).toBeInTheDocument();
        expect(within(summary()).getByText('Publicaciones: 4')).toBeInTheDocument();
        expect(within(history()).getByText('Entregado · 01/12/2026, 23:30')).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});

describe('erased proposal', () => {
    it('should say what was issued without announcing that its draft can be', async () => {
        const erasedDraft = { ...draft, recipientName: '', recipientEmail: '' };
        serve({ data: { ...erasedProposal, versions: [erasedVersion, erasedDraft] } });
        await open();
        expect(
            screen.getByText('La versión 1 se emitió con validez hasta el 16/12/2026.')
        ).toBeInTheDocument();
        expect(screen.queryByText(/hasta que se emita/)).not.toBeInTheDocument();
    });

    it('should not claim that it was never sent', async () => {
        serve({ data: erasedProposal });
        await open();
        expect(
            within(history()).getByText('Los envíos se borran junto con los datos personales.')
        ).toBeInTheDocument();
        expect(screen.queryByText('Sin envíos.')).not.toBeInTheDocument();
    });

    it('should say when nothing was ever issued', async () => {
        serve({ data: { ...erasedProposal, versions: [{ ...draft, recipientName: '' }] } });
        await open();
        expect(screen.getByText('Nunca se emitió ninguna versión.')).toBeInTheDocument();
    });
});

describe('history', () => {
    it('should list every version, newest first, with its emails', async () => {
        serve({ data: { ...proposal, status: 'DRAFT', versions: [issued, draft] } });
        await open();
        const rows = within(history()).getAllByRole('row').map(text);
        expect(rows).toEqual([
            'VersiónEmitidaAutorTotalVálida hastaPDF',
            '2BorradorMarina$ 3.000.000,00 ARS——',
            '101/12/2026Leandro$ 2.500.000,00 ARS16/12/2026Descargar PDF',
            'Entregado · 01/12/2026, 23:30 · ana@example.test · Tu propuesta'
        ]);
    });

    it('should say when an issued version was never sent', async () => {
        serve({ data: { ...proposal, versions: [{ ...issued, sends: [] }] } });
        await open();
        expect(within(history()).getByText('Sin envíos.')).toBeInTheDocument();
    });
});

describe('download', () => {
    const pdfResponse = () =>
        new Response('%PDF-1.7', {
            headers: {
                'Content-Disposition': 'inline; filename="hospeda-propuesta-0042-v1.pdf"'
            }
        });
    /** Records the files handed to the browser. */
    const watchFiles = () => {
        const files: { readonly name: string; readonly href: string }[] = [];
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
            this: HTMLAnchorElement
        ) {
            files.push({ name: this.download, href: this.href });
        });
        return { files, revoke };
    };

    /** Answers the detail at once, and the PDF when the test says so. */
    const servePending = () => {
        let answer: (response: Response) => void = () => undefined;
        const pending = new Promise<Response>((resolve) => {
            answer = resolve;
        });
        fetchMock.mockImplementation(async (url: string) =>
            url.endsWith('/pdf') ? pending : json({ success: true, data: proposal })
        );
        return { answer: (response: Response) => answer(response) };
    };

    it('should save an earlier version with the name of the server (AC-3.8, AC-4.1)', async () => {
        serve({
            data: { ...proposal, status: 'DRAFT', versions: [draft, issued] },
            pdf: pdfResponse
        });
        const { files, revoke } = watchFiles();
        await open();
        await user.click(
            within(history()).getByRole('button', { name: 'Descargar PDF de la versión 1' })
        );
        await waitFor(() =>
            expect(files).toEqual([{ name: 'hospeda-propuesta-0042-v1.pdf', href: 'blob:pdf' }])
        );
        expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${API}/versions/1/pdf`);
        expect(revoke).toHaveBeenCalledWith('blob:pdf');
    });

    it('should offer the current version when it is issued', async () => {
        serve({ pdf: pdfResponse });
        const { files } = watchFiles();
        await open();
        await user.click(within(summary()).getByRole('button'));
        await waitFor(() => expect(files).toHaveLength(1));
    });

    it('should say why it could not be downloaded, and allow another try', async () => {
        serve({ pdf: () => json({ success: false }, 500) });
        const { files } = watchFiles();
        await open();
        const button = within(history()).getByRole('button');
        await user.click(button);
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No pudimos completar la acción'
        );
        expect(button).toBeEnabled();
        expect(files).toEqual([]);
        expect(addToast).not.toHaveBeenCalled();
    });

    it('should not start twice while it downloads', async () => {
        const { answer } = servePending();
        const { files } = watchFiles();
        await open();
        const button = within(history()).getByRole('button');
        await user.click(button);
        expect(button).toBeDisabled();
        expect(button).toHaveTextContent('Descargando...');
        await act(async () => answer(pdfResponse()));
        await waitFor(() => expect(files).toHaveLength(1));
        expect(button).toBeEnabled();
    });

    it('should still save the file when the person leaves the page', async () => {
        const { answer } = servePending();
        const { files } = watchFiles();
        const { unmount } = await open();
        await user.click(within(history()).getByRole('button'));
        unmount();
        await act(async () => answer(pdfResponse()));
        await waitFor(() => expect(files).toHaveLength(1));
        expect(addToast).not.toHaveBeenCalled();
    });

    it('should say that it failed when the person already left the page', async () => {
        const { answer } = servePending();
        const { unmount } = await open();
        await user.click(within(history()).getByRole('button'));
        unmount();
        await act(async () => answer(json({ success: false }, 500)));
        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                message: expect.stringContaining('No pudimos completar la acción'),
                variant: 'error'
            })
        );
    });

    it('should drop the personal data when the proposal was erased meanwhile', async () => {
        serve({ pdf: () => refusal({ status: 409, reason: 'PROPOSAL_ERASED' }) });
        await open();
        const button = within(history()).getByRole('button');
        serve({
            data: erasedProposal,
            pdf: () => refusal({ status: 409, reason: 'PROPOSAL_ERASED' })
        });
        await user.click(button);
        expect(await screen.findByRole('note')).toHaveTextContent('Datos personales borrados');
        expect(screen.queryByText(/ana@example\.test/)).not.toBeInTheDocument();
        expect(addToast).toHaveBeenCalledWith({
            message: expect.stringContaining('fueron borrados'),
            variant: 'error'
        });
    });

    it('should drop the personal data even when reading it again fails', async () => {
        serve();
        await open();
        const button = within(history()).getByRole('button');
        fetchMock.mockImplementation(async (url: string) =>
            url.endsWith('/pdf')
                ? refusal({ status: 409, reason: 'PROPOSAL_ERASED' })
                : json({ success: false }, 500)
        );
        await user.click(button);
        await waitFor(() =>
            expect(screen.queryByText(/ana@example\.test/)).not.toBeInTheDocument()
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos|No se pudo/);
        expect(screen.queryByText(/ana@example\.test/)).not.toBeInTheDocument();
    });
});

describe('states', () => {
    it('should say it is loading', () => {
        fetchMock.mockReturnValue(new Promise(() => undefined));
        renderWithProviders(<ProposalDetailPage id={ID} />);
        expect(screen.getByRole('status')).toHaveTextContent('Cargando la propuesta');
    });

    it('should say a proposal does not exist, without a useless retry', async () => {
        fetchMock.mockImplementation(async () =>
            refusal({ status: 404, reason: 'PROPOSAL_NOT_FOUND' })
        );
        renderWithProviders(<ProposalDetailPage id={ID} />);
        const alert = await screen.findByRole('alert');
        expect(within(alert).queryByRole('button')).not.toBeInTheDocument();
    });

    it('should offer to try again after any other error', async () => {
        fetchMock.mockImplementation(async () => json({ success: false }, 500));
        renderWithProviders(<ProposalDetailPage id={ID} />);
        const alert = await screen.findByRole('alert');
        serve();
        await user.click(within(alert).getByRole('button'));
        expect(await screen.findByRole('heading', { name: 'P-0042' })).toBeInTheDocument();
    });

    /** Reads the open proposal again. */
    const readAgain = (view: Awaited<ReturnType<typeof open>>) =>
        act(() => view.queryClient.invalidateQueries());

    it('should warn that what it shows may be old when a refresh fails', async () => {
        serve();
        const view = await open();
        fetchMock.mockImplementation(async () => json({ success: false }, 500));
        await readAgain(view);
        const alert = await screen.findByRole('alert');
        expect(screen.getByRole('heading', { name: 'P-0042' })).toBeInTheDocument();
        serve();
        await user.click(within(alert).getByRole('button'));
        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });

    it('should not keep showing a proposal that no longer exists', async () => {
        serve();
        const view = await open();
        fetchMock.mockImplementation(async () =>
            refusal({ status: 404, reason: 'PROPOSAL_NOT_FOUND' })
        );
        await readAgain(view);
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.queryByText('P-0042')).not.toBeInTheDocument();
        expect(screen.queryByText(/ana@example\.test/)).not.toBeInTheDocument();
    });

    it('should ask for nothing without the permission', () => {
        auth.permissions = [];
        renderWithProviders(<ProposalDetailPage id={ID} />);
        expect(screen.getByRole('alert')).toHaveTextContent('No tenés permiso');
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
