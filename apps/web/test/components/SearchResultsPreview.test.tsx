import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SearchResultsPreview } from '@/components/ai-search/SearchResultsPreview';

describe('SearchResultsPreview', () => {
    it('renders named detail links and falls back for both absent and broken photos', () => {
        const fallbackImageUrl = '/assets/images/placeholder-venue.svg';
        render(
            <SearchResultsPreview
                locale="en"
                vertical="venue"
                href="/en/comer-y-salir/"
                state={{
                    kind: 'ready',
                    items: [
                        {
                            name: 'La Esquina',
                            detail: 'Bar',
                            href: '/en/comer-y-salir/esquina/',
                            imageUrl: '/photo.jpg',
                            fallbackImageUrl
                        },
                        {
                            name: 'El Puerto',
                            detail: 'Restaurant',
                            href: '/en/comer-y-salir/puerto/',
                            imageUrl: null,
                            fallbackImageUrl
                        }
                    ]
                }}
            />
        );

        const list = within(screen.getByRole('list', { name: 'Results preview' }));
        const images = list.getAllByAltText('');
        expect(images.map((image) => image.getAttribute('src'))).toEqual([
            '/photo.jpg',
            fallbackImageUrl
        ]);
        const photo = images[0] as HTMLImageElement;
        fireEvent.error(photo);

        expect(photo.getAttribute('src')).toBe(fallbackImageUrl);
        expect(list.getByRole('link', { name: 'La Esquina' }).getAttribute('href')).toBe(
            '/en/comer-y-salir/esquina/'
        );
        expect(list.getByRole('link', { name: 'El Puerto' }).getAttribute('href')).toBe(
            '/en/comer-y-salir/puerto/'
        );
        expect(list.getByText('Restaurant')).toBeDefined();
        expect(screen.getByRole('link', { name: 'See all' }).getAttribute('href')).toBe(
            '/en/comer-y-salir/'
        );
    });

    it('updates the live status without stealing focus', () => {
        const href = '/pt/experiencias/';
        const { rerender } = render(
            <SearchResultsPreview
                locale="pt"
                vertical="experience"
                href={href}
                state={{ kind: 'idle' }}
            />
        );
        const link = screen.getByRole('link', { name: 'Ver tudo' });
        link.focus();

        rerender(
            <SearchResultsPreview
                locale="pt"
                vertical="experience"
                href={href}
                state={{ kind: 'loading' }}
            />
        );

        expect(screen.getByRole('status').textContent).toBe('Carregando a prévia dos resultados…');
        expect(document.activeElement).toBe(link);
    });

    it.each([
        ['accommodation', '/es/alojamientos/', 'Limpiar filtros y ver todos los alojamientos'],
        ['venue', '/es/comer-y-salir/', 'Limpiar filtros y ver todos los locales'],
        ['experience', '/es/experiencias/', 'Limpiar filtros y ver todas las experiencias']
    ] as const)('%s: an empty preview links to the unfiltered listing (P-402)', (vertical, path, label) => {
        render(
            <SearchResultsPreview
                locale="es"
                vertical={vertical}
                href={`${path}?q=nada`}
                state={{ kind: 'ready', items: [] }}
            />
        );

        expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe(path);
    });
});
