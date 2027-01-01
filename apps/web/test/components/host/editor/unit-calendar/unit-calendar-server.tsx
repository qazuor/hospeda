/**
 * @file unit-calendar-server.tsx
 * @description The calendar that the tests of the dialogs of units share (HOS-55, U8.2): only
 * `fetch` is replaced, by one that takes and frees nights with the rules and the body schema of the
 * API.
 */

import {
    OccupancySourceEnum,
    type OwnerUnits,
    type UnitOccupancyBatchHttpBody,
    UnitOccupancyBatchHttpBodySchema
} from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { AccountToastRegion } from '@/components/account/ui/AccountToastRegion';
import {
    UnitCalendarSection,
    type UnitCalendarSectionProps
} from '@/components/host/editor/unit-calendar/UnitCalendarSection.client';
import { clearToasts } from '@/store/toast-store';
import {
    CALENDARS_PATH,
    LISTING,
    nightsOf,
    noCalendars,
    PATH,
    type Stay,
    TWELVE,
    unitsOf
} from './unit-calendar-fixtures';

const { MANUAL } = OccupancySourceEnum;

/** The fake API. Each test starts with a new one: see {@link startServer}. */
export const server: {
    groups: OwnerUnits['groups'];
    nights: ReturnType<typeof nightsOf>;
    /** The bodies of every change asked for. */
    changes: UnitOccupancyBatchHttpBody[];
    /** Runs instead of the change, when a test needs another answer. */
    onChange: (() => Promise<Response>) | null;
    monthReads: number;
    /** Holds the next readings of the month, when a test has to act before they end. */
    holdMonth: Promise<void> | null;
} = { groups: [], nights: [], changes: [], onChange: null, monthReads: 0, holdMonth: null };

export const refuse = (status: number, error: Record<string, unknown>) =>
    Response.json({ success: false, error: { message: 'x', ...error } }, { status });

/** `POST /units/occupancy/batch`, as the API does it. */
export function applyChange(body: UnitOccupancyBatchHttpBody): Response {
    const { unitIds, from, to, action, note } = body;
    const inRange = (night: (typeof server.nights)[number]) =>
        unitIds.includes(night.unitId) && from <= night.date && night.date < to;
    if (action === 'block') {
        const names = new Map(
            server.groups.flatMap(({ units }) => units.map((u) => [u.id, u.name]))
        );
        const units = unitIds
            .map((unitId) => ({
                unitId,
                name: names.get(unitId),
                dates: server.nights
                    .filter((night) => night.unitId === unitId && inRange(night))
                    .map(({ date }) => date)
            }))
            .filter(({ dates }) => dates.length > 0);
        if (units.length > 0) {
            return refuse(409, { code: 'UNIT_DATES_TAKEN', details: { units } });
        }
        server.nights = [
            ...server.nights,
            ...nightsOf(unitIds.map((unitId) => ({ unitId, from, to, note: note ?? undefined })))
        ];
    } else {
        server.nights = server.nights.filter((night) => night.source !== MANUAL || !inRange(night));
    }
    return Response.json({ success: true, data: { occupancy: server.nights.filter(inRange) } });
}

/** Starts over, and puts the clock at 23:30 of 5 January 2026. */
export function startServer(): void {
    server.groups = TWELVE;
    server.nights = [];
    server.changes = [];
    server.onChange = null;
    server.monthReads = 0;
    server.holdMonth = null;
    window.sessionStorage.clear();
    clearToasts();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 5, 23, 30) });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init?: RequestInit) => {
            const { pathname, searchParams } = new URL(String(input), 'http://localhost');
            if (pathname === `${PATH}/units/occupancy/batch` && init?.method === 'POST') {
                const body = UnitOccupancyBatchHttpBodySchema.parse(JSON.parse(String(init.body)));
                server.changes.push(body);
                return server.onChange ? server.onChange() : applyChange(body);
            }
            if (pathname === CALENDARS_PATH) return noCalendars();
            if (pathname === `${PATH}/units`) {
                return Response.json({ success: true, data: unitsOf(server.groups) });
            }
            server.monthReads += 1;
            await server.holdMonth;
            const from = String(searchParams.get('from'));
            const to = String(searchParams.get('to'));
            // The API refuses a longer range (`MAX_MULTI_UNIT_RANGE_DAYS`).
            if (Date.parse(to) - Date.parse(from) > 62 * 86_400_000) {
                return refuse(400, { code: 'VALIDATION_ERROR' });
            }
            const occupancy = server.nights.filter(({ date }) => from <= date && date < to);
            return Response.json({ success: true, data: { occupancy } });
        })
    );
}

/** Gives the clock and `fetch` back. */
export function stopServer(): void {
    vi.useRealTimers();
    vi.unstubAllGlobals();
}

export async function renderCalendar({
    stays = [],
    ...props
}: Partial<UnitCalendarSectionProps> & { readonly stays?: readonly Stay[] } = {}) {
    server.nights = nightsOf(stays);
    render(
        <>
            <UnitCalendarSection
                locale="es"
                accommodationId={LISTING}
                family="COMPLEX"
                unitNoun="CABIN"
                publicationStatus="PUBLISHED"
                {...props}
            />
            <AccountToastRegion locale={props.locale ?? 'es'} />
        </>
    );
    await screen.findByRole('grid');
    return userEvent.setup({ delay: null });
}

export type User = ReturnType<typeof userEvent.setup>;

export const button = (name: string | RegExp) => screen.getByRole('button', { name });
export const dialog = (name: string) => screen.getByRole('dialog', { name });
export const checkbox = (name: string | RegExp) => screen.getByRole('checkbox', { name });
export const setDate = (name: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });

/** Opens a day and, from it, the form. */
export async function openForm({ user, day = /^10 de enero/ }: { user: User; day?: RegExp }) {
    await user.click(button(day));
    await user.click(button(/^Marcar /));
}
