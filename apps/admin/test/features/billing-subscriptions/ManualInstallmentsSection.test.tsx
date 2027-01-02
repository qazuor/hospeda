import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
    confirmation,
    INSTALLMENT,
    listReads,
    ok,
    open,
    PROOF,
    posts,
    previewIds,
    reject,
    SUBSCRIPTION,
    show
} from './manual-installment-fixture';

const title = 'Registrar pago';
const nextChargeAt = '2027-03-05T12:00:00Z';
const preview = { ...previewIds, effect: 'S29', nextChargeAt };

afterEach(() => {
    window.location.hash = '';
    vi.restoreAllMocks();
});

it.each([
    ['#pagos-manuales', 1],
    ['', 0]
])('with the anchor "%s" it scrolls to the section %i times', async (hash, times) => {
    const scrolled = vi.fn();
    // The test setup stubs it on `HTMLElement`, so that is the one to watch.
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
        this: HTMLElement
    ) {
        scrolled(this.id);
    });
    window.location.hash = hash;
    show({ preview });

    await screen.findByRole('button', { name: title });

    await waitFor(() =>
        expect(scrolled.mock.calls).toEqual(Array.from({ length: times }, () => ['pagos-manuales']))
    );
});

it.each([
    ['S29', 'la suscripción se activa'],
    ['S5', 'sale del período de gracia'],
    ['S19', 'no reactiva la suscripción'],
    ['NONE', 'sin cambiar el estado']
])('previews %s and the date without posting', async (effect, text) => {
    show({ preview: { ...preview, effect } });
    const dialog = await open(title);
    expect(await dialog.findByText(new RegExp(text))).toBeVisible();
    expect(dialog.getByText(/Próximo cobro:.*2027/)).toBeVisible();
    expect(posts()).toHaveLength(0);
    expect(document.body).not.toHaveTextContent(INSTALLMENT);
});

it('says whose subscription the payment belongs to', async () => {
    show({ preview });
    const dialog = await open(title);
    expect(dialog.getByText(/Ana Pérez · Plan Pro/)).toBeVisible();
});

it('shows Sin datos when the preview date is null', async () => {
    show({ preview: { ...preview, nextChargeAt: null } });
    const dialog = await open(title);
    expect(await dialog.findByText('Próximo cobro: Sin datos')).toBeVisible();
    expect(posts()).toHaveLength(0);
});

it('posts only once and sends proof only in the body', async () => {
    const { client, invalidations } = show({
        preview,
        post: () =>
            ok({
                outcome: 'REGISTERED',
                effect: 'S29',
                receiptId: INSTALLMENT,
                receiptNumber: 42,
                nextChargeAt
            })
    });
    const dialog = await open(title);
    fireEvent.change(await dialog.findByLabelText('Comprobante (opcional)'), {
        target: { value: ` ${PROOF} ` }
    });
    const confirm = await confirmation(dialog);
    act(() => {
        confirm.click();
        confirm.click();
    });
    expect(await dialog.findByText('Pago registrado.')).toBeVisible();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[0]).not.toContain(PROOF);
    expect(posts()[0]?.[1].body).toBe(JSON.stringify({ proofRef: PROOF }));
    expect(client.getMutationCache().getAll()[0]?.state.variables).toBeUndefined();
    expect(invalidations).toHaveBeenCalledWith({ queryKey: ['billing-insights'] });
    await waitFor(() => expect(listReads()).toHaveLength(2));
});

it.each([
    ['SUBSCRIPTION_NOT_FOUND', 'suscripción ya no está disponible'],
    ['MANUAL_PAYMENT_NOT_FOUND', 'No se encontró la cuota'],
    ['ADMINISTRATIVE_ACTION_FORBIDDEN', 'No tenés permiso'],
    ['MANUAL_PAYMENT_NOT_MANUAL', 'no se paga por transferencia'],
    ['MANUAL_PAYMENT_NOT_AWAITING', 'ya no está esperando'],
    ['MANUAL_PAYMENT_STATE_NOT_ALLOWED', 'estado de la suscripción no permite'],
    ['MANUAL_PAYMENT_CONDITION_FAILED', 'configuración de cobro'],
    ['MANUAL_PAYMENT_COVERAGE_CONFLICT', 'pago que cubre este período'],
    ['LOST_RACE', 'suscripción cambió'],
    ['RETAINED_PAYMENT_NOT_FOUND', 'debía quedar retenido']
])('shows the %s rejection, retaining the proof and rereading', async (reason, text) => {
    const { invalidations } = show({ preview, post: () => reject(reason) });
    const dialog = await open(title);
    const proof = await dialog.findByLabelText('Comprobante (opcional)');
    fireEvent.change(proof, { target: { value: PROOF } });
    fireEvent.click(await confirmation(dialog));
    const alert = await dialog.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(PROOF);
    expect(proof).toHaveValue(PROOF);
    await waitFor(() => expect(listReads()).toHaveLength(2));
    expect(invalidations).toHaveBeenCalledWith({
        queryKey: ['admin-billing-subscriptions', 'detail', SUBSCRIPTION]
    });
});

it.each([
    ['network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['malformed success', () => new Response('not JSON')],
    ['malformed error', () => new Response('not JSON', { status: 403 })]
] as const)('reports uncertainty after %s and does not allow repeating', async (_label, post) => {
    show({ preview, post });
    const dialog = await open(title);
    fireEvent.click(await confirmation(dialog));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
        'No sabemos si la operación se completó'
    );
    expect(dialog.queryByRole('button', { name: 'Confirmar' })).toBeNull();
    await waitFor(() => expect(listReads()).toHaveLength(2));
    const [close] = dialog.getAllByRole('button', { name: 'Cerrar' });
    fireEvent.click(close as HTMLElement);
    expect(await screen.findByRole('button', { name: title })).toBeDisabled();
    expect(posts()).toHaveLength(1);
});

it('shows the installments but no writes to an inspect-only admin', async () => {
    show({ admin: true });
    expect(await screen.findByText('Esperando pago')).toBeVisible();
    expect(screen.queryByRole('button', { name: title })).toBeNull();
});

it('does not read installments for card subscriptions', () => {
    show({ paymentMethod: 'CARD' });
    expect(screen.queryByText('Pagos manuales')).toBeNull();
    expect(listReads()).toHaveLength(0);
});
