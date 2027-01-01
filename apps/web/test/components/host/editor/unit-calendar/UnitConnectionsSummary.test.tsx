/**
 * @file UnitConnectionsSummary.test.tsx
 * @description Which units have calendars connected, and what the address of the page opens
 * (HOS-55, U8.3).
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnitCalendarSection } from '@/components/host/editor/unit-calendar/UnitCalendarSection.client';
import { coral, LISTING, LOFT } from './unit-calendar-fixtures';
import {
    api,
    connection,
    drawer,
    ok,
    openButton,
    openLoft,
    PAGE,
    renderPage,
    row,
    startApi,
    stopApi,
    writes
} from './unit-connections-api';

vi.mock(
    '@/hooks/useMyEntitlements',
    async () => (await import('./unit-calendar-fixtures')).planMock
);

beforeEach(startApi);
afterEach(stopApi);

describe('the summary', () => {
    it('tells how every unit is with a single request', async () => {
        api.connected = {
            [coral(1)]: [connection('AIRBNB')],
            [coral(2)]: [connection('BOOKING', { lastSyncStatus: 'ERROR' })],
            [LOFT]: [connection('GOOGLE_CALENDAR', { needsCalendarSelection: true })]
        };
        await renderPage();
        expect(await screen.findByText('Conectada con Airbnb')).toBeInTheDocument();
        const facts = (name: string) => openButton(name).closest('li')?.textContent;
        expect(facts('Coral 1')).toContain('Conectada con Airbnb');
        expect(facts('Coral 2')).toContain('Booking.com: la última actualización falló');
        expect(facts('Coral 2')).not.toContain('Conectada');
        expect(facts('Loft')).toContain('Google Calendar: falta elegir el calendario');
        expect(facts('Coral 3')).toContain('Sin calendario conectado');
        expect(api.statusReads).toBe(1);
    });

    it('opens the calendars of a unit and gives the focus back to its row', async () => {
        const user = await openLoft();
        expect(await drawer('Loft')).toHaveTextContent(
            'Si en Booking tenés varias unidades cargadas como una sola habitación, Booking no da calendario para conectar. En ese caso marcá las fechas a mano.'
        );
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(openButton('Loft')).toHaveFocus();
        expect(writes()).toEqual([]);
    });
});

describe('the address of the page', () => {
    it('opens the unit of the failure email, cleans the address and ends on its row', async () => {
        api.connected = {
            [LOFT]: [connection('AIRBNB', { lastSyncStatus: 'ERROR', lastErrorMessage: 'caído' })]
        };
        window.history.replaceState(null, '', `${PAGE}?unitId=${LOFT}&x=1#calendar-sync`);
        const user = await renderPage();
        expect(await drawer('Loft')).toBeInTheDocument();
        expect(
            within(await row('AIRBNB')).getByText('La última sincronización falló')
        ).toBeVisible();
        await waitFor(() =>
            expect(window.location.pathname + window.location.search).toBe(`${PAGE}?x=1`)
        );
        expect(window.location.hash).not.toBe('#calendar-sync');
        await user.keyboard('{Escape}');
        expect(openButton('Loft')).toHaveFocus();
    });

    it.each([
        'no-es-un-id',
        '11111111-1111-4111-8111-111111111111',
        ''
    ])('ignores the unit "%s", says nothing about it and cleans the address', async (unitId) => {
        window.history.replaceState(null, '', `${PAGE}?unitId=${unitId}`);
        await renderPage();
        await screen.findByRole('grid');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        await waitFor(() => expect(window.location.search).toBe(''));
    });

    it.each([
        ['CABIN', 'Esa cabaña ya no existe. No conectamos el calendario.'],
        ['APARTMENT', 'Ese departamento ya no existe. No conectamos el calendario.']
    ] as const)('says on the page that the %s is gone', async (unitNoun, text) => {
        window.history.replaceState(
            null,
            '',
            `${PAGE}?calendarSync=unit-gone&accommodationId=${LISTING}&unitId=${LOFT.replace('2', '9')}`
        );
        await renderPage({ unitNoun });
        expect(screen.getByText(text)).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => expect(window.location.search).toBe(''));
    });

    it('comes back from Google without a calendar chosen and lets the owner choose it', async () => {
        api.connected = {
            [LOFT]: [
                connection('GOOGLE_CALENDAR', {
                    lastSyncAt: null,
                    lastSyncStatus: 'PENDING',
                    needsCalendarSelection: true
                })
            ]
        };
        api.answer = ({ method, path }) => {
            if (path.endsWith('/google/calendars')) {
                return ok({
                    calendars: [
                        { id: 'ana@mail.com', name: 'Ana', color: null, primary: true },
                        { id: 'b', name: 'Cabaña Loft', color: null, primary: false }
                    ],
                    selectedCalendarId: null,
                    storedCalendarMissing: false
                });
            }
            if (method !== 'PUT') return undefined;
            api.connected = {
                [LOFT]: [connection('GOOGLE_CALENDAR', { eventScope: 'BUSY_ONLY' })]
            };
            return ok({ calendarId: 'b', calendarName: 'Cabaña Loft', sync: { status: 'ok' } });
        };
        window.history.replaceState(
            null,
            '',
            `${PAGE}?calendarSync=choose-calendar&accommodationId=${LISTING}&unitId=${LOFT}`
        );
        const user = await renderPage();
        expect(
            await screen.findByText(/^Tu cuenta de Google quedó conectada\. Ahora elegí/)
        ).toBeInTheDocument();
        await waitFor(() => expect(window.location.search).toBe(''));
        const google = within(await row('GOOGLE_CALENDAR'));
        expect(google.getByText('Falta elegir el calendario')).toBeInTheDocument();
        // The main one usually feeds another unit, so nothing comes chosen.
        const save = google.getByRole('button', { name: 'Guardar y sincronizar' });
        expect(await google.findByRole('radio', { name: /Ana/ })).not.toBeChecked();
        expect(save).toBeDisabled();
        expect(google.queryByRole('button', { name: 'Sincronizar ahora' })).toBeNull();
        await user.click(google.getByRole('radio', { name: 'Cabaña Loft' }));
        await user.click(google.getByRole('radio', { name: 'Sólo los marcados como Ocupado' }));
        await user.click(save);
        expect(await google.findByText('Conectado y sincronizado')).toBeInTheDocument();
        expect(writes()).toEqual([
            {
                method: 'PUT',
                path: `${LOFT}/calendar-sync/google/calendar`,
                body: { calendarId: 'b', eventScope: 'BUSY_ONLY' }
            }
        ]);
        // The name may be an email address: the panel never says which one it reads.
        expect(google.queryByText('Cabaña Loft')).not.toBeInTheDocument();
        expect(google.queryByText('Calendario sincronizado:')).not.toBeInTheDocument();
    });

    it('says that the calendar was already connected and that nothing changed', async () => {
        api.connected = { [LOFT]: [connection('GOOGLE_CALENDAR')] };
        window.history.replaceState(null, '', `${PAGE}?calendarSync=duplicate&unitId=${LOFT}`);
        await renderPage();
        expect(
            await screen.findByText(
                'Ese calendario ya está conectado en otro lado. Seguimos con el que ya estabas usando.'
            )
        ).toBeInTheDocument();
    });
});

it.each([
    ['en', 'See calendars of Loft', 'Calendars of Loft'],
    ['pt', 'Ver calendários de Loft', 'Calendários de Loft']
] as const)('speaks %s', async (locale, open, title) => {
    render(
        <UnitCalendarSection
            locale={locale}
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            publicationStatus="PUBLISHED"
        />
    );
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: open }));
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/accommodation-units\.|MISSING/);
});
