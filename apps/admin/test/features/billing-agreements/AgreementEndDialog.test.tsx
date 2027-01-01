import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementEndDialog } from '@/features/billing-agreements/components/detail/AgreementEndDialog';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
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
        serviceEndsAt: status === 'CANCEL_SCHEDULED' ? '2027-02-01T03:00:00Z' : null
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
    ] as const)('offers exactly the allowed modes for %s', (status) => {
        show(status);
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        expect(screen.getByRole('radio', { name: 'Ahora' })).toBeVisible();
        expect(
            screen.queryByRole('radio', { name: 'Al terminar el período pagado' }) !== null
        ).toBe(['ACTIVE', 'CANCEL_SCHEDULED'].includes(status));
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
        expect(screen.getByText(/Ya podés ofrecer otro acuerdo con tarjeta/)).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Terminar acuerdo' }));
        expect(screen.getByText('Fin del servicio: 01/02/2027')).toBeVisible();
    });
});
