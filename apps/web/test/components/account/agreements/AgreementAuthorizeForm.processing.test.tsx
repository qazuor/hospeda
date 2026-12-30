import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementAuthorizeForm } from '../../../../src/components/account/agreements/AgreementAuthorizeForm.client';
import { agreementEntry, agreementPayer } from '../../../lib/billing/agreed-plan-fixture';

const mocks = vi.hoisted(() => ({ authorize: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: mocks }));
vi.mock('@/lib/billing/use-remembered-payer-email', () => ({
    useRememberedPayerEmail: () => ({ rememberedEmail: null })
}));
beforeEach(() => {
    vi.useFakeTimers();
    mocks.authorize.mockReset();
});
afterEach(() => vi.useRealTimers());

function mount(pending = false) {
    const redirect = vi.fn();
    const entry = agreementEntry({
        payer: pending
            ? { ...agreementPayer('PENDING_AUTHORIZATION'), checkoutPending: true }
            : null
    });
    render(
        <AgreementAuthorizeForm
            entry={entry}
            locale="es"
            accountEmail="owner@mail.test"
            onAuthorized={redirect}
        />
    );
    return redirect;
}

describe('H3 account authorization processing state', () => {
    it.each([
        [
            'PREVIOUS_ATTEMPT_IN_PROGRESS',
            'Estamos procesando tu autorización anterior. Esperá un momento y volvé a consultar.',
            false
        ],
        [
            'PREVIOUS_ATTEMPT_CLOSING',
            'Estamos cerrando el intento anterior. Esperá un momento y volvé a consultar.',
            true
        ]
    ] as const)('AC-3.3 shows title, %s reason and a working explicit retry after the automatic retry', async (reason, message, pending) => {
        mocks.authorize.mockResolvedValue({ ok: false, error: { status: 409, reason } });
        const redirect = mount(pending);
        await act(async () => {
            fireEvent.click(
                screen.getByRole('button', {
                    name: pending ? 'Continuar en Mercado Pago' : 'Autorizar'
                })
            );
        });
        expect(mocks.authorize).toHaveBeenCalledTimes(1);
        await act(() => vi.advanceTimersByTimeAsync(2000));
        expect(mocks.authorize).toHaveBeenCalledTimes(2);
        const notice = within(screen.getByRole('alert'));
        expect(notice.getByText('Estamos procesando tu solicitud')).toBeTruthy();
        expect(notice.getByText(message)).toBeTruthy();
        const retry = screen.getByRole('button', {
            name: 'Volver a consultar'
        }) as HTMLButtonElement;
        expect(retry.disabled).toBe(false);
        expect(
            screen.queryByRole('button', { name: /^(Autorizar|Continuar en Mercado Pago)$/ })
        ).toBeNull();
        await act(() => vi.advanceTimersByTimeAsync(10000));
        expect(mocks.authorize).toHaveBeenCalledTimes(2);
        mocks.authorize.mockResolvedValue({ ok: true, data: { checkoutUrl: 'https://pay.test' } });
        await act(async () => {
            fireEvent.click(retry);
        });
        expect(mocks.authorize).toHaveBeenCalledTimes(3);
        expect(mocks.authorize.mock.calls[2][0]).toEqual(mocks.authorize.mock.calls[0][0]);
        expect(redirect).toHaveBeenCalledWith('https://pay.test');
    });

    it.each([
        undefined,
        '2'
    ])('AC-4.13 shows one processing notice and respects Retry-After=%s before retry', async (retryAfter) => {
        mocks.authorize.mockResolvedValue({ ok: false, error: { status: 429, retryAfter } });
        mount();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
        });
        expect(screen.getAllByText('Estamos procesando tu solicitud')).toHaveLength(1);
        expect(screen.getByRole('alert').textContent).toBe('Estamos procesando tu solicitud');
        const retry = screen.getByRole('button', {
            name: 'Volver a consultar'
        }) as HTMLButtonElement;
        expect(retry.disabled).toBe(retryAfter !== undefined);
        if (retryAfter) {
            await act(async () => {
                fireEvent.click(retry);
            });
            expect(mocks.authorize).toHaveBeenCalledTimes(1);
            await act(() => vi.advanceTimersByTimeAsync(1999));
            expect(retry.disabled).toBe(true);
            await act(() => vi.advanceTimersByTimeAsync(1));
        }
        expect(retry.disabled).toBe(false);
        await act(async () => {
            fireEvent.click(retry);
        });
        expect(mocks.authorize).toHaveBeenCalledTimes(2);
    });
});
