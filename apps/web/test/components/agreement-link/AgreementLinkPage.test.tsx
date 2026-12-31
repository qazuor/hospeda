// @vitest-environment jsdom
/** HOS-3464: the signed agreement link page, one test per state the server can answer. */

import {
    type AgreementLinkResolveResponse,
    AgreementLinkResolveResponseSchema
} from '@repo/schemas';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementLinkPage } from '@/components/agreement-link/AgreementLinkPage.client';
import { apiClient } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiClient: { post: vi.fn() } }));
const post = vi.mocked(apiClient.post);

const TOKEN = 'a'.repeat(43);
const terms = {
    customerTradeName: 'Parador del Río',
    lines: [
        {
            vertical: 'accommodation',
            planName: 'Plan Parador',
            complements: [
                { slug: 'extra-photos', name: 'Fotos extra', quantity: 2 },
                { slug: 'seal', name: 'Sello destacado', quantity: 1 }
            ]
        }
    ],
    items: ['Sesión de fotos', 'Banner en el newsletter de julio'],
    amountMinor: 1_234_500,
    currency: 'ARS',
    cycle: 'monthly',
    linkExpiresAt: '2027-01-14T15:00:00.000Z'
} as const;

/** Answers in the real shape of `POST /resolve`: the closed schema rejects anything else. */
const answer = (body: Record<string, unknown>) => ({
    ok: true as const,
    data: AgreementLinkResolveResponseSchema.parse({
        ...terms,
        ...body
    }) as AgreementLinkResolveResponse
});
const failure = (status: number, extra: Record<string, string> = {}) => ({
    ok: false as const,
    error: { status, message: 'x', ...extra }
});

const NO_LONGER_VALID = 'Este enlace ya no está disponible. Contactá a Hospeda.';
const BLOCKED = 'Por ahora no se puede autorizar este acuerdo. Contactá a Hospeda.';

async function open(result: unknown, hash = `#t=${TOKEN}`) {
    post.mockResolvedValue(result as never);
    window.history.replaceState(null, '', `/es/acuerdo/${hash}`);
    const view = render(<AgreementLinkPage locale="es" />);
    await waitFor(() => expect(view.container.querySelector('[aria-busy="true"]')).toBeNull());
    return view;
}

