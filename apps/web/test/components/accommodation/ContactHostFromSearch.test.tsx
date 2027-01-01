/**
 * HOS-55 (HOS-4035): «Consultar» on the page of a complex opened from a search. Every general
 * opening carries the people and the dates in force, chooses no unit, and sends what it shows.
 */

import { CreateConversationAnonSchema } from '@repo/schemas';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnitFinder } from '@/components/accommodation/units/UnitFinder.client';
import { ListingContactPanel } from '@/components/listing/contact/ListingContactPanel.client';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';
import { savePendingAction } from '@/lib/pending-action';
import { initUnitSearchMemory } from '@/lib/units/page-unit-search';
import { initUnitGroupConsult } from '@/lib/units/unit-group-consult';
import { props } from '../listing/listing-contact-panel-fixture';
import {
    CORAL,
    choiceOf,
    choose,
    chosenText,
    DORM,
    guestsOf,
    messageOf,
    type Panel,
    respond,
    send,
    setGuests,
    units
} from './contact-host-units-fixture';

vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => ({ user: null })
}));
vi.mock('@/hooks/use-listing-whatsapp', () => ({
    useListingWhatsapp: () => ({ status: 'guest' })
}));
vi.mock('@/store/accommodation-conversation-store', () => ({
    useAccommodationConversation: () => ({ conversationId: null })
}));
vi.mock('@/lib/units/unit-availability-api', () => ({
    readFreeUnitCounts: vi.fn().mockResolvedValue(new Map())
}));

const finder = {
    accommodationId: props.accommodation.id,
    groups: [{ ...units.groups[0], capacity: 4, priceMinor: 100, available: 3, amenityIds: [] }],
    currency: 'ARS',
    amenities: [],
    searchAmenities: [],
    quickAmenities: {},
    noun: { singular: 'cabaña', plural: 'cabañas', gender: 'feminine' },
    hasDorms: false
} as never;

const SEARCH = '#unidades?minGuests=8&checkIn=2027-01-10&checkOut=2027-01-14';
const FROM_SEARCH = ['2027-01-10', '2027-01-14', '8'];
const SENT = { checkIn: '2027-01-10', checkOut: '2027-01-14', guests: 8 };

/** Moves as the browser does: the address first, its event after. */
function go(hash: string, type = 'hashchange'): void {
    window.history.replaceState(null, '', `/es/alojamientos/complejo/${hash}`);
    act(() => {
        (type === 'hashchange' ? window : document).dispatchEvent(new Event(type));
    });
}
const arrive = (hash: string): void => go(hash, 'astro:page-load');

async function renderPage({
    hasFinder = true,
    ...listing
}: Partial<Parameters<typeof ListingContactPanel>[0]> & { readonly hasFinder?: boolean } = {}) {
    const view = render(
        <section>
            {hasFinder && (
                <UnitFinder
                    data={finder}
                    panelId={props.panelId}
                    locale="es"
                />
            )}
            <a
                href="#contact"
                data-unit-group-consult=""
                data-unit-group-id={CORAL}
                data-unit-sale-mode="UNIT"
                data-panel-id={props.panelId}
            >
                Consultar por la Coral
            </a>
            <ListingContactPanel
                {...props}
                units={units}
                {...listing}
            />
        </section>
    );
    await act(async () => {});
    return view;
}

