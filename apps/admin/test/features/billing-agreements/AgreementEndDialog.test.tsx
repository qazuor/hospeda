import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementEndDialog } from '@/features/billing-agreements/components/detail/AgreementEndDialog';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
        <a href={to}>{children}</a>
    )
}));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
beforeEach(() => {
    http.mockReset();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});

function show(
    status: 'ACTIVE' | 'GRACE_PERIOD' | 'SUSPENDED' | 'CANCEL_SCHEDULED' | 'PENDING_AUTHORIZATION',
    agreementStatus: 'ACTIVE' | 'OFFERED' | 'ENDED' = 'ACTIVE'
) {
    const detail = agreementDetail();
    detail.status = agreementStatus;
    detail.payer = {
        subscriptionId: 'payer',
        status,
        nextChargeAt: null,
        graceEndsAt: null,
        serviceEndsAt: status === 'CANCEL_SCHEDULED' ? '2027-02-01T03:00:00Z' : null,
        endsIfScheduledAt: status === 'ACTIVE' ? '2027-03-01T03:00:00Z' : null
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <AgreementEndDialog detail={detail} />
        </QueryClientProvider>
    );
    return { client, detail };
}

describe('AgreementEndDialog AC-8.8', () => {
    it.each([
        'ACTIVE',
        'CANCEL_SCHEDULED',
        'GRACE_PERIOD',
        'SUSPENDED'
    ] as const)('offers the allowed modes that change something for %s', (status) => {
        show(status);
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        expect(screen.getByRole('radio', { name: 'Ahora' })).toBeVisible();
        expect(
            screen.queryByRole('radio', { name: 'Al terminar el período pagado' }) !== null
        ).toBe(status === 'ACTIVE');
        fireEvent.click(screen.getByRole('radio', { name: 'Ahora' }));
        expect(screen.getByText(/No hay reembolso automático/)).toBeVisible();
    });
    it('points an offer to withdrawal, never ending', () => {
        show('PENDING_AUTHORIZATION', 'OFFERED');
        expect(screen.queryByRole('button', { name: 'Terminar acuerdo' })).toBeNull();
        expect(screen.getByText(/Retirar oferta/)).toBeVisible();
    });
    it('does not end a closed agreement', () => {
        show('ACTIVE', 'ENDED');
        expect(screen.queryByRole('button', { name: 'Terminar acuerdo' })).toBeNull();
    });
    it('confirms once, posts the chosen mode and rereads', async () => {
        let finish: (response: Response) => void = () => {};
        http.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    finish = resolve;
                })
        );
        const { client, detail } = show('ACTIVE');
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        expect(http).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('radio', { name: 'Ahora' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
        expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled();
        expect(http.mock.calls[0]?.[0].url).toContain(`/agreements/${detail.agreementId}/end`);
        expect(JSON.parse(http.mock.calls[0]?.[0].init.body)).toEqual({ mode: 'IMMEDIATE' });
        finish(
            new Response(
                JSON.stringify({ success: true, data: { serviceEndsAt: '2027-01-01T03:00:00Z' } })
            )
        );
        await screen.findByText('Fin del servicio: 01/01/2027');
        expect(invalidate).toHaveBeenCalled();
    });
    it.each([
        { allowedModes: ['IMMEDIATE'] },
        { allowedModes: [] }
    ])('honors the server allowed modes $allowedModes', async ({ allowedModes }) => {
        http.mockResolvedValue(
            new Response(
                JSON.stringify({
                    success: false,
                    error: {
                        code: 'CONFLICT',
                        reason: 'AGREEMENT_END_MODE_NOT_AVAILABLE',
                        details: { allowedModes }
                    }
                }),
                { status: 409 }
            )
        );
        show('ACTIVE');
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await screen.findByRole('alert');
        expect(
            within(screen.getByRole('dialog')).queryByRole('radio', {
                name: 'Al terminar el período pagado'
            })
        ).toBeNull();
    });
    it('says until when there is service before confirming a scheduled end', () => {
        show('ACTIVE');
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        const dialog = within(screen.getByRole('dialog'));
        expect(dialog.getByText('Fin del servicio: 01/03/2027')).toBeVisible();
        fireEvent.click(dialog.getByRole('radio', { name: 'Ahora' }));
        expect(dialog.queryByText(/Fin del servicio/)).toBeNull();
    });
    it('rereads after a refusal and forgets it when reopened', async () => {
        http.mockResolvedValue(
            new Response(
                JSON.stringify({
                    success: false,
                    error: {
                        reason: 'AGREEMENT_END_MODE_NOT_AVAILABLE',
                        details: { allowedModes: [] }
                    }
                }),
                { status: 409 }
            )
        );
        const { client } = show('ACTIVE');
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await screen.findByRole('alert');
        expect(invalidate).toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('radio', { name: 'Al terminar el período pagado' })).toBeVisible();
    });
    it('names the self-action refusal', async () => {
        http.mockResolvedValue(
            new Response(
                JSON.stringify({
                    success: false,
                    error: { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' }
                }),
                { status: 403 }
            )
        );
        show('ACTIVE');
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No se permite actuar sobre un acuerdo propio.'
        );
    });
    it('explains CARD re-offer and MANUAL waiting after scheduled end (AC-8.7)', () => {
        show('CANCEL_SCHEDULED');
        expect(
            screen.getByText(/no tiene otra oferta pendiente, ya podés ofrecerle/)
        ).toBeVisible();
        expect(screen.getByText('Fin del servicio: 01/02/2027')).toBeVisible();
    });
});
