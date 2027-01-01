/**
 * HOS-55 (US-10): the contact panel of a complex or hotel, opened from the page's «Consultar»
 * links. What is sent is always what the visitor sees chosen, and their own text is never rewritten.
 */

import { CreateConversationAnonSchema, CreateConversationAuthSchema } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnitFinder } from '@/components/accommodation/units/UnitFinder.client';
import { ListingContactPanel } from '@/components/listing/contact/ListingContactPanel.client';
import { createTranslations } from '@/lib/i18n';
import { initUnitGroupConsult } from '@/lib/units/unit-group-consult';
import { props } from '../listing/listing-contact-panel-fixture';
import {
    CORAL,
    CORAL_TEXT,
    choiceOf,
    choose,
    chosenText,
    DORM,
    guestsOf,
    messageOf,
    openWith,
    respond,
    send,
    setGuests,
    TWO_CORAL,
    units,
    write
} from './contact-host-units-fixture';

const { session, conversation, whatsapp } = vi.hoisted(() => ({
    session: { user: null as { id: string; name: string } | null },
    conversation: { conversationId: null as string | null },
    whatsapp: { current: { status: 'guest' } as { status: string; number?: string } }
}));
vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-account-permissions', () => ({ useAccountPermissions: () => session }));
vi.mock('@/hooks/use-listing-whatsapp', () => ({ useListingWhatsapp: () => whatsapp.current }));
vi.mock('@/store/accommodation-conversation-store', () => ({
    useAccommodationConversation: () => conversation
}));

