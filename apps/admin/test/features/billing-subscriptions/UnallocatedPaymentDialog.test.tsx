import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import {
    confirmation,
    installment,
    listReads,
    ok,
    open,
    PROOF,
    posts,
    previewIds,
    reject,
    show
} from './manual-installment-fixture';

const title = 'Anotar transferencia suelta';
const preview = {
    subscriptionId: previewIds.subscriptionId,
    periodStart: previewIds.periodStart,
    mark: 'COBRO_DUPLICADO'
};

it.each([
    ['COBRO_DUPLICADO', 'Ya hay un pago para este período', 'ACTIVE', 'ACCUMULATED'],
    ['COBRO_POSTERIOR_A_LA_BAJA', 'La suscripción ya estaba dada de baja', 'CANCELLED', 'OPENED']
] as const)('previews %s and links to reconciliation after one POST', async (mark, text, status, outcome) => {
    const { client } = show({
        status,
        items: [],
        preview: { ...preview, mark },
        post: () =>
            ok({
                manualPaymentId: previewIds.manualPaymentId,
                periodStart: preview.periodStart,
                markId: preview.subscriptionId,
                mark,
                outcome
            })
    });
    const dialog = await open(title);
    expect(await dialog.findByText(new RegExp(text))).toBeVisible();
    expect(dialog.getByText(/No cambia el servicio/)).toBeVisible();
    expect(posts()).toHaveLength(0);
    fireEvent.change(dialog.getByLabelText('Comprobante (opcional)'), { target: { value: PROOF } });
    const button = await confirmation(dialog);
    act(() => {
        button.click();
        button.click();
    });
    expect(await dialog.findByRole('link', { name: 'Ir a Conciliación' })).toHaveAttribute(
        'href',
        '/clientes/conciliacion'
    );
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[0]).not.toContain(PROOF);
    expect(posts()[0]?.[1].body).toBe(JSON.stringify({ proofRef: PROOF }));
    expect(client.getMutationCache().getAll()[0]?.state.variables).toBeUndefined();
});

it.each([
    ['SUBSCRIPTION_NOT_FOUND', 'suscripción ya no está disponible'],
    ['ADMINISTRATIVE_ACTION_FORBIDDEN', 'No tenés permiso'],
    ['MANUAL_PAYMENT_NOT_MANUAL', 'no se paga por transferencia'],
    ['MANUAL_PAYMENT_NO_PERIOD', 'No se encontró un período'],
    ['MANUAL_PAYMENT_OPEN_INSTALLMENT', 'Hay una cuota'],
    ['MANUAL_PAYMENT_PERIOD_NOT_COVERED', 'No hay un pago que cubra'],
    ['MANUAL_PAYMENT_NOT_ALLOCATABLE', 'estado de la última cuota'],
    ['MARK_INPUT_INVALID', 'datos del caso'],
    ['MARK_REASON_NOT_IN_CATALOG', 'motivo del caso no está disponible'],
    ['MARK_SUBJECT_REASON_MISMATCH', 'no corresponde a esta suscripción'],
    ['MARK_SUBJECT_NOT_FOUND', 'suscripción para abrir el caso'],
    ['MARK_OPEN_CONTENDED', 'caso de Conciliación cambió'],
    ['MARK_PAYMENT_ALREADY_HUNG', 'ya está asociado a un caso']
])('retains proof and rereads when rejected with %s', async (reason, text) => {
    show({ preview, post: () => reject(reason) });
    const dialog = await open(title);
    const proof = await dialog.findByLabelText('Comprobante (opcional)');
    fireEvent.change(proof, { target: { value: PROOF } });
    fireEvent.click(await confirmation(dialog));
    expect(await dialog.findByRole('alert')).toHaveTextContent(text);
    expect(proof).toHaveValue(PROOF);
    await waitFor(() => expect(listReads()).toHaveLength(2));
});

it('offers registration for an awaiting installment', async () => {
    show({ preview: reject('MANUAL_PAYMENT_OPEN_INSTALLMENT') });
    const dialog = await open(title);
    fireEvent.click(await dialog.findByRole('button', { name: 'Registrar pago' }));
    expect(await screen.findByRole('dialog', { name: 'Registrar pago' })).toBeVisible();
    expect(posts()).toHaveLength(0);
});

it('offers the existing late payment section for a suspended unpaid installment', async () => {
    show({
        preview: reject('MANUAL_PAYMENT_OPEN_INSTALLMENT'),
        status: 'SUSPENDED',
        items: [{ ...installment, status: 'DECLARED_UNPAID' }]
    });
    const dialog = await open(title);
    expect(
        await dialog.findByRole('button', { name: 'Ir al registro de pago tardío' })
    ).toBeVisible();
    expect(posts()).toHaveLength(0);
});

it('only explains the rejection if neither alternative is available', async () => {
    show({
        preview: reject('MANUAL_PAYMENT_OPEN_INSTALLMENT'),
        status: 'SUSPENDED',
        items: [{ ...installment, status: 'REGISTERED' }]
    });
    const dialog = await open(title);
    expect(await dialog.findByRole('alert')).toHaveTextContent(
        'no se puede anotar como transferencia suelta'
    );
    expect(
        dialog.queryByRole('button', { name: /Registrar pago|registro de pago tardío/ })
    ).toBeNull();
    expect(posts()).toHaveLength(0);
});

it('hides the action from an inspect-only admin', async () => {
    show({ admin: true });
    expect(await screen.findByText('Esperando pago')).toBeVisible();
    expect(screen.queryByRole('button', { name: title })).toBeNull();
});
