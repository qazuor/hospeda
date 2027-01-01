/**
 * @file UnitConnectionsDrawer.test.tsx
 * @description Connecting, disconnecting and exporting the calendars of a unit, from its page
 * (HOS-55, U8.3).
 */

import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webLogger } from '@/lib/logger';
import { LOFT, plan } from './unit-calendar-fixtures';
import {
    api,
    connectAirbnb,
    connection,
    drawer,
    FEED,
    ok,
    openButton,
    openLoft,
    PAGE,
    refuse,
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

describe('connecting a unit', () => {
    it('connects the link, reads the month and the summary again, and forgets the link', async () => {
        const warn = vi.spyOn(webLogger, 'warn');
        const user = await openLoft();
        const reads = api.monthReads;
        api.answer = ({ path }) => {
            if (path.endsWith('/connect-ical')) api.connected = { [LOFT]: [connection('AIRBNB')] };
            return undefined;
        };
        const airbnb = await connectAirbnb(user);
        expect(await airbnb.findByText('Conectado y sincronizado')).toBeInTheDocument();
        expect(writes()).toEqual([
            {
                method: 'POST',
                path: `${LOFT}/calendar-sync/connect-ical`,
                body: { provider: 'airbnb', feedUrl: FEED }
            }
        ]);
        await waitFor(() => expect(api.monthReads).toBeGreaterThan(reads));
        // Disconnecting shows the field again, empty.
        api.answer = ({ method }) => {
            if (method === 'DELETE') api.connected = {};
            return undefined;
        };
        await user.click(airbnb.getByRole('button', { name: 'Desconectar' }));
        await user.click(screen.getByRole('button', { name: 'Dejarlas' }));
        expect(await airbnb.findByRole('textbox')).toHaveValue('');
        expect(document.body.innerHTML).not.toContain('secreto');
        expect(window.location.href).not.toContain('secreto');
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secreto');
    });

    it.each([
        [{ unitName: 'Coral 1', listingName: 'Las Acacias' }, 'en «Coral 1».'],
        [{ unitName: 'Suite', listingName: 'Hotel Sol' }, 'en «Suite», de «Hotel Sol».'],
        [{ unitName: null, listingName: 'Casa Azul' }, 'en «Casa Azul».'],
        [{ unitName: 'Loft', listingName: 'Las Acacias' }, 'acá mismo. Desconectalo primero']
    ])('names where a repeated calendar is: %o', async (details, text) => {
        const user = await openLoft();
        api.answer = ({ method }) =>
            method === 'POST'
                ? refuse(409, {
                      code: 'CALENDAR_ALREADY_CONNECTED',
                      reason: 'CALENDAR_ALREADY_CONNECTED',
                      details
                  })
                : undefined;
        const airbnb = await connectAirbnb(user);
        const alert = await airbnb.findByRole('alert');
        expect(alert).toHaveTextContent(`Ese calendario ya está conectado ${text}`);
    });

    it('asks once for two clicks before the screen catches up', async () => {
        const user = await openLoft();
        const airbnb = within(await row('AIRBNB'));
        await user.type(airbnb.getByRole('textbox'), FEED);
        const connect = airbnb.getByRole('button', { name: 'Conectar' });
        act(() => {
            connect.click();
            connect.click();
        });
        await waitFor(() => expect(connect).toBeEnabled());
        expect(writes()).toHaveLength(1);
    });

    it.each([
        ['was saved', true],
        ['was not saved', false]
    ])('without an answer reads again before it says anything, when it %s', async (_, isSaved) => {
        const user = await openLoft();
        api.answer = ({ method }) => {
            if (method !== 'POST') return undefined;
            if (isSaved) api.connected = { [LOFT]: [connection('AIRBNB')] };
            return Promise.reject(new TypeError('Failed to fetch'));
        };
        const reads = api.statusReads;
        const airbnb = await connectAirbnb(user);
        if (isSaved) {
            expect(await airbnb.findByText('Conectado y sincronizado')).toBeInTheDocument();
            expect(airbnb.queryByRole('alert')).not.toBeInTheDocument();
        } else {
            expect(await airbnb.findByRole('alert')).toHaveTextContent(
                'No pudimos confirmar si se conectó.'
            );
            expect(airbnb.getByRole('textbox')).toHaveValue(FEED);
        }
        expect(api.statusReads).toBeGreaterThan(reads);
        expect(writes()).toHaveLength(1);
    });

    it('does not take a sync of the old address for the new one it could not confirm', async () => {
        api.connected = { [LOFT]: [connection('AIRBNB', { lastSyncStatus: 'ERROR' })] };
        const user = await openLoft();
        api.answer = ({ method }) => {
            if (method !== 'POST') return undefined;
            api.connected = {
                [LOFT]: [connection('AIRBNB', { lastSyncAt: '2026-01-05T11:00:00.000Z' })]
            };
            return Promise.reject(new TypeError('Failed to fetch'));
        };
        const airbnb = within(await row('AIRBNB'));
        await user.type(airbnb.getByRole('textbox'), FEED);
        await user.click(airbnb.getAllByRole('button', { name: 'Reconectar' })[0] as HTMLElement);
        expect(await airbnb.findByText(/No pudimos confirmar si se conectó\./)).toBeInTheDocument();
    });

    it('offers to reconnect when Google does not answer while choosing', async () => {
        api.connected = {
            [LOFT]: [connection('GOOGLE_CALENDAR', { needsCalendarSelection: true })]
        };
        api.answer = ({ method, path }) => {
            if (method === 'PUT') return refuse(503, { code: 'SERVICE_UNAVAILABLE' });
            return path.endsWith('/google/calendars')
                ? ok({
                      calendars: [{ id: 'b', name: 'Loft', color: null, primary: false }],
                      selectedCalendarId: null
                  })
                : undefined;
        };
        const user = await openLoft();
        const google = within(await row('GOOGLE_CALENDAR'));
        await user.click(google.getByRole('button', { name: 'Elegir calendario' }));
        await user.click(await google.findByRole('radio', { name: 'Loft' }));
        await user.click(google.getByRole('button', { name: 'Guardar y sincronizar' }));
        expect(await google.findByText(/^No pudimos leer tu cuenta de Google/)).toBeInTheDocument();
        api.answer = () => refuse(500, { code: 'INTERNAL_ERROR' });
        await user.click(google.getByRole('button', { name: 'Reconectar' }));
        await waitFor(() =>
            expect(writes().at(-1)).toEqual({
                method: 'POST',
                path: `${LOFT}/calendar-sync/google/connect`,
                body: { returnTo: PAGE }
            })
        );
    });

    it('asks to disconnect the link of the same unit before using Google', async () => {
        api.connected = {
            [LOFT]: [
                connection('OTHER'),
                connection('GOOGLE_CALENDAR', { needsCalendarSelection: true })
            ]
        };
        api.answer = ({ method, path }) => {
            if (method === 'PUT') {
                return refuse(409, {
                    code: 'CALENDAR_ALREADY_CONNECTED',
                    details: { unitName: 'Loft', listingName: 'Las Acacias' }
                });
            }
            return path.endsWith('/google/calendars')
                ? ok({
                      calendars: [{ id: 'b', name: 'Loft', color: null, primary: false }],
                      selectedCalendarId: null
                  })
                : undefined;
        };
        const user = await openLoft();
        const google = within(await row('GOOGLE_CALENDAR'));
        await user.click(google.getByRole('button', { name: 'Elegir calendario' }));
        await user.click(await google.findByRole('radio', { name: 'Loft' }));
        await user.click(google.getByRole('button', { name: 'Guardar y sincronizar' }));
        expect(
            await google.findByText(/Desconectá ese link primero y volvé a elegirlo\.$/)
        ).toBeInTheDocument();
    });

    it('does not carry the answer of one unit to the next one', async () => {
        const user = await openLoft();
        let release: (response: Response) => void = () => {};
        api.answer = ({ method }) =>
            method === 'POST' ? new Promise<Response>((resolve) => (release = resolve)) : undefined;
        await connectAirbnb(user);
        await user.keyboard('{Escape}');
        await user.click(openButton('Coral 1'));
        const airbnb = within(await row('AIRBNB'));
        expect(airbnb.getByRole('textbox')).toHaveValue('');
        await act(async () => release(refuse(400, { code: 'VALIDATION_ERROR' })));
        expect(airbnb.queryByRole('alert')).not.toBeInTheDocument();
        expect(airbnb.getByRole('button', { name: 'Conectar' })).toBeEnabled();
    });
});

describe('disconnecting a unit', () => {
    it.each([
        ['Dejarlas', 'false', /Tus fechas ya sincronizadas quedan como están/],
        ['Quitar las futuras', 'true', /quitamos las fechas futuras que vinieron de ahí/]
    ])('asks what to do with its dates, and "%s" sends purgeFuture=%s', async (name, value, said) => {
        api.connected = { [LOFT]: [connection('AIRBNB')] };
        const user = await openLoft();
        api.answer = ({ method }) => {
            if (method === 'DELETE') api.connected = {};
            return undefined;
        };
        await user.click(within(await row('AIRBNB')).getByRole('button', { name: 'Desconectar' }));
        expect(
            screen.getByRole('dialog', { name: '¿Qué hacemos con las fechas que vinieron de ahí?' })
        ).toHaveTextContent('Loft · Airbnb');
        expect(writes()).toEqual([]);
        await user.click(screen.getByRole('button', { name }));
        expect(await screen.findByText(said)).toBeInTheDocument();
        expect(writes()).toEqual([
            {
                method: 'DELETE',
                path: `${LOFT}/calendar-sync/airbnb?purgeFuture=${value}`,
                body: undefined
            }
        ]);
        await waitFor(() => expect(api.monthReads).toBe(2));
        await waitFor(async () => expect(await row('AIRBNB')).toHaveFocus());
    });

    it.each(['Cancelar', 'Escape'])('sends nothing with %s', async (way) => {
        api.connected = { [LOFT]: [connection('AIRBNB')] };
        const user = await openLoft();
        const disconnect = within(await row('AIRBNB')).getByRole('button', { name: 'Desconectar' });
        await user.click(disconnect);
        if (way === 'Escape') await user.keyboard('{Escape}');
        else await user.click(screen.getByRole('button', { name: way }));
        expect(screen.queryByRole('dialog', { name: /^¿Qué hacemos/ })).not.toBeInTheDocument();
        expect(await drawer('Loft')).toBeInTheDocument();
        expect(disconnect).toHaveFocus();
        expect(writes()).toEqual([]);
    });
});

describe('without the plan', () => {
    it('connects nothing, but disconnects, and dates are still marked by hand', async () => {
        plan.canSync = false;
        api.connected = { [LOFT]: [connection('GOOGLE_CALENDAR'), connection('AIRBNB')] };
        const user = await renderPage();
        await user.click(openButton('Loft'));
        const panel = within(await drawer('Loft'));
        expect(panel.getByText('Función premium')).toBeInTheDocument();
        expect(panel.getByRole('link', { name: 'Mejorar plan' })).toBeInTheDocument();
        const google = within(await row('GOOGLE_CALENDAR'));
        expect(google.getAllByRole('button').map((one) => one.textContent)).toEqual([
            'Desconectar'
        ]);
        expect(screen.queryByTestId('calendar-provider-row-BOOKING')).not.toBeInTheDocument();
        expect(panel.queryByRole('textbox')).not.toBeInTheDocument();
        expect(panel.queryByRole('button', { name: 'Generar link' })).not.toBeInTheDocument();
        await user.click(google.getByRole('button', { name: 'Desconectar' }));
        await user.click(screen.getByRole('button', { name: 'Dejarlas' }));
        await waitFor(() => expect(writes()).toHaveLength(1));
        await user.keyboard('{Escape}');
        await screen.findByRole('grid');
        const [day] = screen.getAllByRole('button', { name: /, 0 ocupadas, 12 libres$/ }).slice(-1);
        if (!day) throw new Error('no day');
        await user.click(day);
        expect(screen.getByRole('button', { name: 'Marcar ocupada' })).toBeEnabled();
    });
});

describe('after disconnecting without the plan', () => {
    it.each([
        'GOOGLE_CALENDAR',
        'AIRBNB'
    ] as const)('does not offer to connect %s again', async (provider) => {
        plan.canSync = false;
        api.connected = { [LOFT]: [connection(provider)] };
        const user = await renderPage();
        await user.click(openButton('Loft'));
        api.answer = ({ method }) => {
            if (method === 'DELETE') api.connected = {};
            return undefined;
        };
        await user.click(within(await row(provider)).getByRole('button', { name: 'Desconectar' }));
        await user.click(screen.getByRole('button', { name: 'Dejarlas' }));
        await screen.findByText(/Tus fechas ya sincronizadas quedan como están/);
        const left = within(await row(provider));
        expect(left.queryByRole('button')).not.toBeInTheDocument();
        expect(left.queryByRole('textbox')).not.toBeInTheDocument();
    });
});

describe('exporting a unit', () => {
    it('creates the link of that unit', async () => {
        const user = await openLoft();
        api.answer = ({ method }) =>
            method === 'POST'
                ? ok({ url: 'https://h/x.ics', issuedAt: '2026-01-05', rotatedAt: '2026-01-05' })
                : undefined;
        await user.click(await screen.findByRole('button', { name: 'Generar link' }));
        expect(await screen.findByDisplayValue('https://h/x.ics')).toBeInTheDocument();
        expect(writes()[0]?.path).toBe(`${LOFT}/calendar-export`);
    });

    it('does not offer to create one until it knows that there is none', async () => {
        let isDown = true;
        api.answer = ({ method }) => {
            if (method !== 'GET') return undefined;
            return isDown
                ? refuse(503, { code: 'SERVICE_UNAVAILABLE' })
                : ok({ active: true, issuedAt: '2026-01-05', rotatedAt: '2026-01-05' });
        };
        const user = await openLoft();
        const retry = await screen.findByRole('button', { name: 'Reintentar' });
        expect(screen.queryByRole('button', { name: 'Generar link' })).not.toBeInTheDocument();
        expect(screen.queryByText('Sin link activo')).not.toBeInTheDocument();
        isDown = false;
        await user.click(retry);
        expect(await screen.findByText(/^Link activo/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Generar link nuevo' })).toBeEnabled();
    });

    it('without an answer says that the link may exist and that only a new one can be copied', async () => {
        const user = await openLoft();
        await screen.findByRole('button', { name: 'Generar link' });
        api.answer = ({ method }) =>
            method === 'POST'
                ? refuse(502, { code: 'BAD_GATEWAY' })
                : ok({ active: true, issuedAt: '2026-01-05', rotatedAt: '2026-01-05' });
        await user.click(screen.getByRole('button', { name: 'Generar link' }));
        expect(await screen.findByText(/^No pudimos confirmar si se generó/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Generar link nuevo' })).toBeEnabled();
    });
});
