/**
 * @file unit-connections-api.tsx
 * @description The page that the tests of the calendars of units share (HOS-55, U8.3), over the
 * real requests: only `fetch` is replaced.
 */

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import {
    UnitCalendarSection,
    type UnitCalendarSectionProps
} from '@/components/host/editor/unit-calendar/UnitCalendarSection.client';
import { CALENDARS_PATH, LISTING, PATH, plan, TWELVE, unitsOf } from './unit-calendar-fixtures';

export const PAGE = `/es/mi-cuenta/propiedades/${LISTING}/editar/calendario/`;
export const FEED = 'https://www.airbnb.com/calendar/ical/1.ics?s=secreto';

interface Connection {
    readonly provider: string;
    readonly connected: boolean;
    readonly lastSyncAt: string | null;
    readonly lastSyncStatus: string;
    readonly lastErrorMessage: string | null;
    readonly [extra: string]: unknown;
}

export const connection = (provider: string, extra: Partial<Connection> = {}): Connection => ({
    provider,
    connected: true,
    lastSyncAt: '2026-01-05T10:00:00.000Z',
    lastSyncStatus: 'OK',
    lastErrorMessage: null,
    ...extra
});

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
}

/** The fake API. Each test starts with a new one: see {@link startApi}. */
export const api: {
    connected: Record<string, readonly Connection[]>;
    /** Every request but the ones that only read the page. */
    calls: Call[];
    statusReads: number;
    monthReads: number;
    /** Answers a request, when a test needs something else than an empty success. */
    answer: (call: Call) => Response | Promise<Response> | undefined;
} = { connected: {}, calls: [], statusReads: 0, monthReads: 0, answer: () => undefined };

export const ok = (data: unknown) => Response.json({ success: true, data });
export const refuse = (status: number, error: Record<string, unknown>) =>
    Response.json({ success: false, error: { message: 'x', ...error } }, { status });

/** Starts over, on the page of the calendar. */
export function startApi(): void {
    plan.canSync = true;
    api.connected = {};
    api.calls = [];
    api.statusReads = 0;
    api.monthReads = 0;
    api.answer = () => undefined;
    window.sessionStorage.clear();
    window.history.replaceState(null, '', PAGE);
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init?: RequestInit) => {
            const { pathname, search } = new URL(String(input), 'http://localhost');
            const method = init?.method ?? 'GET';
            if (pathname === CALENDARS_PATH) {
                api.statusReads += 1;
                return ok({
                    units: Object.entries(api.connected).map(([unitId, connections]) => ({
                        unitId,
                        connections
                    }))
                });
            }
            if (pathname === `${PATH}/units`) return ok(unitsOf(TWELVE));
            if (pathname === `${PATH}/occupancy`) {
                api.monthReads += 1;
                return ok({ occupancy: [] });
            }
            const call = {
                method,
                path: pathname.replace(`${PATH}/units/`, '') + search,
                body: init?.body ? JSON.parse(String(init.body)) : undefined
            };
            api.calls.push(call);
            const other = await api.answer(call);
            if (other) return other;
            if (pathname.endsWith('/calendar-export')) {
                return ok({ active: false, issuedAt: null, rotatedAt: null });
            }
            return ok({ status: 'ok', connected: true, disconnected: true });
        })
    );
}

/** Gives `fetch` back. */
export function stopApi(): void {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
}

export async function renderPage(props: Partial<UnitCalendarSectionProps> = {}) {
    render(
        <UnitCalendarSection
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            publicationStatus="PUBLISHED"
            listingName="Las Acacias"
            {...props}
        />
    );
    await screen.findByText('Calendarios conectados');
    return userEvent.setup({ delay: null });
}

export const openButton = (name: string) =>
    screen.getByRole('button', { name: `Ver calendarios de ${name}` });
export const drawer = (name: string) =>
    screen.findByRole('dialog', { name: `Calendarios de ${name}` });
export const row = (provider: string) => screen.findByTestId(`calendar-provider-row-${provider}`);
export const writes = () => api.calls.filter(({ method }) => method !== 'GET');

/** Opens the calendars of Loft and waits for its rows. */
export async function openLoft() {
    const user = await renderPage();
    await user.click(openButton('Loft'));
    await row('AIRBNB');
    return user;
}

/** Types the address in the Airbnb row and sends it. */
export async function connectAirbnb(user: Awaited<ReturnType<typeof renderPage>>) {
    const airbnb = within(await row('AIRBNB'));
    await user.type(airbnb.getByRole('textbox'), FEED);
    await user.click(airbnb.getByRole('button', { name: 'Conectar' }));
    return airbnb;
}
