import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementLinkBlock } from '@/features/billing-agreements/components/detail/AgreementLinkBlock';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
const link = {
    url: 'https://example.test/pt/acuerdo/#t=test-only',
    expiresAt: '2027-02-01T12:00:00.000Z',
    locale: 'pt'
};
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    http.mockReset();
    http.mockImplementation(
        async () => new Response(JSON.stringify({ success: true, data: link }), { status: 201 })
    );
});
function show(detail = agreementDetail()) {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const view = render(
        <QueryClientProvider client={client}>
            <AgreementLinkBlock
                detail={detail}
                version={detail.versions[0]!}
            />
        </QueryClientProvider>
    );
    return { ...view, client };
}
describe('AgreementLinkBlock', () => {
    it.each([
        ['NONE', 'Sin enlace'],
        ['OPEN', 'Disponible'],
        ['CONSUMED', 'Utilizado'],
        ['REVOKED', 'Revocado'],
        ['EXPIRED', 'Vencido']
    ] as const)('renders %s without a token', (state, label) => {
        const detail = agreementDetail();
        detail.link.state = state;
        show(detail);
        expect(screen.getByText(label)).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('issues and copies %s, defaults to account locale, and retains no cached URL', async (method) => {
        const clipboard = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: clipboard }
        });
        const detail = agreementDetail();
        detail.versions[0]!.paymentMethod = method;
        const { client, unmount } = show(detail);
        expect(screen.getByRole('combobox')).toHaveValue('pt');
        fireEvent.click(screen.getByRole('button', { name: 'Generar enlace' }));
        await screen.findByDisplayValue(link.url);
        expect(http.mock.calls[0]?.[0].init.body).toBe(JSON.stringify({ locale: 'pt' }));
        await waitFor(() =>
            expect(
                screen.getByRole('button', {
                    name: method === 'CARD' ? 'Copiar enlace de pago' : 'Copiar enlace'
                })
            ).toBeEnabled()
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: method === 'CARD' ? 'Copiar enlace de pago' : 'Copiar enlace'
            })
        );
        await screen.findByText('Enlace copiado.');
        expect(clipboard).toHaveBeenCalledWith(link.url);
        expect(
            JSON.stringify(
                client
                    .getMutationCache()
                    .getAll()
                    .map((entry) => entry.state)
            )
        ).not.toContain(link.url);
        expect(
            JSON.stringify(
                client
                    .getQueryCache()
                    .getAll()
                    .map((entry) => entry.state)
            )
        ).not.toContain(link.url);
        unmount();
        show(detail);
        expect(screen.queryByDisplayValue(link.url)).not.toBeInTheDocument();
    });
    it('requires confirmation before regenerating and sends the selected locale', async () => {
        const detail = agreementDetail();
        detail.link.state = 'OPEN';
        show(detail);
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'en' } });
        fireEvent.click(screen.getByRole('button', { name: 'Regenerar enlace' }));
        expect(http).not.toHaveBeenCalled();
        expect(screen.getByRole('alertdialog')).toHaveTextContent(
            'El enlace anterior dejará de funcionar'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await screen.findByDisplayValue(link.url);
        expect(http.mock.calls[0]?.[0].init.body).toBe(JSON.stringify({ locale: 'en' }));
    });
    it('revokes only after confirmation with DELETE', async () => {
        http.mockResolvedValue(new Response(null, { status: 204 }));
        const detail = agreementDetail();
        detail.link.state = 'CONSUMED';
        show(detail);
        fireEvent.click(screen.getByRole('button', { name: 'Revocar enlace' }));
        expect(http).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
        expect(http.mock.calls[0]?.[0].init.method).toBe('DELETE');
    });
    it('hides the actions for a non-offered version', () => {
        const detail = agreementDetail();
        detail.versions[0]!.status = 'ACTIVE';
        show(detail);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
    it('disables actions while issuing and renders a reason-specific error', async () => {
        let finish: (response: Response) => void = () => undefined;
        http.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    finish = resolve;
                })
        );
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Generar enlace' }));
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Generar enlace' })).toBeDisabled()
        );
        expect(screen.getByRole('combobox')).toBeDisabled();
        finish(
            new Response(JSON.stringify({ error: { reason: 'AGREEMENT_LINK_CONCURRENT_ISSUE' } }), {
                status: 409
            })
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Se generó otro enlace al mismo tiempo.'
        );
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
    const generate = async (detail = agreementDetail()) => {
        const view = show(detail);
        fireEvent.click(screen.getByRole('button', { name: 'Generar enlace' }));
        await screen.findByDisplayValue(link.url);
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Revocar enlace' })).toBeEnabled()
        );
        return view;
    };
    const confirm = (action: string) => {
        fireEvent.click(screen.getByRole('button', { name: action }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    };
    const refuse = (status: number) =>
        http.mockImplementation(
            async () => new Response(JSON.stringify({ error: {} }), { status })
        );
    it('drops the shown link once it is revoked', async () => {
        await generate();
        http.mockImplementation(async () => new Response(null, { status: 204 }));
        confirm('Revocar enlace');
        await waitFor(() => expect(screen.queryByDisplayValue(link.url)).toBeNull());
    });
    it('keeps the shown link while it still works because revoking failed', async () => {
        await generate();
        refuse(500);
        confirm('Revocar enlace');
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(screen.getByDisplayValue(link.url)).toBeVisible();
    });
    it('drops the previous link even when regenerating fails', async () => {
        await generate();
        refuse(409);
        confirm('Regenerar enlace');
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(screen.queryByDisplayValue(link.url)).toBeNull();
    });
    it('says the link was not copied when the clipboard refuses', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
        });
        await generate();
        fireEvent.click(screen.getByRole('button', { name: 'Copiar enlace de pago' }));
        expect(await screen.findByText(/No se pudo copiar/)).toBeVisible();
        expect(screen.queryByText('Enlace copiado.')).toBeNull();
    });
    it.each([
        ['OPEN', true],
        ['CONSUMED', false],
        ['REVOKED', false],
        ['EXPIRED', false]
    ] as const)('announces a deadline for %s: %s', (state, shown) => {
        const detail = agreementDetail();
        detail.link = { ...detail.link, state, expiresAt: link.expiresAt };
        show(detail);
        expect(screen.queryAllByText(/Vence el/)).toHaveLength(shown ? 1 : 0);
    });
    it('cancels revocation without sending a request', () => {
        const detail = agreementDetail();
        detail.link.state = 'OPEN';
        show(detail);
        fireEvent.click(screen.getByRole('button', { name: 'Revocar enlace' }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(http).not.toHaveBeenCalled();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
});
