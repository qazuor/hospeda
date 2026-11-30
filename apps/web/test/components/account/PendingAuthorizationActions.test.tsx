import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingAuthorizationActions } from '@/components/account/PendingAuthorizationActions.client';

const subscriptionId = '123e4567-e89b-42d3-a456-426614172714';
const resumeHref = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=p-2714';
let fetchMock: ReturnType<typeof vi.fn>;

const props = {
    subscriptionId,
    view: 'resumable' as const,
    resumeHref,
    deadline: '2 de diciembre de 2026',
    planName: 'Silver',
    startAgainHref: '/es/suscriptores/',
    locale: 'es' as const
};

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
            '2 de diciembre de 2026'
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
        const timeout = vi.spyOn(window, 'setTimeout');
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
        expect(timeout).toHaveBeenCalled();
    });

    it('keeps the attempt and the dialog open when the API refuses', async () => {
        // Arrange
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
        await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
        expect(screen.queryByTestId('my-subscription-pending-cancelled')).toBeNull();
        expect(screen.getByRole('alertdialog')).toBeTruthy();
    });

    it('explains an expired attempt and offers to start again, with no resume link', () => {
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
        const again = screen.getByTestId('my-subscription-pending-start-again');
        expect(again.getAttribute('href')).toBe('/es/suscriptores/');
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
    });

    it('offers only cancelling when no link was stored', () => {
        // Act
        render(
            <PendingAuthorizationActions
                {...props}
                view="noLink"
                resumeHref={null}
                deadline={null}
            />
        );

        // Assert
        expect(screen.queryByTestId('my-subscription-pending-resume')).toBeNull();
        expect(screen.getByTestId('my-subscription-pending-no-link')).toBeTruthy();
        expect(screen.getByTestId('my-subscription-pending-cancel')).toBeTruthy();
    });
});
