/**
 * @file WhatsAppAssistantSection.test.tsx
 * @description Tests for the WhatsApp assistant linking island (HOS-2185 T-055).
 * Renders with the real `es` translations so assertions read the visible copy.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
    createLinkCode: vi.fn(),
    getLinkStatus: vi.fn(),
    unlink: vi.fn()
}));

vi.mock('../../../src/lib/api/endpoints-protected-whatsapp-assistant', () => ({
    whatsappAssistantApi: api
}));

import { WhatsAppAssistantSection } from '../../../src/components/account/WhatsAppAssistantSection.client';
import {
    POLL_INTERVAL_MS,
    splitCountdown
} from '../../../src/components/account/WhatsAppAssistantSection.helpers';

const NOW = new Date('2026-12-05T12:00:00.000Z');
const MONTH_END = '2027-01-01T03:00:00.000Z';

/** A complete monthly usage payload (every contract field is required, HOS-2783). */
function monthlyUsage(count: number, limit: number) {
    const remaining = Math.max(0, limit - count);
    return {
        count,
        limit,
        remaining,
        period: { kind: 'calendar_month', endsAt: MONTH_END },
        terms: [
            {
                id: 'monthly',
                kind: 'monthly',
                limit,
                used: count,
                remaining,
                windowEndsAt: MONTH_END,
                sources: []
            }
        ]
    };
}

/** The usage payload without access. */
const NO_ACCESS_USAGE = { count: 0, limit: 0, remaining: 0, period: null, terms: [] };
const FIFTEEN_MIN_MS = 15 * 60 * 1000;

function statusData(overrides: Record<string, unknown> = {}) {
    return {
        linked: false,
        phoneMasked: null,
        linkedAt: null,
        hasAccess: true,
        addonAvailable: false,
        usage: monthlyUsage(3, 50),
        ...overrides
    };
}

const LINKED = statusData({
    linked: true,
    phoneMasked: '+54 ••• 3456',
    linkedAt: new Date('2026-11-20T10:00:00.000Z')
});

function ok<T>(data: T) {
    return { ok: true as const, data };
}

function fail(kind: string, status = 500) {
    return { ok: false as const, kind, error: { status, message: 'x', code: 'X' } };
}

function codeData(overrides: Record<string, unknown> = {}) {
    return {
        code: 'HOS-ABCD-2345',
        expiresAt: new Date(NOW.getTime() + FIFTEEN_MIN_MS),
        waMeUrl: 'https://wa.me/5493442000000?text=HOS-ABCD-2345',
        ...overrides
    };
}

async function renderSection() {
    render(<WhatsAppAssistantSection locale="es" />);
    await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
    });
}

async function advance(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}

async function clickLink() {
    fireEvent.click(screen.getByRole('button', { name: 'Vincular WhatsApp' }));
    await advance(0);
}

describe('splitCountdown', () => {
    it('pads seconds and clamps negatives to zero', () => {
        expect(splitCountdown({ remainingMs: 14 * 60_000 + 5_000 })).toEqual({
            minutes: '14',
            seconds: '05'
        });
        expect(splitCountdown({ remainingMs: -5 })).toEqual({ minutes: '0', seconds: '00' });
    });
});

