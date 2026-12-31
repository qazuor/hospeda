import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import {
    MANUAL_PAYMENT_ENTITY_REF,
    PAYMENT_ENTITY_REF,
    plainText,
    VISIBLE_UUID
} from '../../../../../test/helpers/payment-entity-ref';
import { SUBSCRIPTION_ENTITY_REF } from '../../../../../test/helpers/subscription-entity-ref';
import { ReconciliationMarkAction14 } from '../ReconciliationMarkAction14';

const state = vi.hoisted(() => ({ permissions: [] as string[], fetchApi: vi.fn() }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => state.permissions,
    useHasPermission: () => state.permissions.includes('billing.settleExternal')
}));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: state.fetchApi }));

const paymentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const mark = (reason: string, source: 'PAYMENT' | 'MANUAL_PAYMENT' = 'PAYMENT') => ({
    markId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    version: 1,
    reason,
    reasonNumber: reason === 'REEMBOLSO_FUERA_DEL_FLUJO' ? 18 : 19,
    refundConfirmation: false,
    defaultProposal: 'NONE' as const,
    openedAt: '2026-01-01T00:00:00.000Z',
    subject: {
        kind: 'SUBSCRIPTION' as const,
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        status: 'ACTIVE',
        ref: SUBSCRIPTION_ENTITY_REF
    },
    payments:
        reason === 'REEMBOLSO_FUERA_DEL_FLUJO'
            ? [
                  {
                      source,
                      paymentId,
                      amountMinor: 12550,
                      currency: 'ARS',
                      status: 'SUCCEEDED',
                      hungAt: '2026-01-01T00:00:00.000Z',
                      resolvedAt: null,
                      ref: source === 'PAYMENT' ? PAYMENT_ENTITY_REF : MANUAL_PAYMENT_ENTITY_REF
                  }
              ]
            : [],
    paymentCount: 1,
    totalAmount: [{ currency: 'ARS', amountMinor: 12550 }],
    unknownAmountCount: 0,
    eventLink: null,
    liftRequiresRefund: false
});
const renderAction = (value: ReturnType<typeof mark>) => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    return render(
        <article
            data-testid="reconciliation-mark"
            data-mark-id={value.markId}
        >
            <QueryClientProvider client={client}>
                <ReconciliationMarkAction14 mark={value} />
            </QueryClientProvider>
        </article>
    );
};
const permit = () => {
    state.permissions = [PermissionEnum.BILLING_SETTLE_EXTERNAL];
};

