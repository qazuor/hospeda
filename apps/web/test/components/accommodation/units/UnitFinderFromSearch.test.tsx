/**
 * HOS-55 (AC-9.11 to AC-9.14): the finder on a page opened from a search.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markListingContactPanelReady } from '../../../../src/components/listing/contact/listing-contact-readiness';
import { onListingContactPanelOpen } from '../../../../src/lib/listing-contact/listing-contact-events';
import type { FreeUnitCounts } from '../../../../src/lib/units/unit-availability-api';
import { readFreeUnitCounts } from '../../../../src/lib/units/unit-availability-api';
import type { UnitFinderData } from '../../../../src/lib/units/unit-finder-data';
import { initUnitGroupConsult } from '../../../../src/lib/units/unit-group-consult';
import {
    ask,
    cards,
    combinations,
    DATA,
    press,
    renderFinder,
    settle,
    spinner,
    status
} from './unit-finder-fixture';

vi.mock('../../../../src/lib/units/unit-availability-api', () => ({ readFreeUnitCounts: vi.fn() }));
const readFree = vi.mocked(readFreeUnitCounts);

const GRILL = '00000000-0000-4000-8000-000000000001';
const SAUNA = '00000000-0000-4000-8000-000000000002';
const UNKNOWN = '00000000-0000-4000-8000-000000000009';
const DATES = 'checkIn=2027-01-10&checkOut=2027-01-14';
const TITLE = 'Para tus fechas: 10 al 14 de enero';

const COMPLEX: UnitFinderData = {
    ...DATA,
    groups: DATA.groups.map((group) => ({
        ...group,
        bedrooms: group.id === 'loft' ? 1 : 2,
        bathrooms: 1,
        amenityIds:
            group.id === 'loft' ? ['hasPool'] : group.id === 'six' ? [GRILL, SAUNA] : [GRILL]
    })),
    amenities: [{ id: GRILL, label: 'Parrilla' }],
    searchAmenities: [{ id: SAUNA, label: 'Sauna' }],
    quickAmenities: { hasPool: 'hasPool' }
};

/** 200 places. */
const LARGE: UnitFinderData = {
    ...COMPLEX,
    groups: COMPLEX.groups.slice(2).map((group) => ({ ...group, available: 50 }))
};

const free = (counts: Readonly<Record<string, number>>): FreeUnitCounts =>
    new Map(Object.entries(counts));
const flush = (): Promise<void> => act(async () => {});
const go = (hash: string): void => window.history.replaceState({ index: 3 }, '', `/x/${hash}`);
/** What the browser does when the visitor edits the address, or goes back or forward. */
const moveTo = (hash: string): void => {
    go(hash);
    act(() => {
        window.dispatchEvent(new Event('popstate'));
        window.dispatchEvent(new Event('hashchange'));
    });
};
const written = (): string => {
    act(() => vi.advanceTimersByTime(150));
    return decodeURIComponent(window.location.hash);
};
const isOn = (name: string): string | null =>
    screen.getByRole('button', { name }).getAttribute('aria-pressed');

async function openFrom(query: string, data: UnitFinderData = COMPLEX) {
    go(`#unidades?${query}`);
    const view = renderFinder(data);
    await flush();
    return view;
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-01T12:00:00Z') });
    sessionStorage.clear();
    readFree.mockReset();
    readFree.mockResolvedValue(free({ six: 2, loft: 2, four: 2 }));
});
afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    go('');
});

