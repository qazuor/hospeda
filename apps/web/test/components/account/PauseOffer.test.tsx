import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PauseOffer } from '@/components/account/PauseOffer.client';

const id = '123e4567-e89b-42d3-a456-426614174000';
/** Flush the mocked fetch promise chain under fake timers. */
async function flushPromises(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}
const response = (data: unknown) => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data })
});
const courtesyPreview = {
    offered: true,
    months: { min: 1, max: 2 },
    expectedEndAtByMonths: {
        '1': '2026-12-05T03:00:00.000Z',
        '2': '2027-01-05T03:00:00.000Z'
    },
    quota: { pausesLeft: 2, monthsLeft: 2 },
    addons: { vertical: [], account: [] },
    courtesyForfeit: { endsAt: '2026-11-25T03:00:00.000Z' }
};
let fetchMock: ReturnType<typeof vi.fn>;

/** The page-reload delay `scheduleSubscriptionRefresh` uses by default. */
const RELOAD_DELAY_MS = 2500;

/**
 * Swallows the page-reload timer. A real 2.5 s timer started by a confirmed pause
 * outlives a short test file and fires after jsdom is torn down ("window is not
 * defined"), which vitest counts as a failed run. Tests that assert the reload install
 * their own fake timers, which replace this spy.
 */
const spyOnReloadTimer = () => {
    const realSetTimeout = window.setTimeout.bind(window);
    return vi
        .spyOn(window, 'setTimeout')
        .mockImplementation(((handler: TimerHandler, delay?: number, ...rest: unknown[]) =>
            delay === RELOAD_DELAY_MS
                ? 0
                : realSetTimeout(handler, delay, ...rest)) as typeof window.setTimeout);
};

