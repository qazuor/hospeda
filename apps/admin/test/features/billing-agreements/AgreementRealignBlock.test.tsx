import { VerticalEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementRealignBlock } from '@/features/billing-agreements/components/detail/AgreementRealignBlock';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
beforeEach(() => {
    http.mockReset();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});
function show(misaligned: boolean) {
    const detail = agreementDetail();
    detail.children = [
        {
            subscriptionId: 'child',
            vertical: VerticalEnum.PARTNER,
            status: 'SUSPENDED',
            misaligned,
            openMarkId: null
        }
    ];
    const client = new QueryClient();
    render(
        <QueryClientProvider client={client}>
            <AgreementRealignBlock detail={detail} />
        </QueryClientProvider>
    );
    return { client, detail };
}
describe('AgreementRealignBlock AC-6.12', () => {
    it('hides the act when every child is aligned', () => {
        show(false);
        expect(screen.queryByRole('button', { name: 'Realinear verticales' })).toBeNull();
    });
    it('confirms drift repair against this agreement and rereads', async () => {
        http.mockResolvedValue(
            new Response(JSON.stringify({ success: true, data: { realigned: [] } }))
        );
        const { client, detail } = show(true);
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        fireEvent.click(screen.getByRole('button', { name: 'Realinear verticales' }));
        expect(http).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await screen.findByText('Verticales realineadas: 0.');
        expect(http.mock.calls[0]?.[0].url).toContain(
            `/agreements/${detail.agreementId}/realign-children`
        );
        expect(invalidate).toHaveBeenCalled();
    });
    it('blocks repeated sends and displays the server refusal', async () => {
        let finish: (response: Response) => void = () => {};
        http.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    finish = resolve;
                })
        );
        const { client } = show(true);
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        fireEvent.click(screen.getByRole('button', { name: 'Realinear verticales' }));
        const confirm = screen.getByRole('button', { name: 'Confirmar' });
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
        finish(
            new Response(
                JSON.stringify({
                    success: false,
                    error: { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' }
                }),
                { status: 403 }
            )
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No se permite actuar sobre un acuerdo propio.'
        );
        expect(invalidate).toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Realinear verticales' }));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});
