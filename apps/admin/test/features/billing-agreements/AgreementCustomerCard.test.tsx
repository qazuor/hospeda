import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementCustomerCard } from '@/features/billing-agreements/components/detail/AgreementCustomerCard';
import { agreementKeys } from '@/features/billing-agreements/hooks/useAgreements';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    vi.stubEnv('VITE_SITE_URL', 'https://example.test');
    http.mockReset();
});
function show(claimed = false) {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    client.setQueryData(agreementKeys.detail('agreement'), {});
    render(
        <QueryClientProvider client={client}>
            <AgreementCustomerCard
                agreementId="agreement"
                customer={{ ...agreementDetail().customer, claimed }}
            />
        </QueryClientProvider>
    );
    return client;
}
describe('AgreementCustomerCard', () => {
    it('explains unpublished listings and links the existing accounts screen', () => {
        show();
        expect(screen.getByText(/anuncios van a esperar/)).toBeInTheDocument();
        expect(screen.getByRole('link')).toHaveAttribute(
            'href',
            'https://example.test/es/mi-cuenta/cuentas/'
        );
    });
    it('hides claim controls for an activated account', () => {
        show(true);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByText(/anuncios van a esperar/)).not.toBeInTheDocument();
    });
    it('sends the activation link once and invalidates the detail', async () => {
        http.mockResolvedValue(
            new Response(JSON.stringify({ success: true, data: { accepted: true } }), {
                status: 202
            })
        );
        const client = show();
        fireEvent.click(screen.getByRole('button'));
        await screen.findByText('Enlace de activación enviado.');
        expect(http).toHaveBeenCalledTimes(1);
        expect(http.mock.calls[0]?.[0].url).toContain('/agreement/customer/claim-link');
        await waitFor(() =>
            expect(client.getQueryState(agreementKeys.detail('agreement'))?.isInvalidated).toBe(
                true
            )
        );
    });
    it('shows the own-agreement reason instead of a missing permission', async () => {
        http.mockResolvedValue(
            new Response(JSON.stringify({ error: { code: 'ADMINISTRATIVE_ACTION_FORBIDDEN' } }), {
                status: 403
            })
        );
        show();
        fireEvent.click(screen.getByRole('button'));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No se permite actuar sobre un acuerdo propio.'
        );
    });
});
