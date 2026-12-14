/**
 * HOS-2728: a signup Mercado Pago refused to create is fixed in place on the Mi suscripcion card.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingAuthorizationActions } from '@/components/account/PendingAuthorizationActions.client';

const subscriptionId = '123e4567-e89b-42d3-a456-426614172728';
const billingOptionId = '123e4567-e89b-42d3-a456-426614170001';
let fetchMock: ReturnType<typeof vi.fn>;

const props = {
    subscriptionId,
    view: 'unavailable' as const,
    resumeHref: null,
    cancellable: true,
    whatsappHref: 'https://wa.me/5493442000000',
    deadline: null,
    planName: 'Silver',
    startAgainHref: '/es/suscriptores/',
    locale: 'es' as const
};

const emailRejection = {
    cause: 'PAYER_EMAIL_NOT_ACCEPTED' as const,
    payerEmail: 'wrong@example.test',
    billingOptionId
};

function startAnswer(body: unknown, status: number) {
    return { ok: status < 400, status, json: async () => body };
}

/** The JSON body of the n-th call to the signup route. */
function startBody(index = 0) {
    const calls = fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith('/billing/subscriptions')
    );
    return JSON.parse(String((calls[index]?.[1] as RequestInit).body));
}

/** The page-reload delay `scheduleSubscriptionRefresh` uses by default. */
const RELOAD_DELAY_MS = 2500;

/**
 * Swallows the page-reload timer the card schedules on mount. A real 2.5 s timer
 * outlives a short test file and fires after jsdom is torn down ("window is not
 * defined"), which vitest counts as a failed run.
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
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('TEST:2728:10 the card fixes a refused payer email in place', () => {
    it('names the refused email, offers a field, retry, cancel and WhatsApp as extra help', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={emailRejection}
            />
        );

        // Assert
        const notice = screen.getByTestId('my-subscription-pending-rejection');
        expect(notice.dataset.cause).toBe('PAYER_EMAIL_NOT_ACCEPTED');
        expect(notice.textContent).toContain('Mercado Pago no aceptó el email');
        expect(notice.textContent).toContain('wrong@example.test');
        expect(screen.getByTestId('my-subscription-pending-retry-email')).toHaveValue(
            'wrong@example.test'
        );
        expect(screen.getByTestId('my-subscription-pending-retry').textContent).toBe(
            'Probar de nuevo'
        );
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-support')).toBeTruthy();
        expect(screen.queryByTestId('my-subscription-pending-unavailable')).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('retries the same option with the typed email, so the API recreates the same row', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce(
            startAnswer(
                {
                    success: true,
                    data: {
                        subscriptionId,
                        authorizationId: 'pre-1',
                        checkoutUrl:
                            'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-1',
                        vertical: 'accommodation',
                        authorizationWindowEndsAt: '2026-12-09T10:00:00.000Z'
                    }
                },
                201
            )
        );
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={emailRejection}
            />
        );

        // Act
        fireEvent.change(screen.getByTestId('my-subscription-pending-retry-email'), {
            target: { value: 'mp-account@example.test' }
        });
        fireEvent.click(screen.getByTestId('my-subscription-pending-retry'));

        // Assert: one start, same option, typed email, and the button stays locked
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(startBody()).toEqual({ billingOptionId, payerEmail: 'mp-account@example.test' });
        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-pending-retry')).toBeDisabled()
        );
    });

    it('refuses an invalid email without calling the API', () => {
        // Arrange
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={emailRejection}
            />
        );

        // Act
        fireEvent.change(screen.getByTestId('my-subscription-pending-retry-email'), {
            target: { value: 'not-an-email' }
        });
        fireEvent.click(screen.getByTestId('my-subscription-pending-retry'));

        // Assert
        expect(screen.getByText('Escribí un email válido.')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('names the newly refused email when the retry bounces on the email again', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce(
            startAnswer(
                {
                    success: false,
                    error: {
                        code: 'VALIDATION_ERROR',
                        reason: 'PROVIDER_REJECTED',
                        message: 'x',
                        details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
                    }
                },
                422
            )
        );
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={emailRejection}
            />
        );

        // Act
        fireEvent.change(screen.getByTestId('my-subscription-pending-retry-email'), {
            target: { value: 'second@example.test' }
        });
        fireEvent.click(screen.getByTestId('my-subscription-pending-retry'));

        // Assert
        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-pending-rejection').textContent).toContain(
                'second@example.test'
            )
        );
        expect(screen.getByTestId('my-subscription-pending-retry')).not.toBeDisabled();
    });
});

describe('TEST:2728:11 the card retries or cancels any other refused creation', () => {
    const failedRejection = {
        cause: 'CREATION_FAILED' as const,
        payerEmail: 'payer@example.test',
        billingOptionId
    };

    it('offers retry with the declared email and cancel, without an email field', async () => {
        // Arrange
        fetchMock.mockResolvedValueOnce(
            startAnswer(
                {
                    success: false,
                    error: {
                        code: 'VALIDATION_ERROR',
                        reason: 'PROVIDER_REJECTED',
                        message: 'x',
                        details: { cause: 'CREATION_FAILED' }
                    }
                },
                422
            )
        );
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={failedRejection}
            />
        );
        expect(screen.getByTestId('my-subscription-pending-rejection').dataset.cause).toBe(
            'CREATION_FAILED'
        );
        expect(screen.queryByTestId('my-subscription-pending-retry-email')).toBeNull();
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();

        // Act
        fireEvent.click(screen.getByTestId('my-subscription-pending-retry'));

        // Assert: the declared email is reused, and a second refusal says so in place
        await waitFor(() =>
            expect(screen.getByTestId('my-subscription-pending-retry-error').textContent).toBe(
                'Mercado Pago no pudo crear el pago. Probá de nuevo; si vuelve a pasar, escribinos.'
            )
        );
        expect(startBody()).toEqual({ billingOptionId, payerEmail: 'payer@example.test' });
    });

    it('without cancellation (an ambiguous refusal) offers retry and WhatsApp, never cancel', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                cancellable={false}
                rejection={failedRejection}
            />
        );

        // Assert
        expect(screen.getByTestId('my-subscription-pending-retry')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-support')).toBeTruthy();
        expect(screen.queryByTestId('my-subscription-pending-cancel')).toBeNull();
        // The copy says to retry the same option or write on WhatsApp, and never to cancel.
        const notice = screen.getByTestId('my-subscription-pending-rejection');
        expect(notice.textContent).toContain(
            'Probá de nuevo con la misma opción. Si vuelve a pasar, escribinos por WhatsApp y lo resolvemos.'
        );
        expect(notice.textContent).not.toMatch(/cancel/i);
    });

    it('with cancellation, the failed copy offers cancelling this attempt', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={failedRejection}
            />
        );

        // Assert
        expect(screen.getByTestId('my-subscription-pending-rejection').textContent).toContain(
            'cancelá este intento'
        );
    });

    it('asks for an email when the refused attempt declared none', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                rejection={{ ...failedRejection, payerEmail: null }}
            />
        );

        // Assert
        expect(screen.getByTestId('my-subscription-pending-retry-email')).toHaveValue('');
    });
});
