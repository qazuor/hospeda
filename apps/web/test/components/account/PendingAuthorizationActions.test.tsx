import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingAuthorizationActions } from '@/components/account/PendingAuthorizationActions.client';

const subscriptionId = '123e4567-e89b-42d3-a456-426614172714';
const resumeHref = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=p-2714';
let fetchMock: ReturnType<typeof vi.fn>;

const props = {
    subscriptionId,
    view: 'resumable' as const,
    resumeHref,
    cancellable: true,
    whatsappHref: 'https://wa.me/5493442000000',
    deadline: '2 de diciembre de 2026, 9:00 p. m.',
    planName: 'Silver',
    startAgainHref: '/es/suscriptores/',
    locale: 'es' as const
};

/** The page-reload delay `scheduleSubscriptionRefresh` uses by default. */
const RELOAD_DELAY_MS = 2500;

/**
 * Spies on `window.setTimeout` without scheduling the page reload. A real 2.5 s
 * reload timer outlives a short test file and fires after jsdom is torn down
 * ("window is not defined"), which vitest counts as a failed run.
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

/** Answers the provider check with `outcome`, and captures where the page goes. */
const stubCheck = (respond: () => Promise<unknown>) => {
    fetchMock.mockImplementation(respond);
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign, reload: vi.fn() });
    return assign;
};
const checkAnswer = (outcome: string) => async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { subscriptionId, outcome } })
});

beforeEach(() => {
    vi.useRealTimers();
    fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { subscriptionId, outcome: 'ABANDONED' } })
    }));
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('HOS-2714: PendingAuthorizationActions', () => {
    it('links to the stored attempt and shows the deadline', () => {
        // Act
        render(<PendingAuthorizationActions {...props} />);

        // Assert
        const resume = screen.getByTestId('my-subscription-pending-resume');
        expect(resume.getAttribute('href')).toBe(resumeHref);
        expect(resume.textContent).toBe('Terminar el pago en Mercado Pago');
        expect(screen.getByTestId('my-subscription-pending-deadline').textContent).toContain(
            '2 de diciembre de 2026, 9:00 p. m.'
        );
        expect(screen.getByTestId('my-subscription-pending-cancel').textContent).toBe(
            'Cancelar este intento'
        );
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not cancel until the person confirms', async () => {
        // Arrange
        render(<PendingAuthorizationActions {...props} />);

        // Act
        fireEvent.click(screen.getByTestId('my-subscription-pending-cancel'));

        // Assert: the dialog asks first and nothing was sent
        await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('cancels through the existing S40 route once confirmed, then says so', async () => {
        // Arrange
        const timeout = spyOnReloadTimer();
        render(<PendingAuthorizationActions {...props} />);
        fireEvent.click(screen.getByTestId('my-subscription-pending-cancel'));
        await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());

        // Act
        fireEvent.click(
            within(screen.getByRole('alertdialog')).getByRole('button', {
                name: 'Cancelar este intento'
            })
        );

        // Assert
        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-pending-cancelled').textContent).toBe(
                'Cancelamos este intento. No se te cobró nada.'
            )
        );
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toContain(
            `/billing/subscriptions/${subscriptionId}/pending-attempt-cancellation`
        );
        expect(init.method).toBe('POST');
        expect(timeout.mock.calls.some(([, delay]) => delay === RELOAD_DELAY_MS)).toBe(true);
    });

    it('keeps the attempt and the dialog open on an unexpected API failure', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce({
            ok: false,
            status: 500,
            json: async () => ({
                success: false,
                error: { code: 'INTERNAL_ERROR', message: 'boom' }
            })
        });
        render(<PendingAuthorizationActions {...props} />);
        fireEvent.click(screen.getByTestId('my-subscription-pending-cancel'));
        await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());

        // Act
        fireEvent.click(
            within(screen.getByRole('alertdialog')).getByRole('button', {
                name: 'Cancelar este intento'
            })
        );

        // Assert
        await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
        expect(screen.queryByTestId('my-subscription-pending-cancelled')).toBeNull();
        expect(screen.getByRole('alertdialog')).toBeTruthy();
    });

    it('explains an expired attempt, offers only cancel while the server allows it', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                view="expired"
                resumeHref={null}
                deadline={null}
            />
        );

        // Assert
        expect(screen.queryByTestId('my-subscription-pending-resume')).toBeNull();
        expect(screen.getByText('Este intento de pago venció')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
        expect(screen.queryByTestId('my-subscription-pending-support')).toBeNull();
    });

    it('offers the support line instead of cancel when the server says it is not cancellable', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                view="unavailable"
                cancellable={false}
                resumeHref={null}
                deadline={null}
            />
        );

        // Assert
        expect(screen.queryByTestId('my-subscription-pending-cancel')).toBeNull();
        expect(screen.queryByRole('alertdialog')).toBeNull();
        const support = screen.getByTestId('my-subscription-pending-support');
        expect(support.getAttribute('href')).toBe('https://wa.me/5493442000000');
    });

    it('asks to try again while the payment is being prepared, with no cancel', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                view="preparing"
                cancellable={false}
                resumeHref={null}
                deadline={null}
            />
        );

        // Assert
        expect(screen.getByTestId('my-subscription-pending-preparing').textContent).toContain(
            'Probá de nuevo en un minuto'
        );
        expect(screen.getByTestId('my-subscription-pending-reload')).toBeTruthy();
        expect(screen.queryByTestId('my-subscription-pending-cancel')).toBeNull();
        expect(screen.queryByTestId('my-subscription-pending-support')).toBeNull();
    });

    it('says the cancellable-but-linkless attempt can be cancelled, without a resume link', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                view="unavailable"
                resumeHref={null}
                deadline={null}
            />
        );

        // Assert
        expect(screen.queryByTestId('my-subscription-pending-resume')).toBeNull();
        expect(screen.getByTestId('my-subscription-pending-unavailable')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
    });

    it('offers starting again after cancelling an expired attempt, without reloading', async () => {
        // Arrange
        const timeout = spyOnReloadTimer();
        render(
            <PendingAuthorizationActions
                {...props}
                view="expired"
                resumeHref={null}
                deadline={null}
            />
        );
        fireEvent.click(screen.getByTestId('my-subscription-pending-cancel'));
        await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());

        // Act
        fireEvent.click(
            within(screen.getByRole('alertdialog')).getByRole('button', {
                name: 'Cancelar este intento'
            })
        );

        // Assert
        await waitFor(() =>
            expect(
                screen.getByTestId('my-subscription-pending-start-again').getAttribute('href')
            ).toBe('/es/suscriptores/')
        );
        expect(timeout.mock.calls.some(([, delay]) => delay === RELOAD_DELAY_MS)).toBe(false);
    });

    it('tells a payment already in progress apart from a generic failure', async () => {
        // Arrange: S40 answers 409 when the provider already moved
        fetchMock.mockResolvedValueOnce({
            ok: false,
            status: 409,
            json: async () => ({
                success: false,
                error: { code: 'ALREADY_EXISTS', message: 'taken', reason: 'COMMITMENT_TAKEN' }
            })
        });
        render(<PendingAuthorizationActions {...props} />);
        fireEvent.click(screen.getByTestId('my-subscription-pending-cancel'));
        await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());

        // Act
        fireEvent.click(
            within(screen.getByRole('alertdialog')).getByRole('button', {
                name: 'Cancelar este intento'
            })
        );

        // Assert
        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-pending-processing').textContent).toContain(
                'Tu pago ya se está procesando'
            )
        );
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });
});

