/**
 * @file WhatsNewPageList.sections.test.tsx
 * @description HOS-2985: each entry carries a section badge, the filter chips list
 * only the sections the account can see, and filtering keeps date order and the
 * "new" marker.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const markSeen = vi.fn();
const items = [
    {
        id: 'traveler-new',
        title: 'Traveler news',
        body: 'Body',
        publishedAt: '2026-12-09T00:00:00Z',
        seen: false,
        highlight: false,
        section: 'traveler'
    },
    {
        id: 'venue-new',
        title: 'Venue news',
        body: 'Body',
        publishedAt: '2026-12-08T00:00:00Z',
        seen: false,
        highlight: false,
        section: 'venue'
    },
    {
        id: 'traveler-old',
        title: 'Old traveler news',
        body: 'Body',
        publishedAt: '2026-12-01T00:00:00Z',
        seen: true,
        highlight: false,
        section: 'traveler'
    }
];
let current = items;

vi.mock('@/hooks/use-whats-new', () => ({
    useWhatsNew: () => ({ items: current, isLoading: false, error: null, markSeen })
}));

import { WhatsNewPageList } from '../../../src/components/account/WhatsNewPageList.client';

const titles = (container: HTMLElement) =>
    [...container.querySelectorAll('article h2')].map((node) => node.textContent);

describe('WhatsNewPageList sections (HOS-2985)', () => {
    beforeEach(() => {
        current = items;
        markSeen.mockClear();
    });

    it('shows a section badge on every entry', () => {
        const { container } = render(<WhatsNewPageList locale="es" />);

        const badges = [...container.querySelectorAll('[data-whats-new-section]')].map((node) => [
            node.getAttribute('data-whats-new-section'),
            node.textContent
        ]);
        expect(badges).toEqual([
            ['traveler', 'Viajero'],
            ['venue', 'Locales'],
            ['traveler', 'Viajero']
        ]);
    });

    it('offers chips only for the sections present, plus "all"', () => {
        render(<WhatsNewPageList locale="es" />);

        const group = screen.getByRole('group', { name: 'Filtrar novedades por sección' });
        const labels = within(group)
            .getAllByRole('button')
            .map((button) => button.textContent);
        expect(labels).toEqual(['Todas', 'Locales', 'Viajero']);
    });

    it('filters by section, keeping date order and the "new" marker', () => {
        const { container } = render(<WhatsNewPageList locale="es" />);

        fireEvent.click(screen.getByRole('button', { name: 'Viajero' }));

        expect(titles(container)).toEqual(['Traveler news', 'Old traveler news']);
        const articles = container.querySelectorAll('article');
        expect(articles[0]).not.toHaveAttribute('data-seen');
        expect(articles[1]).toHaveAttribute('data-seen', 'true');
        expect(within(articles[0] as HTMLElement).getByText('Nuevo')).toBeInTheDocument();
    });

    it('marks every unseen entry on arrival, whatever the section filter', () => {
        const { container } = render(<WhatsNewPageList locale="es" />);

        expect(markSeen).toHaveBeenCalledTimes(1);
        expect(markSeen).toHaveBeenCalledWith(
            expect.arrayContaining(['venue-new']) as readonly string[]
        );
        markSeen.mockClear();

        fireEvent.click(screen.getByRole('button', { name: 'Locales' }));
        expect(titles(container)).toEqual(['Venue news']);
        fireEvent.click(screen.getByRole('button', { name: 'Todas' }));

        expect(titles(container)).toEqual(['Traveler news', 'Venue news', 'Old traveler news']);
        expect(markSeen).not.toHaveBeenCalled();
    });

    it('shows no chips when the account sees a single section', () => {
        current = items.filter((item) => item.section === 'traveler');

        render(<WhatsNewPageList locale="es" />);

        expect(screen.queryByRole('group', { name: 'Filtrar novedades por sección' })).toBeNull();
    });
});
