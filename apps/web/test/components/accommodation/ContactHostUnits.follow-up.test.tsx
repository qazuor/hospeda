/**
 * HOS-55 (US-10): a message that joins an existing conversation. The server keeps the units, dates
 * and people of the first inquiry, so the new ones have to reach the host in the text, and the
 * visitor has to see them before sending.
 */

import { CreateConversationAuthSchema } from '@repo/schemas';
import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingContactPanel } from '@/components/listing/contact/ListingContactPanel.client';
import { props } from '../listing/listing-contact-panel-fixture';
import {
    CORAL_TEXT,
    choose,
    DORM,
    messageOf,
    openWith,
    type Panel,
    respond,
    send,
    setGuests,
    TWO_CORAL,
    units,
    write
} from './contact-host-units-fixture';

const { session, conversation } = vi.hoisted(() => ({
    session: { user: null as { id: string; name: string } | null },
    conversation: { conversationId: null as string | null }
}));
vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-account-permissions', () => ({ useAccountPermissions: () => session }));
vi.mock('@/hooks/use-listing-whatsapp', () => ({
    useListingWhatsapp: () => ({ status: 'guest' })
}));
vi.mock('@/store/accommodation-conversation-store', () => ({
    useAccommodationConversation: () => conversation
}));

const ADDITION = /Vamos a sumar al final/;
const OUTDATED = /Cambiaste lo que elegiste/;
const GENERATED = `Hola, somos 8. Quiero consultar por ${CORAL_TEXT}. ¿Tienen lugar?`;

function openCoral() {
    render(
        <ListingContactPanel
            {...props}
            units={units}
        />
    );
    return openWith({ guests: 8, items: TWO_CORAL });
}
const setDate = (panel: Panel, label: RegExp, value: string) =>
    fireEvent.change(panel.getByLabelText(label), { target: { value } });
/** Keeps the panel as it is after sending, to send again. */
const sent = async (panel: Panel) => (await send(panel, respond(500, {})))?.message;

beforeEach(() => {
    session.user = { id: 'u', name: 'Ana' };
    conversation.conversationId = 'thread-1';
});
afterEach(() => vi.unstubAllGlobals());

describe('a message that joins a conversation with a complex', () => {
    it('adds what is chosen to a text that replaced the generated one', async () => {
        const panel = openCoral();
        setDate(panel, /^Llegada/, '2027-01-10');
        setDate(panel, /^Salida/, '2027-01-14');
        write(panel, '¿Aceptan mascotas? ');

        const addition = `${CORAL_TEXT}, 8 personas, del 10/1 al 14/1.`;
        expect(panel.getByText(ADDITION)).toHaveTextContent(`Vamos a sumar al final: ${addition}`);
        expect(messageOf(panel)).toHaveAccessibleDescription(ADDITION);
        expect(messageOf(panel)).toHaveValue('¿Aceptan mascotas? ');
        expect(await sent(panel)).toBe(`¿Aceptan mascotas?\n\n${addition}`);
    });

    it('follows what is chosen, and is the only notice about it', async () => {
        const panel = openCoral();
        write(panel, '¿Aceptan mascotas?');

        choose(panel, DORM);
        setGuests(panel, '150');

        expect(panel.queryByText(OUTDATED)).toBeNull();
        const addition = '100 camas en "Dormi mixto", 150 personas.';
        expect(panel.getByText(ADDITION)).toHaveTextContent(addition);
        expect(await sent(panel)).toBe(`¿Aceptan mascotas?\n\n${addition}`);
    });

    it('leaves out a date that is not valid', async () => {
        const panel = openCoral();
        setDate(panel, /^Llegada/, '2027-01-14');
        setDate(panel, /^Salida/, '2027-01-10');
        write(panel, 'Hola');

        expect(await sent(panel)).toBe(`Hola\n\n${CORAL_TEXT}, 8 personas, a partir del 14/1.`);
    });

    it('adds nothing to the generated message, untouched or with something else', async () => {
        const panel = openCoral();
        expect(panel.queryByText(ADDITION)).toBeNull();
        expect(await sent(panel)).toBe(GENERATED);

        write(panel, `Buenas. ${GENERATED} ¿Aceptan mascotas?`);
        expect(panel.queryByText(ADDITION)).toBeNull();
        expect(await sent(panel)).toBe(`Buenas. ${GENERATED} ¿Aceptan mascotas?`);

        // The generated paragraph is still there, but it is no longer what is chosen.
        setGuests(panel, '7');
        expect(panel.getByText(ADDITION)).toHaveTextContent(`${CORAL_TEXT}, 7 personas.`);
        expect(await sent(panel)).toMatch(/mascotas\?\n\n2 cabañas "Cabaña Coral", 7 personas\.$/);
    });

    it('adds nothing when nothing is chosen, and then points at the text', async () => {
        const panel = openCoral();
        write(panel, '¿Aceptan mascotas?');

        choose(panel, '');
        setGuests(panel, '');

        expect(panel.queryByText(ADDITION)).toBeNull();
        expect(panel.getByText(OUTDATED)).toBeVisible();
        expect(await sent(panel)).toBe('¿Aceptan mascotas?');
    });

    it('counts the addition in the maximum length, and cuts nothing', async () => {
        const panel = openCoral();
        const room = 5000 - `\n\n${CORAL_TEXT}, 8 personas.`.length;

        write(panel, 'a'.repeat(room + 1));
        expect(panel.getByText(/tu mensaje pasa los 5000 caracteres/)).toBeVisible();
        expect(panel.getByText('5001/5000', { exact: false })).toBeVisible();
        expect(panel.getByRole('button', { name: /^Enviar/ })).toBeDisabled();
        expect(messageOf(panel)).toHaveValue('a'.repeat(room + 1));

        write(panel, 'a'.repeat(room));
        expect(panel.queryByText(/tu mensaje pasa/)).toBeNull();
        const body = await send(panel, respond(500, {}));
        expect(body.message).toHaveLength(5000);
        expect(CreateConversationAuthSchema.safeParse(body).success).toBe(true);
    });
});

it.each(['visitor', 'account'])('adds nothing to the first inquiry of an %s', async (who) => {
    if (who === 'visitor') session.user = null;
    conversation.conversationId = null;
    const panel = openCoral();
    write(panel, '¿Aceptan mascotas?');

    expect(panel.queryByText(ADDITION)).toBeNull();
    const body = await send(panel, respond(500, {}));
    expect(body.message).toBe('¿Aceptan mascotas?');
    expect(body.requestedUnits).toHaveLength(1);
});