describe('TEST:1621:6 action 14 from reconciliation marks', () => {
    beforeEach(() => {
        state.permissions = [];
        state.fetchApi.mockReset();
    });

    it('a) preselects the hung provider payment for mark 18', () => {
        permit();
        renderAction(mark('REEMBOLSO_FUERA_DEL_FLUJO'));
        expect(screen.getByTestId('reconciliation-mark-action14')).toHaveAttribute(
            'data-reason',
            'REEMBOLSO_FUERA_DEL_FLUJO'
        );
        const section = screen.getByTestId('reconciliation-mark-action14');
        expect(plainText(section)).toContain(
            'Pago colgado: $ 12.500,00 del 03/12/2026 · Ana Pérez · ana@example.test · Profesional · tarjeta'
        );
        expect(plainText(section)).not.toMatch(VISIBLE_UUID);
        expect(screen.getByLabelText('Monto en pesos')).toHaveValue('125,50');
    });

    it('offers several payments by amount, date and concept, and confirms the chosen one', async () => {
        permit();
        state.fetchApi.mockResolvedValue({
            data: { data: { refundId: paymentId, status: 'EXECUTED' } },
            status: 200
        });
        const base = mark('REEMBOLSO_FUERA_DEL_FLUJO');
        const otherId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
        renderAction({
            ...base,
            payments: [
                base.payments[0]!,
                {
                    ...base.payments[0]!,
                    source: 'MANUAL_PAYMENT',
                    paymentId: otherId,
                    amountMinor: 4000,
                    ref: MANUAL_PAYMENT_ENTITY_REF
                }
            ]
        });
        const picker = screen.getByLabelText('Pago colgado');
        expect(within(picker).getAllByRole('option').map(plainText)).toEqual([
            '$ 12.500,00 del 03/12/2026 · Ana Pérez · ana@example.test · Profesional · tarjeta',
            'Pago del 20/11/2026 · Ana Pérez · ana@example.test · Profesional · pago manual'
        ]);
        fireEvent.change(picker, { target: { value: otherId } });
        expect(screen.getByLabelText('Monto en pesos')).toHaveValue('40,00');
        fireEvent.change(screen.getByLabelText('Comprobante o referencia'), {
            target: { value: 'ref-2' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        const confirmation = screen.getByTestId('reconciliation-mark-action14-confirmation');
        expect(plainText(confirmation)).toContain('Pago del 20/11/2026');
        expect(plainText(confirmation)).not.toContain('03/12/2026');
        expect(plainText(confirmation)).not.toMatch(VISIBLE_UUID);
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        expect(plainText(await screen.findByRole('status'))).toBe(
            'Devolución de $ 40,00 asentada. La marca sigue para revisión.'
        );
        expect(state.fetchApi.mock.calls[0]?.[0].body.manualPaymentId).toBe(otherId);
    });

    it('b) hides the action without its route permission', () => {
        const value = mark('REEMBOLSO_FUERA_DEL_FLUJO');
        renderAction(value);
        const article = screen.getByTestId('reconciliation-mark');
        expect(article).toHaveAttribute('data-mark-id', value.markId);
        expect(
            within(article).queryByTestId('reconciliation-mark-action14')
        ).not.toBeInTheDocument();
    });

    it('c) offers nothing for mark 7', () => {
        permit();
        const value = { ...mark('PAGO_TARDIO_RECHAZADO'), reasonNumber: 7 };
        renderAction(value);
        const article = screen.getByTestId('reconciliation-mark');
        expect(article).toHaveAttribute('data-mark-id', value.markId);
        expect(
            within(article).queryByTestId('reconciliation-mark-action14')
        ).not.toBeInTheDocument();
    });

    it('d) describes the settlement and makes no request before confirmation', async () => {
        permit();
        state.fetchApi.mockResolvedValue({
            data: { data: { refundId: paymentId, status: 'EXECUTED' } },
            status: 200
        });
        renderAction(mark('REEMBOLSO_FUERA_DEL_FLUJO'));
        fireEvent.change(screen.getByLabelText('Comprobante o referencia'), {
            target: { value: 'receipt-1621' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        expect(screen.getByTestId('reconciliation-mark-action14-confirmation')).toHaveTextContent(
            'Se va a registrar una devolución de $ 125,50 ya hecha por transferencia bancaria, con el comprobante receipt-1621. Queda a tu nombre y no se devuelve plata.'
        );
        expect(state.fetchApi).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        await waitFor(() => expect(state.fetchApi).toHaveBeenCalledTimes(1));
        // AC-F5-7.2: an untouched prefill sends the integer the server gave.
        expect(state.fetchApi.mock.calls[0]?.[0].body.amount).toBe(12550);
    });

    it.each([
        ['REEMBOLSO_FUERA_DEL_FLUJO', 'Comprobante o referencia'],
        ['COBRO_SIN_REGISTRAR', 'ID del cobro aprobado en el proveedor']
    ] as const)('says whose mark %s is before confirming, with no id (HOS-4572)', (reason, field) => {
        permit();
        renderAction(mark(reason));
        fireEvent.change(screen.getByLabelText(field), { target: { value: 'ref-1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));

        const text = plainText(screen.getByTestId('reconciliation-mark-action14-confirmation'));
        expect(text).toContain('Suscripción: Ana Pérez · Profesional · ana@example.test');
        expect(text).not.toMatch(VISIBLE_UUID);
    });

    it.each([
        '1234.56',
        '1.23',
        '-5',
        'abc',
        ''
    ])('d2) sends nothing for the amount "%s" and says how to write it', (value) => {
        permit();
        renderAction(mark('REEMBOLSO_FUERA_DEL_FLUJO'));
        fireEvent.change(screen.getByLabelText('Comprobante o referencia'), {
            target: { value: 'receipt-1' }
        });
        expect(screen.getByTestId('refund-amount-hint')).toHaveTextContent(
            'Vas a registrar $ 125,50'
        );

        fireEvent.change(screen.getByLabelText('Monto en pesos'), { target: { value } });

        expect(screen.getByTestId('refund-amount-hint')).toHaveTextContent(
            'Escribí el importe con coma para los centavos, por ejemplo 1.234,56.'
        );
        const review = screen.getByRole('button', { name: 'Revisar asiento' });
        expect(review).toBeDisabled();
        fireEvent.click(review);
        expect(state.fetchApi).not.toHaveBeenCalled();
    });

    it('e) posts exact provider and manual refund bodies in integer cents', async () => {
        permit();
        state.fetchApi.mockResolvedValue({
            data: { data: { refundId: paymentId, status: 'EXECUTED' } },
            status: 200
        });
        const first = renderAction(mark('REEMBOLSO_FUERA_DEL_FLUJO'));
        fireEvent.change(screen.getByLabelText('Monto en pesos'), { target: { value: '12,34' } });
        fireEvent.change(screen.getByLabelText('Comprobante o referencia'), {
            target: { value: 'bank-ref' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        await waitFor(() => expect(state.fetchApi).toHaveBeenCalledTimes(1));
        expect(state.fetchApi.mock.calls[0]?.[0]).toEqual({
            path: '/api/v1/admin/billing-refunds/external',
            method: 'POST',
            body: {
                paymentId,
                amount: 1234,
                channel: 'BANK_TRANSFER',
                reference: 'bank-ref',
                reason: 'OUT_OF_FLOW_REFUND'
            }
        });
        first.unmount();
        state.fetchApi.mockClear();

        renderAction(mark('REEMBOLSO_FUERA_DEL_FLUJO', 'MANUAL_PAYMENT'));
        fireEvent.change(screen.getByLabelText('Monto en pesos'), { target: { value: '12,34' } });
        fireEvent.change(screen.getByLabelText('Comprobante o referencia'), {
            target: { value: 'manual-ref' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        await waitFor(() => expect(state.fetchApi).toHaveBeenCalledTimes(1));
        expect(state.fetchApi.mock.calls[0]?.[0]).toEqual({
            path: '/api/v1/admin/billing-refunds/external',
            method: 'POST',
            body: {
                manualPaymentId: paymentId,
                manualPaymentScope: 'TOTAL',
                amount: 1234,
                channel: 'BANK_TRANSFER',
                reference: 'manual-ref',
                reason: 'MANUAL_PAYMENT_REFUND'
            }
        });
    });

    it('f) posts the charge id and note to the external-charge route', async () => {
        permit();
        state.fetchApi.mockResolvedValue({
            data: {
                data: {
                    paymentId,
                    paymentStatus: 'SUCCEEDED',
                    coverage: 'WRITTEN',
                    reception: 'P1'
                }
            },
            status: 200
        });
        renderAction(mark('COBRO_SIN_REGISTRAR'));
        fireEvent.change(screen.getByLabelText('ID del cobro aprobado en el proveedor'), {
            target: { value: 'charge-19' }
        });
        fireEvent.change(screen.getByLabelText('Nota opcional'), { target: { value: 'checked' } });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        expect(screen.getByTestId('reconciliation-mark-action14-confirmation')).toHaveTextContent(
            'Se va a registrar el cobro charge-19 que el proveedor ya aprobó y correr la regla que lo recibe. Queda a tu nombre.'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        await waitFor(() => expect(state.fetchApi).toHaveBeenCalledTimes(1));
        expect(state.fetchApi.mock.calls[0]?.[0]).toEqual({
            path: '/api/v1/admin/billing-refunds/external-charge',
            method: 'POST',
            body: { chargeId: 'charge-19', note: 'checked' }
        });
        expect(plainText(await screen.findByRole('status'))).toBe(
            'Cobro charge-19 asentado; recepción: P1. La marca sigue para revisión.'
        );
    });

    it('g) translates a known conflict and uses the generic text for an unknown reason', async () => {
        permit();
        state.fetchApi.mockRejectedValueOnce(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'CHARGE_ALREADY_RECORDED' } }
            })
        );
        renderAction(mark('COBRO_SIN_REGISTRAR'));
        fireEvent.change(screen.getByLabelText('ID del cobro aprobado en el proveedor'), {
            target: { value: 'charge-19' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Ese cobro ya está registrado.');
        state.fetchApi.mockRejectedValueOnce(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'NEW_UNKNOWN_REASON' } }
            })
        );
        fireEvent.click(screen.getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(screen.getByRole('button', { name: 'Asentar ahora' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No se pudo asentar la acción. Revisá los datos e intentá de nuevo.'
        );
    });
});