const { t } = createTranslations('es');
beforeEach(() => {
    session.user = null;
    conversation.conversationId = null;
    whatsapp.current = { status: 'guest' };
    sessionStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the contact panel of a complex', () => {
    it('opens with the suggested units, the people and an editable message (AC-10.1)', () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );

        const panel = openWith({ guests: 8, items: TWO_CORAL });

        expect(screen.getByRole('dialog')).toHaveAccessibleName('Consultar a Casa del Río');
        expect(chosenText(panel)).toBe(CORAL_TEXT);
        expect(choiceOf(panel)).toHaveAccessibleDescription(
            'El anfitrión te confirma si hay lugar.'
        );
        expect(guestsOf(panel)).toHaveValue(8);
        expect(messageOf(panel)).toHaveValue(
            `Hola, somos 8. Quiero consultar por ${CORAL_TEXT}. ¿Tienen lugar?`
        );
    });

    it('sends what is chosen, past the largest unit, in a body the API accepts (AC-10.1, AC-10.6)', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
                capacity={4}
            />
        );
        const panel = openWith({ guests: 8, items: TWO_CORAL });

        expect(guestsOf(panel)).not.toHaveAttribute('max');

        const body = await send(panel, respond(200, {}));

        expect(CreateConversationAnonSchema.safeParse(body).success).toBe(true);
        expect(body).toEqual({
            accommodationId: props.accommodation.id,
            guestName: 'Ana',
            guestEmail: 'ana@example.test',
            message: `Hola, somos 8. Quiero consultar por ${CORAL_TEXT}. ¿Tienen lugar?`,
            guests: 8,
            requestedUnits: [{ unitGroupId: CORAL, count: 2 }]
        });
    });

    it('sends an inquiry to the whole place with "Todavía no sé" (AC-10.3)', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith({ guests: 8, items: TWO_CORAL });

        choose(panel, '');

        expect(chosenText(panel)).toBe('Todavía no sé');
        expect(messageOf(panel)).toHaveValue('Hola, somos 8. ¿Tienen lugar?');
        const body = await send(panel, respond(200, {}));
        expect(body).not.toHaveProperty('requestedUnits');
        expect(body.guests).toBe(8);
    });

    it('sends a combination of different groups, line by line', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith({
            guests: 9,
            items: [
                { groupId: CORAL, count: 2 },
                { groupId: DORM, count: 1 }
            ]
        });

        const body = await send(panel, respond(200, {}));

        expect(CreateConversationAnonSchema.safeParse(body).success).toBe(true);
        expect(body.requestedUnits).toEqual([
            { unitGroupId: CORAL, count: 2 },
            { unitGroupId: DORM, count: 1 }
        ]);
        expect(body.message).toBe(
            `Hola, somos 9. Quiero consultar por ${CORAL_TEXT} y 1 cama en "Dormi mixto". ¿Tienen lugar?`
        );
    });

    it('sends no units with "Todavía no sé" after the message was edited', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith({ guests: 8, items: TWO_CORAL });
        write(panel, 'Mi consulta');

        choose(panel, '');

        expect(panel.getByText(/Cambiaste lo que elegiste/)).toBeVisible();
        const body = await send(panel, respond(200, {}));
        expect(body.message).toBe('Mi consulta');
        expect(body).not.toHaveProperty('requestedUnits');
    });

    it('does not inherit the people of an earlier opening', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        openWith({ guests: 8, items: TWO_CORAL });
        fireEvent.keyDown(document, { key: 'Escape' });

        const panel = openWith({ items: [{ groupId: DORM, count: 1 }] });

        expect(guestsOf(panel)).toHaveValue(null);
        expect(chosenText(panel)).toBe('1 cama en "Dormi mixto"');
        const body = await send(panel, respond(200, {}));
        expect(body).not.toHaveProperty('guests');
        expect(body.requestedUnits).toEqual([{ unitGroupId: DORM, count: 1 }]);
        expect(body.message).not.toContain('8');
    });

    it('keeps the people the visitor typed, until the page says another number', () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        setGuests(openWith({ guests: 8, items: TWO_CORAL }), '5');
        fireEvent.keyDown(document, { key: 'Escape' });

        const typed = openWith({ items: [{ groupId: DORM, count: 1 }] });
        expect(guestsOf(typed)).toHaveValue(5);
        expect(chosenText(typed)).toBe('5 camas en "Dormi mixto"');
        fireEvent.keyDown(document, { key: 'Escape' });

        openWith({ guests: 8, items: TWO_CORAL });
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(guestsOf(openWith({ items: [{ groupId: CORAL, count: 1 }] }))).toHaveValue(null);
    });

    it('takes the dates on show, and keeps only the ones the visitor typed', () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const dates = (panel: ReturnType<typeof openWith>): readonly string[] =>
            [/^Llegada|^Entrada/, /^Salida/].map(
                (label) => panel.getByLabelText<HTMLInputElement>(label).value
            );
        const close = (): boolean => fireEvent.keyDown(document, { key: 'Escape' });
        let panel = openWith({
            guests: 8,
            checkIn: '2027-01-10',
            checkOut: '2027-01-14',
            items: TWO_CORAL
        });
        expect(dates(panel)).toEqual(['2027-01-10', '2027-01-14']);

        // The page took them off.
        close();
        panel = openWith({ guests: 8, items: TWO_CORAL });
        expect(dates(panel)).toEqual(['', '']);

        fireEvent.input(panel.getByLabelText(/^Salida/), { target: { value: '2027-02-02' } });
        close();
        panel = openWith({ guests: 8, items: TWO_CORAL });
        expect(dates(panel)).toEqual(['', '2027-02-02']);
    });

    it('starts on "Todavía no sé" when it is not opened from a unit', () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );

        const panel = openWith();

        expect(chosenText(panel)).toBe('Todavía no sé');
        expect(messageOf(panel)).toHaveValue('Hola, me interesa este alojamiento.');
    });

    it('asks for a bed for each person as they change', () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith({ guests: 3, items: [{ groupId: DORM, count: 3 }] });

        setGuests(panel, '5');

        expect(chosenText(panel)).toBe('5 camas en "Dormi mixto"');
        expect(messageOf(panel)).toHaveValue(
            'Hola, somos 5. Quiero consultar por 5 camas en "Dormi mixto". ¿Tienen lugar?'
        );
    });

    it('never rewrites an edited message, and points out what it no longer says', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const first = openWith({ guests: 8, items: TWO_CORAL });
        write(first, 'Mi consulta');
        expect(first.queryByText(/Cambiaste lo que elegiste/)).toBeNull();

        choose(first, DORM);
        setGuests(first, '6');
        fireEvent.change(first.getByLabelText(/^Llegada/), { target: { value: '2027-01-09' } });
        expect(messageOf(first)).toHaveValue('Mi consulta');
        expect(first.getByText(/Cambiaste lo que elegiste/).closest('[role="status"]')).toBe(
            first.getByRole('status')
        );

        fireEvent.keyDown(document, { key: 'Escape' });
        const again = openWith({ guests: 2, items: [{ groupId: CORAL, count: 1 }] });
        expect(messageOf(again)).toHaveValue('Mi consulta');
        expect(again.getByText(/Cambiaste lo que elegiste/)).toBeVisible();

        write(again, 'Mi consulta, ahora por la Coral');
        expect(again.queryByText(/Cambiaste lo que elegiste/)).toBeNull();
        expect(await send(again, respond(200, {}))).toMatchObject({
            message: 'Mi consulta, ahora por la Coral',
            guests: 2,
            requestedUnits: [{ unitGroupId: CORAL, count: 1 }]
        });
    });

    it('takes a party over the maximum of an inquiry, in the message', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith();

        setGuests(panel, '150');

        expect(guestsOf(panel)).toHaveAccessibleDescription(/El máximo de este campo es 100/);
        expect(messageOf(panel)).toHaveValue('Hola, somos 150. ¿Tienen lugar?');
        const body = await send(panel, respond(200, {}));
        expect(body.message).toContain('150');
        expect(body).not.toHaveProperty('guests');
        expect(CreateConversationAnonSchema.safeParse(body).success).toBe(true);
    });

    it.each([
        'visitor',
        'account'
    ] as const)('explains a unit that is gone and keeps what the %s wrote', async (who) => {
        if (who === 'account') session.user = { id: 'u', name: 'Ana' };
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith({ guests: 8, items: TWO_CORAL });
        // The panel takes focus two frames after opening: let it settle before moving focus again.
        await waitFor(() => expect(panel.getByRole('region', { name: 'Consultar' })).toHaveFocus());
        write(panel, 'Mi consulta');

        await send(panel, respond(422, { error: { code: 'UNIT_GROUP_NOT_IN_LISTING' } }));

        expect(choiceOf(panel)).toHaveFocus();
        expect(choiceOf(panel)).toBeInvalid();
        expect(panel.getByRole('alert')).toHaveTextContent(/ya no está en este alojamiento/);
        expect(messageOf(panel)).toHaveValue('Mi consulta');

        choose(panel, DORM);
        expect(panel.queryByRole('alert')).toBeNull();
        const body = await send(panel, respond(500, {}));
        expect(body.requestedUnits).toEqual([{ unitGroupId: DORM, count: 8 }]);
    });

    it('still blames the message for a 422 about its content', async () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );
        const panel = openWith({ items: TWO_CORAL });

        await send(panel, respond(422, { error: { code: 'VALIDATION_ERROR' } }));

        expect(panel.getByRole('alert')).toHaveTextContent(
            t('conversations.errors.messageContentBlocked')
        );
        expect(choiceOf(panel)).not.toBeInvalid();
    });

    it('lets somebody who already wrote ask about a unit, in the text of the same thread', async () => {
        session.user = { id: 'u', name: 'Ana' };
        conversation.conversationId = 'thread-1';
        render(
            <ListingContactPanel
                {...props}
                units={units}
            />
        );

        const general = openWith();
        expect(general.getByRole('link', { name: 'Ver conversación' })).toBeVisible();
        expect(general.queryByRole('combobox')).toBeNull();
        fireEvent.keyDown(document, { key: 'Escape' });

        const panel = openWith({ guests: 8, items: TWO_CORAL });
        expect(panel.getByRole('link', { name: 'Ver conversación' })).toBeVisible();
        const body = await send(panel, respond(500, {}));
        expect(CreateConversationAuthSchema.safeParse(body).success).toBe(true);
        expect(body.message).toContain(CORAL_TEXT);
    });

    it('names the unit in the WhatsApp message too, encoded (AC-10.8)', () => {
        whatsapp.current = { status: 'ready', number: '+5493442123456' };
        render(
            <ListingContactPanel
                {...props}
                units={units}
                hasWhatsapp
            />
        );
        const panel = openWith({ items: [{ groupId: CORAL, count: 1 }] });
        const link = () => panel.getByRole('link', { name: 'Consultar por WhatsApp' });

        const url = new URL(link().getAttribute('href') ?? '');
        expect(url.search).not.toMatch(/["\s]/);
        expect(url.searchParams.get('text')).toBe(
            'Hola, me interesa obtener más información sobre Casa del Río: 1 cabaña "Cabaña Coral"'
        );

        choose(panel, '');
        expect(new URL(link().getAttribute('href') ?? '').searchParams.get('text')).toBe(
            'Hola, me interesa obtener más información sobre Casa del Río'
        );
    });

    it('shows no WhatsApp number to a visitor without a session', () => {
        render(
            <ListingContactPanel
                {...props}
                units={units}
                hasWhatsapp
            />
        );

        const panel = openWith({ items: TWO_CORAL });

        expect(panel.queryByRole('link', { name: 'Consultar por WhatsApp' })).toBeNull();
        expect(document.body.innerHTML).not.toContain('wa.me');
    });
});