describe('what arrives from the search', () => {
    it('is set in the finder, which shows what meets it (AC-9.11)', async () => {
        await openFrom(
            `minGuests=8&maxPrice=100000&currency=ARS&minBedrooms=2&amenities=${GRILL}&${DATES}`
        );

        expect(spinner()).toHaveAttribute('aria-valuetext', '8 personas');
        expect(isOn('Parrilla')).toBe('true');
        expect(isOn('Mínimo 2 dormitorios')).toBe('true');
        expect(isOn('Hasta $\u00a0100.000')).toBe('true');
        expect(screen.getByText(TITLE)).toBeInTheDocument();
        expect(combinations()).toHaveLength(1);
        expect(combinations()[0]).toContain('2 Cabaña Coral');
        expect(document.querySelector('[type="date"]')).toBeNull();
        settle();
        expect(status()).toBe('Para 8 personas, combinando cabañas: 1 alternativa.');
    });

    it('offers an amenity outside the list, and a toggle of the search, only if asked for', async () => {
        await openFrom(`amenities=${SAUNA}`);
        expect(isOn('Sauna')).toBe('true');
        expect(screen.queryByRole('button', { name: 'Con pileta' })).toBeNull();
        expect(cards()).toEqual(['six']);

        moveTo('#unidades?hasPool=true');
        expect(screen.queryByRole('button', { name: 'Sauna' })).toBeNull();
        expect(isOn('Con pileta')).toBe('true');
        expect(cards()).toEqual(['loft']);
    });

    it('leaves out what the whole place has and a price in another currency', async () => {
        await openFrom(`minGuests=2&maxPrice=50&currency=USD&hasWifi=true&amenities=${UNKNOWN}`);

        expect(screen.queryByRole('group', { name: 'De tu búsqueda' })).toBeNull();
        expect(cards()).toEqual(['loft', 'four', 'six']);
    });

    it('ignores a fragment that cannot be read', async () => {
        await openFrom('minGuests=<b>8</b>&maxPrice=-1&checkIn=2026-12-01&checkOut=2026-12-05');

        expect(spinner()).toHaveAttribute('aria-valuetext', 'Sin indicar');
        expect(cards()).toEqual(['six', 'loft', 'four']);
        expect(readFree).not.toHaveBeenCalled();
    });

    it('says how many fit for 150 in a place for 200, without combinations (AC-9.14)', async () => {
        readFree.mockResolvedValue(free({ four: 50 }));
        initUnitGroupConsult({ document });
        const clearReady = markListingContactPanelReady({ panelId: 'panel' });
        const opened = vi.fn();
        const unsubscribe = onListingContactPanelOpen(opened);
        await openFrom(`minGuests=150&${DATES}`, LARGE);

        expect(screen.getByText('Entran hasta 200 personas.')).toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'Consultar igual' });
        expect(link).toHaveAttribute('data-unit-guests', '150');
        fireEvent.click(link);
        expect(opened).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                units: { guests: 150, checkIn: '2027-01-10', checkOut: '2027-01-14', items: [] }
            })
        );
        unsubscribe();
        clearReady();
        expect(combinations()).toEqual([]);
        expect(spinner()).toHaveAttribute('aria-valuemax', '150');
        press('Sumar una persona');
        expect(spinner()).toHaveAttribute('aria-valuenow', '150');
        press('Quitar una persona');
        expect(spinner()).toHaveAttribute('aria-valuenow', '100');
    });
});

