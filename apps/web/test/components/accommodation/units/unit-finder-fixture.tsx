/** What the tests of the unit finder share (HOS-55). */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { UnitFinder } from '../../../../src/components/accommodation/units/UnitFinder.client';
import type { SupportedLocale } from '../../../../src/lib/i18n';
import type { UnitFinderData } from '../../../../src/lib/units/unit-finder-data';

export const DATA: UnitFinderData = {
    accommodationId: 'listing',
    groups: [
        {
            id: 'six',
            name: 'Cabaña Ceibo',
            capacity: 6,
            priceMinor: 130_000_00,
            bedrooms: null,
            bathrooms: null,
            available: 2,
            saleMode: 'UNIT',
            amenityIds: ['grill', 'tub']
        },
        {
            id: 'loft',
            name: 'Loft',
            capacity: 2,
            priceMinor: 70_000_00,
            bedrooms: null,
            bathrooms: null,
            available: 2,
            saleMode: 'UNIT',
            amenityIds: ['balcony']
        },
        {
            id: 'four',
            name: 'Cabaña Coral',
            capacity: 4,
            priceMinor: 95_000_00,
            bedrooms: null,
            bathrooms: null,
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
    searchAmenities: [],
    quickAmenities: {},
    noun: { singular: 'cabaña', plural: 'cabañas', gender: 'feminine' },
    hasDorms: false
};

export const HOSTEL: UnitFinderData = {
    ...DATA,
    groups: [
        {
            id: 'dorm',
            name: 'Dormi mixto',
            capacity: 6,
            priceMinor: 15_000_00,
            bedrooms: null,
            bathrooms: null,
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
            bedrooms: null,
            bathrooms: null,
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
export function renderFinder(data: UnitFinderData = DATA, locale: SupportedLocale = 'es') {
    const section = document.createElement('section');
    section.innerHTML = `<div></div><ul>${data.groups
        .map(
            ({ id }) =>
                `<li><article data-unit-group-id="${id}"><h3>${id}</h3><a href="#contact" data-unit-group-id="${id}">${id}</a></article></li>`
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

export const cards = (): readonly string[] =>
    [...document.querySelectorAll<HTMLElement>('li:not([hidden]) > article')].map(
        (card) => card.dataset.unitGroupId ?? ''
    );
export const spinner = (): HTMLElement => screen.getByRole('spinbutton', { name: '¿Cuántos son?' });
export const status = (): string =>
    document.querySelector('[aria-live="polite"]')?.textContent ?? 'no live region';
export const settle = (): void => act(() => vi.advanceTimersByTime(600));
export const press = (name: string): void => {
    fireEvent.click(screen.getByRole('button', { name }));
};
export function ask(guests: number): void {
    fireEvent.keyDown(spinner(), { key: 'Home' });
    for (let i = 0; i < guests; i++) fireEvent.keyDown(spinner(), { key: 'ArrowUp' });
}
/** Intl separates the currency sign with a no-break space. */
export const combinations = (): readonly string[] =>
    [...document.querySelectorAll('[data-unit-combination]')].map((node) =>
        (node.textContent ?? '').replace(/\s/g, ' ')
    );