describe('HOS-4525: PendingAuthorizationActions asks Mercado Pago before resuming', () => {
    const clickResume = () => {
        render(<PendingAuthorizationActions {...props} />);
        fireEvent.click(screen.getByTestId('my-subscription-pending-resume'));
    };

    it('goes to the checkout when it is still open', async () => {
        const assign = stubCheck(checkAnswer('OPEN'));
        clickResume();
        await waitFor(() => expect(assign).toHaveBeenCalledWith(resumeHref));
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toContain(`/billing/subscriptions/${subscriptionId}/pending-attempt-check`);
        expect(init.method).toBe('POST');
    });

    it('does not offer the checkout again once Mercado Pago cancelled the attempt', async () => {
        const timeout = spyOnReloadTimer();
        const assign = stubCheck(checkAnswer('CLOSED'));
        clickResume();
        const notice = await screen.findByTestId('my-subscription-pending-closed');
        expect(notice.textContent).toContain('Podés probar de nuevo con otra tarjeta');
        expect(screen.queryByTestId('my-subscription-pending-resume')).toBeNull();
        expect(assign).not.toHaveBeenCalled();
        expect(timeout).toHaveBeenCalledWith(expect.any(Function), RELOAD_DELAY_MS);
    });

    it('says the payment is being processed when it is authorized', async () => {
        const assign = stubCheck(checkAnswer('PROCESSING'));
        clickResume();
        const notice = await screen.findByTestId('my-subscription-pending-processing');
        expect(notice.textContent).toContain('ya se está procesando');
        expect(assign).not.toHaveBeenCalled();
    });

    it('refreshes the page when the attempt was closed another way', async () => {
        const timeout = spyOnReloadTimer();
        const assign = stubCheck(checkAnswer('CHANGED'));
        clickResume();
        const notice = await screen.findByTestId('my-subscription-pending-changed');
        expect(notice.textContent).toContain('ya cambió');
        expect(assign).not.toHaveBeenCalled();
        expect(timeout).toHaveBeenCalledWith(expect.any(Function), RELOAD_DELAY_MS);
    });

    it('asks once on a double click and never navigates after the person left', async () => {
        let answer: (value: unknown) => void = () => undefined;
        const assign = stubCheck(
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );
        clickResume();
        fireEvent.click(screen.getByTestId('my-subscription-pending-resume'));
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        cleanup();
        answer(await checkAnswer('OPEN')());
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(assign).not.toHaveBeenCalled();
    });

    it('goes to the checkout anyway when the check fails', async () => {
        const assign = stubCheck(async () => ({
            ok: false,
            status: 503,
            json: async () => ({
                success: false,
                error: { code: 'SERVICE_UNAVAILABLE', message: 'x', reason: 'PROVIDER_UNAVAILABLE' }
            })
        }));
        clickResume();
        await waitFor(() => expect(assign).toHaveBeenCalledWith(resumeHref));
    });
});
