/**
 * @file MapSidebarCard.test.tsx
 * @description On mobile the whole card is a link, so its call to action must
 * not be a second link inside it (invalid HTML, logged as a nesting error).
 */

import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MapSidebarCard } from '../../../src/components/maps/MapSidebarCard';

const item = {
    id: 'a1',
    slug: 'cabana',
    name: 'Cabaña del Río',
    detailHref: '/es/alojamientos/cabana/',
    ctaLabel: 'Ver detalle',
    priceLabel: '$ 10.000'
};

const renderCard = ({ isMobile }: { readonly isMobile: boolean }) =>
    render(
        <ul>
            <MapSidebarCard
                item={item}
                isMobile={isMobile}
                isHovered={false}
                onCardHover={vi.fn()}
                locale="es"
                gatePlanNames={[]}
            />
        </ul>
    );

describe('MapSidebarCard call to action', () => {
    it('is plain text inside the card link on mobile', () => {
        const { container, getByText } = renderCard({ isMobile: true });
        expect(getByText('Ver detalle')).toBeInTheDocument();
        expect(container.querySelector('a a')).toBeNull();
    });

    it('is its own link on desktop', () => {
        const { getByText } = renderCard({ isMobile: false });
        expect(getByText('Ver detalle').closest('a')).toHaveAttribute('href', item.detailHref);
    });
});