describe('from the finder to the panel', () => {
    const finder = {
        accommodationId: props.accommodation.id,
        groups: [
            { ...units.groups[0], capacity: 4, priceMinor: 100, available: 2, amenityIds: [] },
            { ...units.groups[1], capacity: 6, priceMinor: 900, available: 1, amenityIds: [] }
        ] as never,
        currency: 'ARS',
        amenities: [],
        searchAmenities: [],
        quickAmenities: {},
        noun: { singular: 'cabaña', plural: 'cabañas', gender: 'feminine' as const },
        hasDorms: true
    };

    function renderPage() {
        initUnitGroupConsult({ document });
        render(
            <section>
                <UnitFinder
                    data={finder}
                    panelId={props.panelId}
                    locale="es"
                />
                <ul>
                    {units.groups.map(({ id, saleMode }) => (
                        <li key={id}>
                            <article data-unit-group-id={id}>
                                <a
                                    href="#contact"
                                    data-testid={saleMode}
                                    data-unit-group-consult=""
                                    data-unit-group-id={id}
                                    data-unit-sale-mode={saleMode}
                                    data-panel-id={props.panelId}
                                >
                                    Consultar
                                </a>
                            </article>
                        </li>
                    ))}
                </ul>
                <ListingContactPanel
                    {...props}
                    units={units}
                />
            </section>
        );
    }
    const panel = () => within(screen.getByRole('dialog'));
    const addGuests = (count: number) => {
        for (let i = 0; i < count; i++) {
            fireEvent.click(screen.getByRole('button', { name: 'Sumar una persona' }));
        }
    };

    it('carries the people chosen, and a bed for each of them in a dorm', () => {
        renderPage();
        addGuests(5);

        fireEvent.click(screen.getByTestId('BED'));

        expect(guestsOf(panel())).toHaveValue(5);
        expect(chosenText(panel())).toBe('5 camas en "Dormi mixto"');
    });

    it('asks for one unit and invents no people when nobody said how many they are', () => {
        renderPage();

        fireEvent.click(screen.getByTestId('UNIT'));

        expect(guestsOf(panel())).toHaveValue(null);
        expect(chosenText(panel())).toBe('1 cabaña "Cabaña Coral"');
        expect(messageOf(panel())).toHaveValue(
            'Hola. Quiero consultar por 1 cabaña "Cabaña Coral". ¿Tienen lugar?'
        );
    });

    it('offers the combinations on show, and gives the focus back to the one it came from', async () => {
        renderPage();
        addGuests(8);
        const link = document.querySelector<HTMLElement>('a[data-unit-items]');
        if (!link) throw new Error('no combination on show');

        fireEvent.click(link);

        expect(chosenText(panel())).toBe(CORAL_TEXT);
        await waitFor(() =>
            expect(panel().getByRole('region', { name: 'Consultar' })).toHaveFocus()
        );
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(link).toHaveFocus();
    });
});

it('asks a common listing nothing new, and keeps its capacity', () => {
    render(<ListingContactPanel {...props} />);

    const panel = openWith();
    setGuests(panel, '5');

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Consultá al anfitrión: Ana');
    expect(panel.queryByRole('combobox')).toBeNull();
    expect(panel.queryByRole('status')).toBeNull();
    expect(panel.getByLabelText('Huéspedes')).toHaveAttribute('max', '4');
    expect(panel.getByRole('alert')).toHaveTextContent(/entre 1 y 4/);
});