beforeEach(() => {
    spyOnReloadTimer();
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST'
            ? response({
                  outcome: 'PAUSED',
                  pauseId: id,
                  expectedEndAt: '2027-01-05T03:00:00.000Z',
                  complements: { results: [] }
              })
            : response({
                  offered: true,
                  months: { min: 1, max: 2 },
                  expectedEndAtByMonths: {
                      '1': '2026-12-05T03:00:00.000Z',
                      '2': '2027-01-05T03:00:00.000Z'
                  },
                  quota: { pausesLeft: 2, monthsLeft: 2 },
                  addons: {
                      vertical: ['Galería'],
                      account: [
                          { name: 'Destacado', pauses: true },
                          { name: 'Cuenta', pauses: false }
                      ]
                  }
              })
    );
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('TEST:B8b:25 PauseOffer', () => {
    it.each([
        [
            'es',
            'Pausar suscripción',
            'el soporte VIP y el acceso a promociones VIP',
            'Tu ficha sale del sitio público'
        ],
        [
            'en',
            'Pause subscription',
            'VIP support and access to VIP promotions',
            'Your listing leaves the public site'
        ],
        [
            'pt',
            'Pausar assinatura',
            'o suporte VIP e o acesso a promoções VIP',
            'Seu anúncio sai do site público'
        ]
    ] as const)('uses the correct notice for each vertical in %s', async (locale, open, tourist, listing) => {
        for (const vertical of ['tourist', 'accommodation', 'venue', 'experience', 'partner']) {
            const view = render(
                <PauseOffer
                    subscriptionId={id}
                    locale={locale}
                    vertical={vertical}
                />
            );
            fireEvent.click(screen.getByRole('button', { name: open }));
            const panel = await screen.findByTestId('pause-confirmation');
            expect(panel).toHaveTextContent(vertical === 'tourist' ? tourist : listing);
            expect(panel).not.toHaveTextContent(vertical === 'tourist' ? listing : tourist);
            view.unmount();
        }
    });
    it.each([
        ['preview', 'pause-refusal'],
        ['act', 'pause-offer']
    ] as const)('HOS-3461 says on the %s that an agreed plan cannot be paused', async (step, testId) => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
            if (step === 'act' && init?.method === 'POST')
                return {
                    ok: false,
                    status: 409,
                    json: async () => ({
                        success: false,
                        error: {
                            code: 'ALREADY_EXISTS',
                            message: 'x',
                            reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE'
                        }
                    })
                };
            return response(
                step === 'act'
                    ? courtesyPreview
                    : { offered: false, reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE' }
            );
        });
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        if (step === 'act')
            fireEvent.click(await screen.findByTestId('pause-confirm-courtesy-forfeit'));
        await waitFor(() =>
            expect(screen.getByTestId(testId)).toHaveTextContent(
                'Los planes acordados no se pueden pausar. Si necesitás ayuda, escribinos.'
            )
        );
    });

    it('TEST:B9b:8 warns with the courtesy end date and confirms the forfeit with the selected months', async () => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? response({ outcome: 'PAUSED', expectedEndAt: '2027-01-05T03:00:00.000Z' })
                : response(courtesyPreview)
        );
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        expect(await screen.findByTestId('pause-courtesy-forfeit')).toHaveTextContent(
            'Tenés meses de regalo hasta el 25 de noviembre de 2026. Si pausás, perdés lo que queda y no vuelve.'
        );
        const panel = screen.getByTestId('pause-confirmation');
        fireEvent.change(screen.getByLabelText('Meses de pausa'), { target: { value: '2' } });
        expect(panel).toHaveTextContent(
            'tus meses de regalo terminan hoy y perdés el tiempo que quedaba'
        );
        expect(panel).toHaveTextContent('5 de enero de 2027');
        expect(
            [...screen.getByTestId('pause-offer').querySelectorAll('p')].map((line) =>
                line.textContent?.trim()
            )
        ).toEqual([
            'Tenés meses de regalo hasta el 25 de noviembre de 2026. Si pausás, perdés lo que queda y no vuelve.',
            'Al confirmar la pausa, tus meses de regalo terminan hoy y perdés el tiempo que quedaba.',
            'Si confirmás, tu suscripción queda pausada hasta el 5 de enero de 2027.',
            'Tu ficha sale del sitio público hoy y vuelve sola cuando reanudes, si el plan tiene lugar. Pausada, no se archiva ni se borra, y no te llegan avisos de retención. Al volver, esos plazos empiezan de cero.'
        ]);
        fireEvent.click(within(panel).getByRole('button', { name: 'Confirmar pausa' }));
        await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument());
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
            months: 2,
            courtesyForfeitConfirmed: true
        });
    });
    it('TEST:B9b:8 explains a stale 409 by its reason', async () => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? {
                      ok: false,
                      status: 409,
                      json: async () => ({
                          success: false,
                          error: {
                              code: 'CONFLICT',
                              reason: 'COURTESY_FORFEIT_NOT_CONFIRMED',
                              message: 'Conflict'
                          }
                      })
                  }
                : response(courtesyPreview)
        );
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        const panel = await screen.findByTestId('pause-confirmation');
        fireEvent.click(within(panel).getByRole('button', { name: 'Confirmar pausa' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Confirmá que perdés los meses de regalo que quedan antes de pausar.'
        );
    });
    it('shows the complete dated confirmation and posts the selected duration', async () => {
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        const panel = await screen.findByTestId('pause-confirmation');
        fireEvent.change(screen.getByLabelText('Meses de pausa'), { target: { value: '2' } });
        expect(
            within(panel).getByText(
                'Si confirmás, tu suscripción queda pausada hasta el 5 de enero de 2027.'
            )
        ).toBeInTheDocument();
        expect(
            within(panel).getByText(
                'Tu ficha sale del sitio público hoy y vuelve sola cuando reanudes, si el plan tiene lugar. Pausada, no se archiva ni se borra, y no te llegan avisos de retención. Al volver, esos plazos empiezan de cero.'
            )
        ).toBeInTheDocument();
        expect(
            within(panel).getByText(
                'Los addons recurrentes de esta vertical se pausan por los mismos meses y vuelven con el plan:'
            )
        ).toBeInTheDocument();
        expect(within(panel).getByText('Galería')).toBeInTheDocument();
        expect(
            within(panel).getByText(
                'Destacado se pausa porque no queda otra vertical compatible activa.'
            )
        ).toBeInTheDocument();
        expect(
            within(panel).getByText('Cuenta sigue activo porque queda otra vertical compatible.')
        ).toBeInTheDocument();
        expect(panel.textContent).toBe(
            'Información: Si confirmás, tu suscripción queda pausada hasta el 5 de enero de 2027.Tu ficha sale del sitio público hoy y vuelve sola cuando reanudes, si el plan tiene lugar. Pausada, no se archiva ni se borra, y no te llegan avisos de retención. Al volver, esos plazos empiezan de cero.Los addons recurrentes de esta vertical se pausan por los mismos meses y vuelven con el plan:GaleríaDestacado se pausa porque no queda otra vertical compatible activa.Cuenta sigue activo porque queda otra vertical compatible.Confirmar pausaVolver'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar pausa' }));
        await waitFor(() =>
            expect(screen.getByRole('status')).toHaveTextContent('5 de enero de 2027')
        );
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
            expect.stringContaining(`/billing-subscription/${id}/pause-preview`),
            expect.stringContaining(`/billing-subscription/${id}/pause`)
        ]);
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ months: 2 });
    });
    it('explains a courtesy refusal with its date and offers only the way back', async () => {
        fetchMock.mockResolvedValue(
            response({
                offered: false,
                reason: 'COURTESY_IN_FORCE',
                courtesyEndsAt: '2026-12-05T03:00:00.000Z'
            })
        );
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        expect(await screen.findByTestId('pause-refusal')).toHaveTextContent(
            'Tenés meses de regalo hasta el 5 de diciembre de 2026; mientras duren no podés pausar.'
        );
        expect(
            within(screen.getByTestId('pause-offer'))
                .getAllByRole('button')
                .filter((button) => !(button as HTMLButtonElement).disabled)
                .map((button) => button.textContent)
        ).toEqual(['Volver']);
        // P-132: the panel closes without pausing.
        fireEvent.click(screen.getByTestId('pause-back'));
        expect(screen.getByRole('button', { name: 'Pausar suscripción' })).toBeInTheDocument();
        expect(screen.queryByTestId('pause-refusal')).toBeNull();
    });
    it('names the forfeit instead of a plain pause while the free months last', async () => {
        fetchMock.mockResolvedValue(response(courtesyPreview));
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
                forfeitsCourtesy
            />
        );
        expect(screen.queryByRole('button', { name: 'Pausar suscripción' })).toBeNull();
        fireEvent.click(
            screen.getByRole('button', { name: 'Renunciar a los meses bonificados y pausar' })
        );
        expect(await screen.findByTestId('pause-courtesy-forfeit')).toHaveTextContent('perdés');
        expect(screen.getByTestId('pause-confirm-courtesy-forfeit')).toBeInTheDocument();
    });
    it('TEST:HOS-2303 hides the vertical addons heading when the preview lists no vertical addons', async () => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? response({
                      outcome: 'PAUSED',
                      expectedEndAt: '2027-01-05T03:00:00.000Z'
                  })
                : response(courtesyPreview)
        );
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        const panel = await screen.findByTestId('pause-confirmation');
        fireEvent.change(screen.getByLabelText('Meses de pausa'), { target: { value: '2' } });
        expect(
            within(panel).queryByText(
                'Los addons recurrentes de esta vertical se pausan por los mismos meses y vuelven con el plan:'
            )
        ).toBeNull();
    });
    it('TEST:HOS-2303 reloads the SSR card once 2500 ms after a confirmed pause', async () => {
        const reload = vi.fn();
        vi.stubGlobal('location', { reload });
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? response({
                      outcome: 'PAUSED',
                      expectedEndAt: '2027-01-05T03:00:00.000Z'
                  })
                : response(courtesyPreview)
        );
        vi.useFakeTimers();
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        await act(async () => {
            await flushPromises();
        });
        const panel = screen.getByTestId('pause-confirmation');
        fireEvent.click(within(panel).getByRole('button', { name: 'Confirmar pausa' }));
        await act(async () => {
            await flushPromises();
        });
        expect(screen.getByRole('status')).toBeInTheDocument();
        expect(reload).not.toHaveBeenCalled();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(reload).toHaveBeenCalledTimes(1);
    });
    it('TEST:HOS-2303 never schedules a reload when the pause fails', async () => {
        const reload = vi.fn();
        vi.stubGlobal('location', { reload });
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
            init?.method === 'POST'
                ? { ok: false, status: 500, json: async () => ({ success: false }) }
                : response(courtesyPreview)
        );
        vi.useFakeTimers();
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        await act(async () => {
            await flushPromises();
        });
        const panel = screen.getByTestId('pause-confirmation');
        fireEvent.click(within(panel).getByRole('button', { name: 'Confirmar pausa' }));
        await act(async () => {
            await flushPromises();
        });
        expect(screen.getByRole('alert')).toBeInTheDocument();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(reload).not.toHaveBeenCalled();
    });
    it('HOS-2599 marks its root expanded only once the panel opens and uses the kit Field and Select', async () => {
        render(
            <PauseOffer
                subscriptionId={id}
                locale="es"
            />
        );
        const root = screen.getByTestId('pause-offer');
        expect(root.querySelector('[data-expanded]')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Pausar suscripción' }));
        await screen.findByTestId('pause-confirmation');
        expect(root.querySelector('[data-expanded="true"]')).not.toBeNull();
        // The trigger keeps its spot in the action row while the panel is open.
        expect(screen.getByRole('button', { name: 'Pausar suscripción' })).toBeDisabled();
        const select = screen.getByLabelText('Meses de pausa');
        expect(select.tagName).toBe('SELECT');
        expect(select.id).toBe(`pause-months-${id}`);
        expect(root.querySelector(`label[for="${select.id}"]`)).not.toBeNull();
        expect(within(root).getByRole('status')).toHaveTextContent('Si confirmás');
    });
});