type Opening = Parameters<typeof openListingContactPanel>[0];
const panel = (): Panel => within(screen.getByRole('dialog'));
const openGeneral = (opening: Opening = { origin: 'bar' }): Panel => {
    act(() => openListingContactPanel(opening));
    return panel();
};
const openCard = (): Panel => {
    fireEvent.click(screen.getByText('Consultar por la Coral'));
    return panel();
};
const close = (): boolean => fireEvent.keyDown(document, { key: 'Escape' });
const press = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }));
const fieldsOf = (opened: Panel): readonly string[] => [
    opened.getByLabelText<HTMLInputElement>(/^Llegada/).value,
    opened.getByLabelText<HTMLInputElement>(/^Salida/).value,
    (guestsOf(opened) as HTMLInputElement).value
];
const typeCheckOut = (opened: Panel, value: string): boolean =>
    fireEvent.input(opened.getByLabelText(/^Salida/), { target: { value } });

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-01T12:00:00Z'), shouldAdvanceTime: true });
    sessionStorage.clear();
    initUnitSearchMemory();
    initUnitGroupConsult({ document });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    arrive('');
});

describe('a general opening on a page that comes from a search', () => {
    it.each<[string, Opening]>([
        ['the bar', { origin: 'bar' }],
        ['the summary', { origin: 'summary', focus: 'form' }],
        ['the contact block', { origin: 'contact_block', focus: 'form' }]
    ])('sends the people and the dates from %s, and no unit', async (_, opening) => {
        arrive(SEARCH);
        await renderPage();

        const opened = openGeneral(opening);

        expect(fieldsOf(opened)).toEqual(FROM_SEARCH);
        expect(chosenText(opened)).toBe('Todavía no sé');
        const message = (messageOf(opened) as HTMLTextAreaElement).value;
        expect(message).toContain('somos 8');
        const body = await send(opened, respond(200, {}));
        expect(body).toMatchObject({ ...SENT, message });
        expect(body).not.toHaveProperty('requestedUnits');
        expect(CreateConversationAnonSchema.safeParse(body).success).toBe(true);
    });

    it('does the same without a finder, from the checked fragment', async () => {
        arrive(SEARCH);
        await renderPage({ hasFinder: false });

        expect(await send(openGeneral(), respond(200, {}))).toMatchObject(SENT);
    });

    it('believes no fragment that makes no sense', async () => {
        arrive('#unidades?minGuests=-8&checkIn=2026-12-01&checkOut=2026-12-05');
        await renderPage({ hasFinder: false });

        expect(fieldsOf(openGeneral())).toEqual(['', '', '']);
    });

    it.each([
        true,
        false
    ])('keeps them after moving to #contact (finder: %s)', async (hasFinder) => {
        arrive(SEARCH);
        go('#contact');
        await renderPage({ hasFinder });

        expect(fieldsOf(openGeneral({ origin: 'contact_block' }))).toEqual(FROM_SEARCH);
    });

    it.each([
        true,
        false
    ])('keeps them back from the photos at #consult (finder: %s)', async (hasFinder) => {
        arrive(SEARCH);
        arrive('#consult');
        await renderPage({ hasFinder });

        expect(fieldsOf(panel())).toEqual(FROM_SEARCH);
        expect(await send(panel(), respond(200, {}))).toMatchObject(SENT);
    });

    it('forgets the search when the page is opened again without it', async () => {
        arrive(SEARCH);
        arrive('');
        go('#contact');
        await renderPage({ hasFinder: false });

        expect(fieldsOf(openGeneral())).toEqual(['', '', '']);
    });

    it('carries what is set now, not what the search said', async () => {
        arrive(SEARCH);
        await renderPage();
        expect(fieldsOf(openGeneral())).toEqual(FROM_SEARCH);
        close();

        press('Quitar fechas');
        press('Quitar una persona');

        const opened = openGeneral();
        expect(fieldsOf(opened)).toEqual(['', '', '7']);
        const body = await send(opened, respond(200, {}));
        expect(body.guests).toBe(7);
        expect(body).not.toHaveProperty('checkIn');
        expect(body).not.toHaveProperty('checkOut');
        expect(body.message).not.toContain('10/1');
    });

    it('takes the focus to the form', async () => {
        arrive(SEARCH);
        await renderPage();

        openGeneral({ origin: 'summary', focus: 'form' });

        await waitFor(() =>
            expect(panel().getByRole('region', { name: 'Consultar' })).toHaveFocus()
        );
    });
});