describe('the dates', () => {
    it('suggest only what is free the whole stay (AC-9.12)', async () => {
        readFree.mockResolvedValue(free({ six: 1, four: 1 }));
        await openFrom(`minGuests=8&${DATES}`);

        expect(readFree).toHaveBeenCalledWith({
            accommodationId: 'listing',
            stay: { checkIn: '2027-01-10', checkOut: '2027-01-14' }
        });
        expect(combinations()).toHaveLength(1);
        expect(combinations()[0]).toContain('1 Cabaña Ceibo + 1 Cabaña Coral');
        expect(cards()).toEqual(['six', 'four']);
    });

    it('count only free units', async () => {
        readFree.mockResolvedValue(free({ six: 1 }));
        await openFrom(DATES);

        expect(screen.getByText('1 cabaña con lugar en esas fechas')).toBeInTheDocument();
    });

    it('can be removed, with the focus next to them (AC-9.12)', async () => {
        readFree.mockResolvedValue(free({ six: 1 }));
        const { container } = await openFrom(`minGuests=8&${DATES}`);
        const finder = container.querySelector('[data-unit-finder]');
        expect(finder).toHaveAttribute('data-unit-check-in', '2027-01-10');

        press('Quitar fechas');

        expect(screen.queryByText(TITLE)).toBeNull();
        expect(spinner()).toHaveFocus();
        expect(finder).not.toHaveAttribute('data-unit-check-in');
        expect(combinations()).toHaveLength(3);
        expect(written()).toBe('#unidades?minGuests=8');
    });

    it('claim nothing while they are checked', async () => {
        readFree.mockReturnValue(new Promise(() => {}));
        await openFrom(`minGuests=8&${DATES}`);

        expect(
            screen.getByText('Estamos revisando qué hay libre en esas fechas.')
        ).toBeInTheDocument();
        expect(cards()).toEqual(['six', 'loft', 'four']);
        expect(combinations()).toEqual([]);
        expect(document.body.textContent).not.toMatch(/lugar/i);
    });

    it.each([
        ['an answer that could not be read', () => readFree.mockResolvedValue(null)],
        ['a failure', () => readFree.mockRejectedValue(new Error('down'))]
    ])('never claim room after %s (AC-9.13)', async (_, fail) => {
        fail();
        await openFrom(`minGuests=8&${DATES}`);

        expect(
            screen.getByText('No pudimos revisar esas fechas. Consultale al anfitrión.')
        ).toBeInTheDocument();
        expect(combinations()[0]).toContain('Capacidad para 8');
        expect(document.body.textContent).not.toMatch(/lugar/i);
        expect(cards()).toEqual(['six', 'loft', 'four']);
        settle();
        expect(status()).toMatch(/^No pudimos revisar esas fechas/);
    });

    it('say when there is no room left, and still offer to ask', async () => {
        readFree.mockResolvedValue(free({ four: 1 }));
        await openFrom(`minGuests=8&maxPrice=100000&${DATES}`);

        expect(
            screen.getByText('Para esas fechas no queda lugar para 8 con esos filtros.')
        ).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Consultar igual' })).toBeInTheDocument();
        press('Quitar filtros');
        expect(screen.getByText('Para esas fechas no queda lugar para 8.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Quitar filtros' })).toBeNull();
    });

    it('drop a late answer to the previous ones', async () => {
        const answers: ((counts: FreeUnitCounts) => void)[] = [];
        readFree.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
        await openFrom(DATES);
        moveTo('#unidades?checkIn=2027-02-01&checkOut=2027-02-03');

        await act(async () => answers[1]?.(free({ loft: 1 })));
        await act(async () => answers[0]?.(free({ six: 2 })));

        expect(screen.getByText('Para tus fechas: 1 al 3 de febrero')).toBeInTheDocument();
        expect(cards()).toEqual(['loft']);
    });
});

describe('the address', () => {
    it('forgets a filter that was removed, and keeps the state of the router', async () => {
        await openFrom('minGuests=4&maxPrice=100000&currency=ARS');
        const chip = screen.getByRole('button', { name: 'Hasta $\u00a0100.000' });
        chip.focus();

        press('Hasta $\u00a0100.000');

        expect(chip).toHaveFocus();
        expect(chip).toHaveAttribute('aria-pressed', 'false');
        expect(written()).toBe('#unidades?minGuests=4');
        expect(window.history.state).toEqual({ index: 3 });
        press('Hasta $\u00a0100.000');
        expect(written()).toBe('#unidades?minGuests=4&maxPrice=100000&currency=ARS');
    });

    it('empties when everything is removed', async () => {
        await openFrom(`amenities=${GRILL}`);
        press('Parrilla');
        expect(written()).toBe('#unidades');
    });

    it('is left alone when it carries no search, or the visitor moved on', async () => {
        go('#contact');
        renderFinder(COMPLEX);
        ask(4);
        expect(written()).toBe('#contact');

        moveTo('#unidades?minGuests=8');
        moveTo('#contact');
        expect(spinner()).toHaveAttribute('aria-valuenow', '8');
        ask(3);
        expect(written()).toBe('#contact');
    });

    it('is followed back and forward', async () => {
        await openFrom('minGuests=8');

        moveTo('#unidades?minGuests=2');
        expect(spinner()).toHaveAttribute('aria-valuenow', '2');
        moveTo('');
        expect(spinner()).toHaveAttribute('aria-valuenow', '0');
        expect(cards()).toEqual(['six', 'loft', 'four']);
    });
});