describe('WhatsAppAssistantSection', () => {
    beforeEach(() => {
        vi.useFakeTimers({
            toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date']
        });
        vi.setSystemTime(NOW);
        api.createLinkCode.mockReset();
        api.getLinkStatus.mockReset();
        api.unlink.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows a loading state, then the unlinked state with usage', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        render(<WhatsAppAssistantSection locale="es" />);
        expect(screen.getByText('Cargando el estado de tu WhatsApp...')).toBeTruthy();
        await advance(0);
        expect(screen.getByText('Todavía no vinculaste ningún número de WhatsApp.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Vincular WhatsApp' })).toBeTruthy();
        expect(screen.getByText('3 de 50 interacciones este mes')).toBeTruthy();
    });

    it('renders nothing when the feature flag is off', async () => {
        api.getLinkStatus.mockResolvedValue(fail('disabled', 404));
        const { container } = render(<WhatsAppAssistantSection locale="es" />);
        await advance(0);
        expect(container.textContent).toBe('');
    });

    it('shows an error with retry when the status cannot be loaded', async () => {
        api.getLinkStatus.mockResolvedValueOnce(fail('error'));
        await renderSection();
        expect(screen.getByText(/No pudimos cargar el estado de tu WhatsApp/)).toBeTruthy();
        api.getLinkStatus.mockResolvedValueOnce(ok(statusData()));
        fireEvent.click(screen.getByRole('button', { name: /Reintentar/ }));
        await advance(0);
        expect(screen.getByRole('button', { name: 'Vincular WhatsApp' })).toBeTruthy();
    });

    it('shows the code, the wa.me button and the countdown after "Vincular"', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(ok(codeData()));
        await renderSection();
        await clickLink();

        expect(screen.getByDisplayValue('HOS-ABCD-2345')).toBeTruthy();
        const open = screen.getByRole('link', { name: /Abrir WhatsApp con el código/ });
        expect(open.getAttribute('href')).toBe('https://wa.me/5493442000000?text=HOS-ABCD-2345');
        expect(screen.getByText('Vence en 15:00')).toBeTruthy();

        await advance(5_000);
        expect(screen.getByText('Vence en 14:55')).toBeTruthy();
    });

    describe('copy button (HOS-2958)', () => {
        const writeText = vi.fn();

        beforeEach(() => {
            writeText.mockReset();
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText },
                configurable: true
            });
        });

        it('copies the code and confirms with «Copiado» in the live region', async () => {
            writeText.mockResolvedValue(undefined);
            api.getLinkStatus.mockResolvedValue(ok(statusData()));
            api.createLinkCode.mockResolvedValue(ok(codeData()));
            await renderSection();
            await clickLink();

            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: /Copiar/ }));
            });

            expect(writeText).toHaveBeenCalledTimes(1);
            expect(writeText).toHaveBeenCalledWith('HOS-ABCD-2345');
            const confirmation = screen.getByText(/Copiado/);
            expect(confirmation.getAttribute('aria-live')).toBe('polite');
        });

        it('shows the manual-copy fallback and does not throw when the clipboard fails', async () => {
            writeText.mockRejectedValue(new Error('denied'));
            api.getLinkStatus.mockResolvedValue(ok(statusData()));
            api.createLinkCode.mockResolvedValue(ok(codeData()));
            await renderSection();
            await clickLink();

            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: /Copiar/ }));
            });

            expect(screen.getByText(/No pudimos copiar/)).toBeTruthy();
            expect(screen.queryByText(/Copiado/)).toBeNull();
        });

        it('does not throw when the clipboard API is unavailable', async () => {
            Object.defineProperty(navigator, 'clipboard', {
                value: undefined,
                configurable: true
            });
            api.getLinkStatus.mockResolvedValue(ok(statusData()));
            api.createLinkCode.mockResolvedValue(ok(codeData()));
            await renderSection();
            await clickLink();

            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: /Copiar/ }));
            });

            expect(screen.getByText(/No pudimos copiar/)).toBeTruthy();
        });
    });

    describe("Hospeda's assistant number (HOS-3236)", () => {
        const PHONE = '+54 9 343 543-1234';

        it('shows the number with a copy button next to the code while linking', async () => {
            api.getLinkStatus.mockResolvedValue(ok(statusData({ assistantPhone: PHONE })));
            api.createLinkCode.mockResolvedValue(ok(codeData({ assistantPhone: PHONE })));
            await renderSection();
            await clickLink();

            const field = screen.getByLabelText('Número del asistente de Hospeda');
            expect((field as HTMLInputElement).value).toBe(PHONE);
            expect(screen.getByText('Mandale el código a este número.')).toBeTruthy();
            expect(screen.getAllByRole('button', { name: /Copiar/ })).toHaveLength(2);
        });

        it('falls back to the number of the status when the code response lacks it', async () => {
            api.getLinkStatus.mockResolvedValue(ok(statusData({ assistantPhone: PHONE })));
            api.createLinkCode.mockResolvedValue(ok(codeData({ assistantPhone: null })));
            await renderSection();
            await clickLink();

            expect(screen.getByDisplayValue(PHONE)).toBeTruthy();
        });

        it('shows the number once linked so the owner can find the chat again', async () => {
            api.getLinkStatus.mockResolvedValue(ok({ ...LINKED, assistantPhone: PHONE }));
            await renderSection();

            expect(screen.getByDisplayValue(PHONE)).toBeTruthy();
            expect(
                screen.getByText(`Escribile al asistente al ${PHONE} desde tu WhatsApp vinculado.`)
            ).toBeTruthy();
        });

        it('renders nothing extra when the number is not configured', async () => {
            api.getLinkStatus.mockResolvedValue(ok({ ...LINKED, assistantPhone: null }));
            await renderSection();

            expect(screen.queryByLabelText('Número del asistente de Hospeda')).toBeNull();
            expect(screen.queryByText(/Escribile al asistente/)).toBeNull();
            expect(screen.queryByRole('button', { name: /Copiar/ })).toBeNull();
        });

        it('renders nothing extra while linking when the number is not configured', async () => {
            api.getLinkStatus.mockResolvedValue(ok(statusData({ assistantPhone: null })));
            api.createLinkCode.mockResolvedValue(ok(codeData({ assistantPhone: null })));
            await renderSection();
            await clickLink();

            expect(screen.getByDisplayValue('HOS-ABCD-2345')).toBeTruthy();
            expect(screen.queryByLabelText('Número del asistente de Hospeda')).toBeNull();
            expect(screen.getAllByRole('button', { name: /Copiar/ })).toHaveLength(1);
        });
    });

    it('shows the code without the button when there is no wa.me link', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(ok(codeData({ waMeUrl: null })));
        await renderSection();
        await clickLink();

        expect(screen.getByDisplayValue('HOS-ABCD-2345')).toBeTruthy();
        expect(screen.queryByRole('link', { name: /Abrir WhatsApp/ })).toBeNull();
        expect(screen.getByText(/^Mandá este código por WhatsApp/)).toBeTruthy();
        expect(screen.queryByText(/^O mandá este código/)).toBeNull();
    });

    it('puts the wa.me button before the code and offers the code as the alternative', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(ok(codeData()));
        await renderSection();
        await clickLink();

        const open = screen.getByRole('link', { name: /Abrir WhatsApp con el código/ });
        const alternative = screen.getByText(/^O mandá este código por WhatsApp a este número/);
        const code = screen.getByDisplayValue('HOS-ABCD-2345');

        expect(
            open.compareDocumentPosition(alternative) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            alternative.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(screen.queryByText(/^Mandá este código por WhatsApp/)).toBeNull();
    });

    it('offers a new code when the countdown reaches zero, and stops polling', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(ok(codeData()));
        await renderSection();
        await clickLink();

        await advance(FIFTEEN_MIN_MS + 1_000);
        expect(screen.getByText('El código venció. Generá uno nuevo.')).toBeTruthy();
        expect(screen.queryByDisplayValue('HOS-ABCD-2345')).toBeNull();

        const callsAtExpiry = api.getLinkStatus.mock.calls.length;
        await advance(60_000);
        expect(api.getLinkStatus.mock.calls.length).toBe(callsAtExpiry);

        api.createLinkCode.mockResolvedValue(
            ok(
                codeData({
                    code: 'HOS-ZZZZ-9999',
                    expiresAt: new Date(Date.now() + FIFTEEN_MIN_MS)
                })
            )
        );
        fireEvent.click(screen.getByRole('button', { name: 'Generar otro código' }));
        await advance(0);
        expect(screen.getByDisplayValue('HOS-ZZZZ-9999')).toBeTruthy();
    });

    it('polls the status while the code is pending and flips to linked', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(ok(codeData()));
        await renderSection();
        await clickLink();
        const afterCreate = api.getLinkStatus.mock.calls.length;

        await advance(POLL_INTERVAL_MS);
        expect(api.getLinkStatus.mock.calls.length).toBe(afterCreate + 1);

        api.getLinkStatus.mockResolvedValue(ok(LINKED));
        await advance(POLL_INTERVAL_MS);
        expect(screen.getByText('Vinculado al número +54 ••• 3456')).toBeTruthy();
        expect(screen.getByText('¡Listo! Tu WhatsApp quedó vinculado.')).toBeTruthy();
        expect(screen.queryByDisplayValue('HOS-ABCD-2345')).toBeNull();

        const callsAtLink = api.getLinkStatus.mock.calls.length;
        await advance(POLL_INTERVAL_MS * 3);
        expect(api.getLinkStatus.mock.calls.length).toBe(callsAtLink);
    });

    it('stops polling when the island unmounts', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(ok(codeData()));
        const view = render(<WhatsAppAssistantSection locale="es" />);
        await advance(0);
        await clickLink();
        view.unmount();
        const calls = api.getLinkStatus.mock.calls.length;
        await advance(POLL_INTERVAL_MS * 3);
        expect(api.getLinkStatus.mock.calls.length).toBe(calls);
    });

    it('does not poll when there is no pending code', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        await renderSection();
        const calls = api.getLinkStatus.mock.calls.length;
        await advance(POLL_INTERVAL_MS * 3);
        expect(api.getLinkStatus.mock.calls.length).toBe(calls);
    });

    it('shows an error when the code cannot be created', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.createLinkCode.mockResolvedValue(fail('error'));
        await renderSection();
        await clickLink();
        expect(screen.getByText('No pudimos generar el código. Probá de nuevo.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Vincular WhatsApp' })).toBeTruthy();
    });

    it('shows the linked state with the masked phone, date and usage', async () => {
        api.getLinkStatus.mockResolvedValue(
            ok({
                ...LINKED,
                usage: {
                    count: 7,
                    limit: 'unlimited',
                    remaining: 'unlimited',
                    period: null,
                    terms: []
                }
            })
        );
        await renderSection();
        expect(screen.getByText('Vinculado al número +54 ••• 3456')).toBeTruthy();
        expect(screen.getByText(/Vinculado desde el/)).toBeTruthy();
        expect(screen.getByText('Interacciones ilimitadas')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Vincular WhatsApp' })).toBeNull();
    });

    it('asks for confirmation, then unlinks and returns to the unlinked state', async () => {
        api.getLinkStatus.mockResolvedValueOnce(ok(LINKED));
        api.getLinkStatus.mockResolvedValue(ok(statusData()));
        api.unlink.mockResolvedValue(ok(undefined));
        await renderSection();

        fireEvent.click(screen.getByRole('button', { name: 'Desvincular' }));
        await advance(0);
        expect(api.unlink).not.toHaveBeenCalled();
        expect(screen.getByText('¿Desvincular tu WhatsApp?')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Sí, desvincular' }));
        await advance(0);
        expect(api.unlink).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Todavía no vinculaste ningún número de WhatsApp.')).toBeTruthy();
        expect(screen.getByText('Desvinculamos tu WhatsApp.')).toBeTruthy();
        await advance(0);
        expect(document.activeElement).toBe(
            screen.getByRole('button', { name: 'Vincular WhatsApp' })
        );
    });

    it('re-reads the usage after unlinking so the count is not stale (HOS-2916)', async () => {
        const stale = statusData({
            linked: true,
            phoneMasked: '+54 ••• 3456',
            usage: monthlyUsage(40, 50)
        });
        api.getLinkStatus.mockResolvedValueOnce(ok(stale));
        api.unlink.mockResolvedValue(ok(undefined));
        api.getLinkStatus.mockResolvedValueOnce(ok(statusData({ usage: monthlyUsage(41, 50) })));
        await renderSection();
        expect(screen.getByText('40 de 50 interacciones este mes')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Desvincular' }));
        await advance(0);
        fireEvent.click(screen.getByRole('button', { name: 'Sí, desvincular' }));
        await advance(0);

        expect(api.getLinkStatus).toHaveBeenCalledTimes(2);
        expect(screen.getByText('41 de 50 interacciones este mes')).toBeTruthy();
        expect(screen.queryByText('40 de 50 interacciones este mes')).toBeNull();
    });

    it('does not unlink when the confirmation is cancelled', async () => {
        api.getLinkStatus.mockResolvedValue(ok(LINKED));
        await renderSection();
        fireEvent.click(screen.getByRole('button', { name: 'Desvincular' }));
        await advance(0);
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        await advance(0);
        expect(api.unlink).not.toHaveBeenCalled();
        expect(screen.getByText('Vinculado al número +54 ••• 3456')).toBeTruthy();
    });

    it('keeps the linked state and shows an error when unlinking fails', async () => {
        api.getLinkStatus.mockResolvedValue(ok(LINKED));
        api.unlink.mockResolvedValue(fail('error'));
        await renderSection();
        fireEvent.click(screen.getByRole('button', { name: 'Desvincular' }));
        await advance(0);
        fireEvent.click(screen.getByRole('button', { name: 'Sí, desvincular' }));
        await advance(0);
        expect(
            screen.getByText('No pudimos desvincular tu WhatsApp. Probá de nuevo.')
        ).toBeTruthy();
        expect(screen.getByText('Vinculado al número +54 ••• 3456')).toBeTruthy();
    });

    it('shows the add-on message and no "Vincular" without access', async () => {
        api.getLinkStatus.mockResolvedValue(
            ok(
                statusData({
                    hasAccess: false,
                    addonAvailable: true,
                    usage: NO_ACCESS_USAGE
                })
            )
        );
        await renderSection();
        expect(screen.getByText('Tu plan no incluye el asistente por WhatsApp')).toBeTruthy();
        // HOS-3253: the link opens the add-on store with the WhatsApp enabler preselected.
        expect(screen.getByRole('link', { name: 'Ver el complemento' }).getAttribute('href')).toBe(
            '/es/mi-cuenta/complementos/?product=whatsapp-assistant-access'
        );
        expect(screen.queryByRole('button', { name: 'Vincular WhatsApp' })).toBeNull();
    });

    it('shows the upgrade message without the add-on link when no add-on exists', async () => {
        api.getLinkStatus.mockResolvedValue(
            ok(
                statusData({
                    hasAccess: false,
                    addonAvailable: false,
                    usage: NO_ACCESS_USAGE
                })
            )
        );
        await renderSection();
        expect(screen.getByText('Tu plan no incluye el asistente por WhatsApp')).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Ver el complemento' })).toBeNull();
    });

    it('warns at 80% of the limit and when it is reached', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData({ usage: monthlyUsage(40, 50) })));
        await renderSection();
        expect(screen.getByText('Ya usaste el 80% de tus interacciones de este mes.')).toBeTruthy();
        expect(screen.queryByText('Llegaste al límite de interacciones de este mes.')).toBeNull();
    });

    it('says the limit is reached when usage equals it', async () => {
        api.getLinkStatus.mockResolvedValue(ok(statusData({ usage: monthlyUsage(50, 50) })));
        await renderSection();
        expect(screen.getByText('Llegaste al límite de interacciones de este mes.')).toBeTruthy();
        expect(screen.queryByText('Ya usaste el 80% de tus interacciones de este mes.')).toBeNull();
    });
});
