/**
 * HOS-55 (US-9, AC-22.6): the finder over the cards the server drew, with keyboard and reader.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnitFinder } from '../../../../src/components/accommodation/units/UnitFinder.client';
import type { SupportedLocale } from '../../../../src/lib/i18n';
import type { UnitFinderData } from '../../../../src/lib/units/unit-finder-data';

const DATA: UnitFinderData = {
    groups: [
        {
            id: 'six',
            name: 'Cabaña Ceibo',
            capacity: 6,
            priceMinor: 130_000_00,
            available: 2,
            saleMode: 'UNIT',
            amenityIds: ['grill', 'tub']
        },
        {
            id: 'loft',
            name: 'Loft',
            capacity: 2,
            priceMinor: 70_000_00,
            available: 2,
            saleMode: 'UNIT',
            amenityIds: ['balcony']
        },
        {
            id: 'four',
            name: 'Cabaña Coral',
            capacity: 4,
            priceMinor: 95_000_00,
            available: 2,
            saleMode: 'UNIT',
            amenityIds: ['grill']
        }
    ],
    currency: 'ARS',
    amenities: [
        { id: 'grill', label: 'Parrilla' },
        { id: 'tub', label: 'Hidromasaje' },
        { id: 'balcony', label: 'Balcón' }
    ],
    noun: { singular: 'cabaña', plural: 'cabañas', gender: 'feminine' },
    hasDorms: false,
    hasWholeUnits: true
};

const HOSTEL: UnitFinderData = {
    ...DATA,
    groups: [
        {
            id: 'dorm',
            name: 'Dormi mixto',
            capacity: 6,
            priceMinor: 15_000_00,
            available: 1,
            saleMode: 'BED',
            amenityIds: []
        },
        {
            id: 'private',
            name: 'Doble',
            nameLang: 'es-AR',
            capacity: 2,
            priceMinor: 40_000_00,
            available: 1,
            saleMode: 'UNIT',
            amenityIds: []
        }
    ],
    amenities: [],
    noun: { singular: 'habitación', plural: 'habitaciones', gender: 'feminine' },
    hasDorms: true
};

/** The section as the server sends it: the finder, and a list React knows nothing about. */
function renderFinder(data: UnitFinderData = DATA, locale: SupportedLocale = 'es') {
    const section = document.createElement('section');
    section.innerHTML = `<div></div><ul>${data.groups
        .map(
            ({ id }) =>
                `<li><article data-unit-group-id="${id}"><a href="#contact" data-unit-group-id="${id}">${id}</a></article></li>`
        )
        .join('')}</ul>`;
    document.body.append(section);
    const container = section.firstElementChild as HTMLElement;
    return render(
        <UnitFinder
            data={data}
            panelId="panel"
            locale={locale}
        />,
        { container }
    );
}

const cards = (): readonly string[] =>
    [...document.querySelectorAll<HTMLElement>('li:not([hidden]) > article')].map(
        (card) => card.dataset.unitGroupId ?? ''
    );
const spinner = (): HTMLElement => screen.getByRole('spinbutton', { name: '¿Cuántos son?' });
const status = (): string =>
    document.querySelector('[aria-live="polite"]')?.textContent ?? 'no live region';
const settle = (): void => act(() => vi.advanceTimersByTime(600));
const press = (name: string): void => {
    fireEvent.click(screen.getByRole('button', { name }));
};
function ask(guests: number): void {
    fireEvent.keyDown(spinner(), { key: 'Home' });
    for (let i = 0; i < guests; i++) fireEvent.keyDown(spinner(), { key: 'ArrowUp' });
}
/** Intl separates the currency sign with a no-break space. */
const combinations = (): readonly string[] =>
    [...document.querySelectorAll('[data-unit-combination]')].map((node) =>
        (node.textContent ?? '').replace(/\s/g, ' ')
    );

beforeEach(() => {
    vi.useFakeTimers();
});
afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
});