beforeEach(() => post.mockReset());
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('AgreementLinkPage', () => {
    it('removes the fragment before calling, and sends the token only in the body', async () => {
        const seen: string[] = [];
        post.mockImplementation((async () => {
            seen.push(window.location.href);
            return answer({ state: 'AUTHORIZABLE' });
        }) as never);
        window.history.replaceState(null, '', `/es/acuerdo/#t=${TOKEN}`);

        render(<AgreementLinkPage locale="es" />);
        await screen.findByText('Parador del Río');

        expect(seen).toEqual([`${window.location.origin}/es/acuerdo/`]);
        expect(post).toHaveBeenCalledWith({
            path: '/api/v1/public/billing/agreement-links/resolve',
            body: { token: TOKEN }
        });
        expect(window.location.href).not.toContain(TOKEN);
        expect(document.body.innerHTML).not.toContain(TOKEN);
    });

    it.each([
        'AUTHORIZABLE',
        'CHECKOUT_PENDING'
    ] as const)('%s shows lines, complements by name, items, amount, cycle and link expiry', async (state) => {
        const { container } = await open(answer({ state }));

        expect(screen.getByText('Parador del Río')).toBeTruthy();
        expect(container.textContent).toContain('Plan Parador');
        expect(screen.getByText('Fotos extra × 2')).toBeTruthy();
        expect(screen.getByText('Sello destacado')).toBeTruthy();
        expect(container.textContent).not.toContain('extra-photos');
        expect(screen.getByText('Banner en el newsletter de julio')).toBeTruthy();
        expect(container.textContent).toContain('12.345,00');
        expect(container.textContent).toContain('Mensual');
        expect(container.textContent).toContain('Este enlace vence el 14 de enero de 2027.');
        // Authorizing belongs to A5.14: no dead control meanwhile.
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('BLOCKED shows the terms and the generic copy, with no button or field', async () => {
        const { container } = await open(answer({ state: 'BLOCKED' }));

        expect(screen.getByRole('status').textContent).toBe(BLOCKED);
        expect(screen.getByText('Parador del Río')).toBeTruthy();
        expect(container.textContent).not.toContain('vence');
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it.each([
        ['Transferí al alias HOSPEDA.COBROS\nAvisanos <b>después</b>', 'HOSPEDA.COBROS'],
        [null, 'Nuestro equipo te envía los datos para realizar el pago.']
    ])('MANUAL_PAYMENT_DUE shows how to pay (%s), no button or field', async (howToPay, text) => {
        const { container } = await open(
            answer({
                state: 'MANUAL_PAYMENT_DUE',
                dueAt: '2027-01-08T03:00:00.000Z',
                lastPayableDay: '2027-01-07',
                howToPay
            })
        );

        expect(container.textContent).toContain(text);
        expect(container.textContent).toContain('Último día para pagar: 7 de enero de 2027');
        expect(container.textContent).toContain('Pagá la primera cuota');
        expect(container.textContent).not.toContain('vence');
        expect(container.querySelector('b')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it.each([404, 410])('a %s shows only the generic dead-link copy', async (status) => {
        const { container } = await open(failure(status));

        expect(container.textContent).toBe(NO_LONGER_VALID);
    });

    it('a missing token is a dead link and calls nothing', async () => {
        const { container } = await open(answer({ state: 'AUTHORIZABLE' }), '');

        expect(container.textContent).toBe(NO_LONGER_VALID);
        expect(post).not.toHaveBeenCalled();
    });

    it.each([
        0, 408, 500, 502
    ])('a %s is "could not read", never a dead link, and retries with the same token', async (status) => {
        const { container } = await open(failure(status));

        expect(container.textContent).not.toContain('ya no está disponible');
        expect(screen.getByRole('alert').textContent).toContain('No pudimos consultar');
        post.mockResolvedValue(answer({ state: 'AUTHORIZABLE' }) as never);
        fireEvent.click(screen.getByRole('button', { name: 'Volver a consultar' }));

        expect(await screen.findByText('Parador del Río')).toBeTruthy();
        expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ body: { token: TOKEN } }));
    });

    it('an answer outside the closed schema is "could not read"', async () => {
        await open({ ok: true, data: { state: 'AUTHORIZABLE', email: 'a@b.com' } });

        expect(screen.getByRole('alert').textContent).toContain('No pudimos consultar');
    });

    it.each([
        ['30', 30_000],
        [undefined, 60_000]
    ])('a 429 (Retry-After %s) keeps retry disabled until it elapses', async (header, delay) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        await open(failure(429, header ? { retryAfter: header } : {}));
        const button = () => screen.getByRole('button') as HTMLButtonElement;

        expect(screen.getByRole('alert').textContent).toContain('procesando');
        expect(button().disabled).toBe(true);
        await act(() => vi.advanceTimersByTimeAsync(delay - 2000));
        expect(button().disabled).toBe(true);
        await act(() => vi.advanceTimersByTimeAsync(3000));
        expect(button().disabled).toBe(false);
    });

    it('takes a second link pasted over the page and removes it too', async () => {
        await open(answer({ state: 'AUTHORIZABLE' }));
        const other = 'b'.repeat(43);
        post.mockResolvedValue(failure(410) as never);

        window.history.replaceState(null, '', `/es/acuerdo/#t=${other}`);
        await act(async () => {
            window.dispatchEvent(new HashChangeEvent('hashchange'));
        });

        expect(await screen.findByText(NO_LONGER_VALID)).toBeTruthy();
        expect(window.location.hash).toBe('');
        expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ body: { token: other } }));
    });
});
