/**
 * @file VenueReservationGroupBirthday.test.tsx
 * @description The group and birthday controls of the booking island (HOS-2277/2278):
 * shown only when the venue offers them, the request body they produce, the local
 * birthday warnings, the hash that opens the form with the box checked, and that user
 * text is rendered as text.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueReservationButton } from '@/components/venue/reservations/VenueReservationButton.client';
import type { VenueBirthdayBenefitView } from '@/lib/venue-reservations/birthday-benefit';
import { arDateOf } from '@/lib/venue-reservations/reservation-view';

const mockUser = vi.hoisted(() => ({ value: null as { id: string } | null }));
const mockResolved = vi.hoisted(() => ({ value: true }));
const api = vi.hoisted(() => ({
    fetchReservationAvailability: vi.fn(),
    requestReservation: vi.fn()
}));

vi.mock('@/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => ({ user: mockUser.value, isResolved: mockResolved.value })
}));
vi.mock('@/lib/venue-reservations/reservations-api', () => api);
vi.mock('@/components/venue/reservations/VenueReservationButton.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const SIGN_IN = '/es/auth/signin/';
const NOW_PLUS_3 = new Date(Date.now() + 3 * 24 * 3_600_000);
const DAY = arDateOf({ instant: NOW_PLUS_3 });
const WEEKDAY = new Date(`${DAY}T00:00:00Z`).getUTCDay();
const OTHER_WEEKDAY = (WEEKDAY + 1) % 7;

const BENEFIT: VenueBirthdayBenefitView = {
    title: 'Torta gratis',
    description: 'Para quien cumple',
    minPartySize: 6,
    requiresId: true,
    validWeekdays: [WEEKDAY]
};

function renderIsland({
    groupEnabled = false,
    birthdayBenefit = null
}: {
    readonly groupEnabled?: boolean;
    readonly birthdayBenefit?: VenueBirthdayBenefitView | null;
} = {}) {
    return render(
        <VenueReservationButton
            venueId="venue-1"
            venueName="La Parrilla"
            locale="es"
            kinds={['TABLE']}
            signInHref={SIGN_IN}
            groupEnabled={groupEnabled}
            birthdayBenefit={birthdayBenefit}
        />
    );
}

function fillForm({ party = '4' } = {}) {
    fireEvent.change(screen.getByLabelText(/^Fecha/), { target: { value: DAY } });
    fireEvent.change(screen.getByLabelText(/^Hora de llegada/), { target: { value: '21:00' } });
    fireEvent.change(screen.getByLabelText(/^Personas/), { target: { value: party } });
    fireEvent.change(screen.getByLabelText(/^Teléfono de contacto/), {
        target: { value: '+54 9 3442 123456' }
    });
}

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Reservar' }));
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Enviar solicitud' }));

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
    mockUser.value = { id: 'user-1' };
    api.fetchReservationAvailability.mockReset();
    api.requestReservation.mockReset();
    api.fetchReservationAvailability.mockResolvedValue({
        ok: true,
        data: { date: DAY, available: true }
    });
    api.requestReservation.mockResolvedValue({
        ok: true,
        data: { reservation: { shortCode: 'ABC123' } }
    });
    window.location.hash = '';
});

afterEach(() => {
    cleanup();
    window.location.hash = '';
});

describe('group and birthday controls: what the form offers', () => {
    it('shows neither control when the venue offers neither', () => {
        renderIsland();
        open();
        expect(screen.queryByLabelText('Es un grupo')).toBeNull();
        expect(screen.queryByLabelText('Es mi cumpleaños')).toBeNull();
    });

    it('shows the group box only when groups are enabled, and the name only once ticked', () => {
        renderIsland({ groupEnabled: true });
        open();
        expect(screen.queryByLabelText(/^Nombre del grupo/)).toBeNull();
        fireEvent.click(screen.getByLabelText('Es un grupo'));
        expect(screen.getByLabelText(/^Nombre del grupo/)).toBeInTheDocument();
    });

    it('shows the birthday box only when the venue has a benefit', () => {
        renderIsland({ birthdayBenefit: BENEFIT });
        open();
        expect(screen.getByLabelText('Es mi cumpleaños')).not.toBeChecked();
        expect(screen.queryByLabelText('Es un grupo')).toBeNull();
    });
});

describe('group requests', () => {
    it('sends the trimmed group name with the request', async () => {
        renderIsland({ groupEnabled: true });
        open();
        fillForm({ party: '12' });
        fireEvent.click(screen.getByLabelText('Es un grupo'));
        fireEvent.change(screen.getByLabelText(/^Nombre del grupo/), {
            target: { value: '  Despedida de Sofi  ' }
        });
        submit();

        await waitFor(() => expect(api.requestReservation).toHaveBeenCalledTimes(1));
        const input = api.requestReservation.mock.calls[0]?.[0].input;
        expect(input.groupName).toBe('Despedida de Sofi');
        expect(input.isBirthday).toBeUndefined();
        expect(await screen.findByText(/compartir el link del grupo/)).toBeInTheDocument();
    });

    it('refuses a group of one person and a too-short name before calling the API', async () => {
        renderIsland({ groupEnabled: true });
        open();
        fillForm({ party: '1' });
        fireEvent.click(screen.getByLabelText('Es un grupo'));
        fireEvent.change(screen.getByLabelText(/^Nombre del grupo/), {
            target: { value: 'Sofi y los chicos' }
        });
        submit();
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Un grupo es de 2 personas o más.'
        );

        fillForm({ party: '4' });
        fireEvent.change(screen.getByLabelText(/^Nombre del grupo/), { target: { value: 'ab' } });
        submit();
        await waitFor(() =>
            expect(screen.getByRole('alert')).toHaveTextContent('entre 3 y 80 caracteres')
        );
        expect(api.requestReservation).not.toHaveBeenCalled();
    });

    it('does not send a group name when the venue does not offer groups', async () => {
        renderIsland({ groupEnabled: false });
        open();
        fillForm();
        submit();
        await waitFor(() => expect(api.requestReservation).toHaveBeenCalledTimes(1));
        expect(api.requestReservation.mock.calls[0]?.[0].input.groupName).toBeUndefined();
    });
});

describe('birthday requests', () => {
    it('sends isBirthday only when the box is ticked', async () => {
        renderIsland({ birthdayBenefit: BENEFIT });
        open();
        fillForm({ party: '6' });
        fireEvent.click(screen.getByLabelText('Es mi cumpleaños'));
        submit();

        await waitFor(() => expect(api.requestReservation).toHaveBeenCalledTimes(1));
        expect(api.requestReservation.mock.calls[0]?.[0].input.isBirthday).toBe(true);
    });

    it('warns locally about the minimum party and the weekday, without blocking', async () => {
        renderIsland({
            birthdayBenefit: { ...BENEFIT, validWeekdays: [OTHER_WEEKDAY] }
        });
        open();
        fillForm({ party: '3' });
        fireEvent.click(screen.getByLabelText('Es mi cumpleaños'));

        expect(screen.getByText(/Podés reservar igual/)).toBeInTheDocument();
        expect(screen.getByText(/no aplica ese día/)).toBeInTheDocument();
        submit();
        await waitFor(() => expect(api.requestReservation).toHaveBeenCalledTimes(1));
    });

    it('says the DNI is asked at the door when the benefit requires it', () => {
        renderIsland({ birthdayBenefit: BENEFIT });
        open();
        fireEvent.click(screen.getByLabelText('Es mi cumpleaños'));
        expect(screen.getByText(/DNI en la puerta/)).toBeInTheDocument();
    });

    it('opens with the birthday box already checked when the hash asks for it', async () => {
        window.location.hash = '#reservar-cumple';
        renderIsland({ birthdayBenefit: BENEFIT });

        await waitFor(() => expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled());
        expect(screen.getByLabelText('Es mi cumpleaños')).toBeChecked();
    });

    it('opens on a click of the birthday link even when the hash does not change', async () => {
        renderIsland({ birthdayBenefit: BENEFIT });
        const link = document.createElement('a');
        link.setAttribute('href', '#reservar-cumple');
        // Stops jsdom navigating, so no `hashchange` can be what opens the form.
        link.addEventListener('click', (event) => event.preventDefault());
        document.body.appendChild(link);

        fireEvent.click(link);

        await waitFor(() => expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled());
        expect(screen.getByLabelText('Es mi cumpleaños')).toBeChecked();
        link.remove();
    });

    it('ignores the hash for a venue without a benefit', () => {
        window.location.hash = '#reservar-cumple';
        renderIsland({ birthdayBenefit: null });
        expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
    });

    it('renders the venue text as text, never as markup', () => {
        const { container } = render(<div />);
        cleanup();
        renderIsland({
            birthdayBenefit: { ...BENEFIT, title: '<img src=x onerror=alert(1)>' }
        });
        open();
        fireEvent.click(screen.getByLabelText('Es mi cumpleaños'));
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
        expect(document.querySelector('img[src="x"]')).toBeNull();
        expect(container).toBeTruthy();
    });
});
