import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanChangeCheckoutPending } from '@/components/account/PlanChangeCheckoutPending.client';

const successorId = '123e4567-e89b-42d3-a456-426614172344';
const checkoutUrl = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=p-2344';
let fetchMock: ReturnType<typeof vi.fn>;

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
    json: async () => ({ success: true, data: { subscriptionId: successorId, outcome } })
});

beforeEach(() => {
    vi.useRealTimers();
    fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            success: true,
            data: { subscriptionId: successorId, outcome: 'ABANDONED' }
        })
    }));
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('HOS-2344: PlanChangeCheckoutPending', () => {
    it('links to the same open checkout', () => {
        // Arrange + Act
        render(
            <PlanChangeCheckoutPending
                successorId={successorId}
                checkoutUrl={checkoutUrl}
                locale="es"
            />
        );

        // Assert
        const resume = screen.getByTestId('my-subscription-plan-change-resume');
        expect(resume.getAttribute('href')).toBe(checkoutUrl);
        expect(resume.textContent).toBe('Terminar el pago en Mercado Pago');
    });

    it('hides the resume link when there is no displayable checkout', () => {
        render(
            <PlanChangeCheckoutPending
                successorId={successorId}
                checkoutUrl={null}
                locale="es"
            />
        );

        expect(screen.queryByTestId('my-subscription-plan-change-resume')).toBeNull();
        expect(screen.getByTestId('my-subscription-plan-change-cancel')).toBeTruthy();
    });

    it('cancels the successor through S40 and confirms it', async () => {
        const timeout = spyOnReloadTimer();
        render(
            <PlanChangeCheckoutPending
                successorId={successorId}
                checkoutUrl={checkoutUrl}
                locale="es"
            />
        );

        fireEvent.click(screen.getByTestId('my-subscription-plan-change-cancel'));

        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-plan-change-cancelled').textContent).toBe(
                'Cancelamos el cambio de plan. Tu plan actual sigue igual.'
            )
        );
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toContain(`/billing/subscriptions/${successorId}/pending-attempt-cancellation`);
        expect(init.method).toBe('POST');
        expect(screen.queryByTestId('my-subscription-plan-change-resume')).toBeNull();
        expect(timeout).toHaveBeenCalled();
    });

    it('shows an error when S40 refuses', async () => {
        fetchMock.mockResolvedValueOnce({
            ok: false,
            status: 409,
            json: async () => ({
                success: false,
                error: { code: 'ALREADY_EXISTS', message: 'taken', reason: 'COMMITMENT_TAKEN' }
            })
        });
        render(
            <PlanChangeCheckoutPending
                successorId={successorId}
                checkoutUrl={checkoutUrl}
                locale="es"
            />
        );

        fireEvent.click(screen.getByTestId('my-subscription-plan-change-cancel'));

        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-plan-change-cancel-error')).toBeTruthy()
        );
        expect(screen.queryByTestId('my-subscription-plan-change-cancelled')).toBeNull();
    });
});

describe('HOS-4525: PlanChangeCheckoutPending asks Mercado Pago before resuming', () => {
    const clickResume = () => {
        render(
            <PlanChangeCheckoutPending
                successorId={successorId}
                checkoutUrl={checkoutUrl}
                locale="es"
            />
        );
        fireEvent.click(screen.getByTestId('my-subscription-plan-change-resume'));
    };

    it('goes to the checkout when it is still open', async () => {
        const assign = stubCheck(checkAnswer('OPEN'));
        clickResume();
        await waitFor(() => expect(assign).toHaveBeenCalledWith(checkoutUrl));
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toContain(`/billing/subscriptions/${successorId}/pending-attempt-check`);
        expect(init.method).toBe('POST');
    });

    it('does not offer the checkout again once Mercado Pago cancelled the attempt', async () => {
        const timeout = spyOnReloadTimer();
        const assign = stubCheck(checkAnswer('CLOSED'));
        clickResume();
        const notice = await screen.findByTestId('my-subscription-plan-change-closed');
        expect(notice.textContent).toContain('Podés probar de nuevo con otra tarjeta');
        expect(screen.queryByTestId('my-subscription-plan-change-resume')).toBeNull();
        expect(assign).not.toHaveBeenCalled();
        expect(timeout).toHaveBeenCalledWith(expect.any(Function), RELOAD_DELAY_MS);
    });

    it('says the payment is being processed when it is authorized', async () => {
        const assign = stubCheck(checkAnswer('PROCESSING'));
        clickResume();
        const notice = await screen.findByTestId('my-subscription-plan-change-processing');
        expect(notice.textContent).toContain('ya se está procesando');
        expect(assign).not.toHaveBeenCalled();
    });

    it('refreshes the page when the attempt was closed another way', async () => {
        const timeout = spyOnReloadTimer();
        const assign = stubCheck(checkAnswer('CHANGED'));
        clickResume();
        const notice = await screen.findByTestId('my-subscription-plan-change-changed');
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
        fireEvent.click(screen.getByTestId('my-subscription-plan-change-resume'));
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
        await waitFor(() => expect(assign).toHaveBeenCalledWith(checkoutUrl));
    });
});
