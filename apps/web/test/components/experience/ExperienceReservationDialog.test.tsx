/**
 * The «Pedir lugar» island (HOS-1040): guest login prompt, signed-in request
 * form, its validation, the success state and a refusal.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceReservationDialog } from '@/components/experience/ExperienceReservationDialog.client';

const mockUser = vi.hoisted(() => ({ value: null as { id: string } | null }));
const request = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => ({ user: mockUser.value, isResolved: true })
}));
vi.mock('@/lib/api/experience-reservations', () => ({
    experienceReservationsApi: { request }
}));
vi.mock('@/components/venue/reservations/VenueReservationButton.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const SIGN_IN = '/es/auth/signin/?returnUrl=x';
let followed = false;

function renderDialog() {
    const link = document.createElement('a');
    link.href = SIGN_IN;
    link.dataset.departureReserve = 'dep-1';
    link.textContent = 'trigger';
    // jsdom does not navigate: record whether the link was left to the browser.
    link.addEventListener('click', (event) => {
        queueMicrotask(() => {
            followed = !event.defaultPrevented;
        });
    });
    document.body.appendChild(link);
    render(
        <ExperienceReservationDialog
            locale="es"
            departures={[{ id: 'dep-1', label: '1 de enero', remaining: 3 }]}
            signInHref={SIGN_IN}
        />
    );
    return link;
}

function fill(party: string) {
    fireEvent.change(screen.getByLabelText('Cantidad de lugares'), { target: { value: party } });
    fireEvent.change(screen.getByLabelText('Tu nombre'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Tu teléfono'), {
        target: { value: '+54 9 3442 123456' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar pedido' }));
}

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
    mockUser.value = { id: 'user-1' };
    followed = false;
    request.mockReset();
});

afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
});

describe('ExperienceReservationDialog', () => {
    it('leaves a guest on the sign-in link', async () => {
        mockUser.value = null;
        const link = renderDialog();

        fireEvent.click(link);
        await Promise.resolve();

        expect(followed).toBe(true);
        expect(screen.queryByRole('button', { name: 'Enviar pedido' })).not.toBeInTheDocument();
    });

    it('opens the form before an earlier document listener can navigate away', () => {
        // Astro's ClientRouter registers its bubble-phase click listener on
        // `document` before any island mounts, and navigates unless the event
        // is already defaultPrevented by then (staging smoke, HOS-1040).
        let routerNavigated = false;
        const router = (event: MouseEvent) => {
            routerNavigated = !event.defaultPrevented;
        };
        document.addEventListener('click', router);
        try {
            fireEvent.click(renderDialog());

            expect(routerNavigated).toBe(false);
            expect(screen.getByRole('button', { name: 'Enviar pedido' })).toBeInTheDocument();
        } finally {
            document.removeEventListener('click', router);
        }
    });

    it('lets an earlier document listener take a guest to sign in', () => {
        mockUser.value = null;
        let routerNavigated = false;
        const router = (event: MouseEvent) => {
            routerNavigated = !event.defaultPrevented;
        };
        document.addEventListener('click', router);
        try {
            fireEvent.click(renderDialog());

            expect(routerNavigated).toBe(true);
        } finally {
            document.removeEventListener('click', router);
        }
    });

    it('refuses more seats than are left without calling the API', () => {
        fireEvent.click(renderDialog());

        fill('4');

        expect(screen.getByRole('alert')).toHaveTextContent('Revisá la cantidad de lugares');
        expect(request).not.toHaveBeenCalled();
    });

    it('sends the request and says nothing is charged', async () => {
        request.mockResolvedValue({
            ok: true,
            data: { reservation: { shortCode: 'AB12', expiresAt: '2099-01-01T12:00:00Z' } }
        });
        fireEvent.click(renderDialog());

        fill('2');

        expect(await screen.findByText(/no se cobra nada\. Código AB12/)).toBeInTheDocument();
        expect(request).toHaveBeenCalledWith({
            body: {
                departureId: 'dep-1',
                partySize: 2,
                contactName: 'Ana',
                contactPhone: '+5493442123456'
            }
        });
    });

    it('explains a refusal by its reason', async () => {
        request.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'raw', reason: 'NO_AVAILABILITY' }
        });
        fireEvent.click(renderDialog());

        fill('2');

        await waitFor(() =>
            expect(screen.getByRole('alert')).toHaveTextContent('No quedan lugares suficientes')
        );
    });

    it('tells a rate-limited visitor the real wait, not «a few seconds»', async () => {
        request.mockResolvedValue({
            ok: false,
            error: {
                status: 429,
                message: 'raw',
                code: 'RATE_LIMIT_EXCEEDED',
                details: { retryAfter: 3414 }
            }
        });
        fireEvent.click(renderDialog());

        fill('2');

        await waitFor(() =>
            expect(screen.getByRole('alert')).toHaveTextContent(
                'Podés volver a pedir en 57 minutos'
            )
        );
    });
});