describe('what the visitor typed', () => {
    it('is remembered by date: one that came from the search does not come back', async () => {
        arrive(SEARCH);
        await renderPage();
        typeCheckOut(openCard(), '2027-01-15');
        close();
        press('Quitar fechas');

        const opened = openCard();

        expect(fieldsOf(opened)).toEqual(['', '2027-01-15', '8']);
        const body = await send(opened, respond(200, {}));
        expect(body).not.toHaveProperty('checkIn');
        expect(JSON.stringify(body)).not.toContain('2027-01-10');
    });

    it('follows the same rule from the bar', async () => {
        arrive(SEARCH);
        await renderPage();
        const first = openGeneral();
        typeCheckOut(first, '2027-01-15');
        setGuests(first, '5');
        close();
        // Nothing changed on the page: the form is as it was left.
        expect(fieldsOf(openGeneral())).toEqual(['2027-01-10', '2027-01-15', '5']);
        close();

        press('Quitar fechas');
        expect(fieldsOf(openGeneral())).toEqual(['', '2027-01-15', '5']);
        close();

        press('Sumar una persona');
        expect(fieldsOf(openGeneral())).toEqual(['', '2027-01-15', '9']);
    });
});

describe('the unit of an earlier opening', () => {
    it.each([
        'the same search',
        'another search'
    ])('does not stay for a general one, with %s', async (search) => {
        arrive(SEARCH);
        await renderPage();
        expect(chosenText(openCard())).toContain('Cabaña Coral');
        close();
        if (search === 'another search') press('Quitar fechas');

        const opened = openGeneral();

        expect(chosenText(opened)).toBe('Todavía no sé');
        const body = await send(opened, respond(200, {}));
        expect(body).not.toHaveProperty('requestedUnits');
        expect(body.message).not.toContain('Coral');
        expect(body.guests).toBe(8);
    });

    it('stays when the visitor picked it by hand, until a card brings another', async () => {
        arrive(SEARCH);
        await renderPage();
        choose(openGeneral(), DORM);
        close();

        const again = openGeneral();
        expect((choiceOf(again) as HTMLSelectElement).value).toBe(DORM);
        close();
        openCard();
        close();

        expect(chosenText(openGeneral())).toBe('Todavía no sé');
    });
});

describe('what stays as it was', () => {
    it('resumes the inquiry kept to sign in, over the search', async () => {
        arrive(SEARCH);
        arrive('#consult');
        savePendingAction({
            action: {
                kind: 'unit-inquiry',
                listingId: props.accommodation.id,
                inquiry: {
                    origin: 'bar',
                    values: { checkIn: '2027-02-01', checkOut: '2027-02-03', guests: '3' },
                    typed: { checkIn: true, checkOut: true, guests: true, units: false },
                    items: [{ groupId: CORAL, count: 1 }]
                }
            },
            path: window.location.pathname
        });

        await renderPage();

        expect(fieldsOf(panel())).toEqual(['2027-02-01', '2027-02-03', '3']);
        expect(chosenText(panel())).toBe('1 cabaña "Cabaña Coral"');
        close();
        expect(fieldsOf(openGeneral())).toEqual(['2027-02-01', '2027-02-03', '3']);
    });

    it('ignores the fragment on a common listing', async () => {
        arrive(SEARCH);
        await renderPage({ hasFinder: false, units: undefined, initialMessage: 'Hola, somos 2.' });

        const opened = openGeneral();

        expect(fieldsOf(opened)).toEqual(['', '', '']);
        expect(messageOf(opened)).toHaveValue('Hola, somos 2.');
    });

    it('keeps the message of the page when there is nothing to carry', async () => {
        arrive('');
        await renderPage({ initialMessage: 'Hola, somos 2.' });

        expect(messageOf(openGeneral())).toHaveValue('Hola, somos 2.');
    });
});