describe('UnitFinder', () => {
    it('starts without a number, with every card and nothing announced', () => {
        renderFinder();
        settle();

        expect(spinner()).toHaveAttribute('aria-valuetext', 'Sin indicar');
        expect(cards()).toEqual(['six', 'loft', 'four']);
        expect(status()).toBe('');
    });

    it('works with the keyboard, inside its limits', () => {
        renderFinder();
        const keys = (key: string): string | null => {
            fireEvent.keyDown(spinner(), { key });
            return spinner().getAttribute('aria-valuetext');
        };

        expect(spinner()).toHaveAttribute('tabindex', '0');
        expect(keys('ArrowDown')).toBe('Sin indicar');
        expect(keys('ArrowUp')).toBe('1 persona');
        expect(keys('PageUp')).toBe('6 personas');
        expect(keys('End')).toBe('25 personas');
        expect(keys('ArrowUp')).toBe('25 personas');
        expect(keys('Home')).toBe('Sin indicar');
    });

    it('has a name on each button, and says which one does nothing', () => {
        renderFinder();

        expect(screen.getByRole('button', { name: 'Quitar una persona' })).toHaveAttribute(
            'aria-disabled',
            'true'
        );
        press('Sumar una persona');
        press('Sumar una persona');
        press('Quitar una persona');

        expect(spinner()).toHaveAttribute('aria-valuenow', '1');
    });

    it('leaves only the units that are enough, cheapest first, and hides the rest (AC-9.1)', () => {
        renderFinder();

        ask(4);

        expect(cards()).toEqual(['four', 'six']);
        expect(screen.queryByRole('link', { name: 'loft' })).toBeNull();
        expect(screen.getByText('4 cabañas para 4 personas')).toBeInTheDocument();
        expect(combinations()).toEqual([]);

        fireEvent.keyDown(spinner(), { key: 'Home' });
        expect(cards()).toEqual(['six', 'loft', 'four']);
    });

    it('announces the result once, when the visitor stops', () => {
        renderFinder();
        const heard: string[] = [];
        const region = document.querySelector('[aria-live="polite"]') as Element;
        const read = (): void => {
            if (heard.at(-1) !== status()) heard.push(status());
        };
        read();

        for (let i = 0; i < 4; i++) {
            press('Sumar una persona');
            act(() => vi.advanceTimersByTime(200));
            read();
        }
        settle();
        read();

        expect(heard).toEqual(['', '4 cabañas para 4 personas']);
        expect(document.querySelector('[aria-live="polite"]')).toBe(region);
    });

    it('suggests combinations with their total, over every card (AC-9.2)', () => {
        renderFinder();

        ask(8);
        settle();

        expect(
            screen.getByRole('heading', { name: 'Para 8 personas, combinando cabañas' })
        ).toBeInTheDocument();
        expect(combinations()).toEqual([
            '2 Cabaña CoralLugar justo para 8, la más económica$ 190.000 por noche en totalConsultar',
            '1 Cabaña Ceibo + 1 LoftLugar justo para 8$ 200.000 por noche en totalConsultar',
            '1 Cabaña Ceibo + 1 Cabaña CoralLugar para 10$ 225.000 por noche en totalConsultar'
        ]);
        expect(screen.getByRole('heading', { name: 'Una por una' })).toBeInTheDocument();
        expect(cards()).toEqual(['six', 'loft', 'four']);
        expect(status()).toBe('Para 8 personas, combinando cabañas: 3 alternativas.');
    });

    it('tells the consult link of a combination its units and people', () => {
        renderFinder();

        ask(8);

        const link = screen.getByRole('link', {
            name: 'Consultar por 1 Cabaña Ceibo + 1 Loft'
        });
        expect(link).toHaveAttribute('href', '#contact');
        expect(link).toHaveAttribute('data-unit-group-consult');
        expect(link).toHaveAttribute('data-panel-id', 'panel');
        expect(link).toHaveAttribute('data-unit-guests', '8');
        expect(JSON.parse(link.getAttribute('data-unit-items') ?? '')).toEqual([
            { groupId: 'six', count: 1 },
            { groupId: 'loft', count: 1 }
        ]);
    });

    it('says how many fit and still offers to ask (AC-9.6)', () => {
        renderFinder();

        ask(25);

        expect(screen.getByText('Entran hasta 24 personas.')).toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'Consultar igual' });
        expect(link).toHaveAttribute('data-unit-guests', '25');
        expect(link).not.toHaveAttribute('data-unit-items');
    });

    it('takes the filters off and keeps the focus next to them (AC-9.7)', () => {
        renderFinder();

        press('Hidromasaje');
        expect(screen.getByRole('button', { name: 'Hidromasaje' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        expect(screen.getByText('2 cabañas con esos filtros')).toBeInTheDocument();
        press('Balcón');
        expect(screen.getByText('Ninguna cabaña tiene todo eso junto.')).toBeInTheDocument();
        expect(cards()).toEqual([]);

        press('Quitar filtros');

        expect(screen.getByRole('group', { name: 'Que tenga' })).toHaveFocus();
        expect(cards()).toEqual(['six', 'loft', 'four']);
        settle();
        expect(status()).toBe('Estás viendo todas las opciones.');
    });

    it('combines only units with the amenities, and says when they are not enough (AC-9.8)', () => {
        renderFinder();

        press('Hidromasaje');
        ask(8);
        expect(combinations()).toHaveLength(1);
        expect(combinations()[0]).toContain('2 Cabaña Ceibo');
        expect(cards()).toEqual(['six']);

        ask(13);
        expect(
            screen.getByText('No hay lugar para 13 personas con esos filtros.')
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Quitar filtros' })).toBeInTheDocument();
    });

    it('takes single beds of a dorm, and marks the language of a name (AC-9.9)', () => {
        renderFinder(HOSTEL);

        expect(screen.queryByRole('group')).toBeNull();
        ask(7);

        expect(
            screen.getByRole('heading', {
                name: 'Para 7 personas, combinando camas y habitaciones'
            })
        ).toBeInTheDocument();
        expect(combinations()[0]).toBe(
            '5 camas en Dormi mixto + 1 DobleLugar justo para 7, la más económica$ 115.000 por noche en totalConsultar'
        );
        const [option] = document.querySelectorAll<HTMLElement>('[data-unit-combination]');
        expect(within(option as HTMLElement).getByText('Doble')).toHaveAttribute('lang', 'es-AR');
        ask(2);
        expect(screen.getByText('2 alternativas para 2 personas')).toBeInTheDocument();
    });

    it('shows no total when a price is missing', () => {
        const [six, loft] = DATA.groups as [(typeof DATA.groups)[0], (typeof DATA.groups)[0]];
        renderFinder({ ...DATA, groups: [{ ...six, priceMinor: null }, loft] });

        ask(8);

        expect(combinations().length).toBeGreaterThan(0);
        expect(combinations().join()).not.toMatch(/\$|en total|económica/);
    });

    it('puts every card back when it goes away', () => {
        const { unmount } = renderFinder();
        ask(4);

        unmount();

        expect(cards()).toEqual(['six', 'loft', 'four']);
    });

    it.each([
        ['en', 'For 8 people, combining cabañas', 'Inquire anyway'],
        ['pt', 'Para 8 pessoas, combinando cabañas', 'Consultar mesmo assim']
    ] as const)('speaks %s', (locale, title, consult) => {
        renderFinder(DATA, locale);
        const value = screen.getByRole('spinbutton');

        for (let i = 0; i < 8; i++) fireEvent.keyDown(value, { key: 'ArrowUp' });
        expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
        fireEvent.keyDown(value, { key: 'End' });

        expect(screen.getByRole('link', { name: consult })).toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/MISSING|\{\{|undefined/);
    });
});
