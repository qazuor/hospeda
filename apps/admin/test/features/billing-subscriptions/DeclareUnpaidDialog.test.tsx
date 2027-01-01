import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import {
    confirmation,
    listReads,
    ok,
    open,
    posts,
    previewIds,
    reject,
    show
} from './manual-installment-fixture';

const title = 'Declarar impaga';
const preview = { ...previewIds, effect: 'S6' };

it.each([
    ['FAILED', 'no se pudo enviar el aviso'],
    ['NO_RECIPIENT', 'no había destinatario'],
    ['SENT', 'se envió el aviso']
])('warns before confirming and reports %s after a single bodyless POST', async (notice, text) => {
    show({ preview, post: () => ok({ outcome: 'SUSPENDED', notice }) });
    const dialog = await open(title);
    expect(await dialog.findByText(/La suscripción se suspende al confirmar/)).toBeVisible();
    expect(posts()).toHaveLength(0);
    const button = await confirmation(dialog);
    act(() => {
        button.click();
        button.click();
    });
    expect(await dialog.findByText(new RegExp(text))).toBeVisible();
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[1].body).toBeUndefined();
});

it.each([
    ['SUBSCRIPTION_NOT_FOUND', 'suscripción ya no está disponible'],
    ['MANUAL_PAYMENT_NOT_FOUND', 'No se encontró la cuota'],
    ['ADMINISTRATIVE_ACTION_FORBIDDEN', 'No tenés permiso'],
    ['MANUAL_PAYMENT_NOT_MANUAL', 'no se paga por transferencia'],
    ['MANUAL_PAYMENT_NOT_AWAITING', 'ya no está esperando'],
    ['MANUAL_PAYMENT_NOT_IN_GRACE', 'ya no está en período de gracia'],
    ['SUCCESSION_IN_PROGRESS', 'sucesión en curso'],
    ['RETAINED_PAYMENT', 'pago retenido pendiente'],
    ['LOST_RACE', 'suscripción cambió']
])('keeps confirmation open and rereads after %s', async (reason, text) => {
    show({ preview, post: () => reject(reason) });
    const dialog = await open(title);
    fireEvent.click(await confirmation(dialog));
    expect(await dialog.findByRole('alert')).toHaveTextContent(text);
    await waitFor(() => expect(listReads()).toHaveLength(2));
});

it.each([
    { admin: true },
    { status: 'ACTIVE' as const }
])('only allows declaring unpaid with permission and in grace (%j)', async (options) => {
    show(options);
    expect(await screen.findByText('Esperando pago')).toBeVisible();
    expect(screen.queryByRole('button', { name: title })).toBeNull();
});
