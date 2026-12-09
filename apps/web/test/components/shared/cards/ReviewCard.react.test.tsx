/**
 * @file ReviewCard.react.test.tsx
 * @description React Testing Library tests for the ReviewCard.tsx component
 * after the Badge migration (Phase 2). Asserts the entity badge is rendered
 * using the shared Badge primitive (clickable when an entity URL is known,
 * decorative otherwise) and that the old `.entityBadge` / `.entityBadgeLink`
 * CSS classes have been removed.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewCard } from '@/components/shared/cards/ReviewCard';
import type { ReviewCardData } from '@/data/types';

vi.mock('@/components/shared/cards/ReviewCard.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

vi.mock('@/components/shared/ui/Badge.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const baseReview: ReviewCardData = {
    id: 'r-1',
    quote: 'Excelente estadía, volveríamos sin dudarlo.',
    rating: 5,
    reviewerName: 'Carolina Rodríguez',
    reviewerOrigin: 'Buenos Aires, Argentina',
    date: '2024-03-15T10:00:00Z'
};

describe('ReviewCard (React) — entity header', () => {
    describe('accommodation review with entity URL', () => {
        it('renders the entity name as a link to the accommodation detail page', () => {
            const data: ReviewCardData = {
                ...baseReview,
                entityType: 'accommodation',
                entitySlug: 'hotel-aurora',
                entityName: 'Hotel Aurora'
            };
            render(
                <ReviewCard
                    data={data}
                    locale="es"
                />
            );
            const link = screen.getByRole('link', { name: /Ver Hotel Aurora/i });
            expect(link).toHaveAttribute('href', '/es/alojamientos/hotel-aurora/');
            expect(link.textContent).toBe('Hotel Aurora');
            expect(screen.getByText('Alojamiento')).toBeInTheDocument();
        });
    });

    describe('destination review with entity URL', () => {
        it('renders the entity name as a link to the destination detail page', () => {
            const data: ReviewCardData = {
                ...baseReview,
                entityType: 'destination',
                entitySlug: 'concepcion-del-uruguay',
                entityName: 'Concepción del Uruguay'
            };
            render(
                <ReviewCard
                    data={data}
                    locale="es"
                />
            );
            const link = screen.getByRole('link', { name: /Ver Concepción del Uruguay/i });
            expect(link).toHaveAttribute('href', '/es/destinos/concepcion-del-uruguay/');
            expect(screen.getByText('Destino')).toBeInTheDocument();
        });
    });

    describe('review without entity URL', () => {
        it('renders the entity name as plain heading text (no link) and keeps the type label', () => {
            const data: ReviewCardData = {
                ...baseReview,
                entityType: 'accommodation',
                entityName: 'Hotel Aurora'
                // no entitySlug → no link
            };
            render(
                <ReviewCard
                    data={data}
                    locale="es"
                />
            );
            expect(screen.queryByRole('link')).toBeNull();
            expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Hotel Aurora');
            expect(screen.getByText('Alojamiento')).toBeInTheDocument();
        });

        it('does not render any type label when entity type is missing', () => {
            render(
                <ReviewCard
                    data={baseReview}
                    locale="es"
                />
            );
            expect(screen.queryByText('Alojamiento')).toBeNull();
            expect(screen.queryByText('Destino')).toBeNull();
        });
    });

    describe('CSS module', () => {
        // Reads the CSS file directly because jsdom does not execute CSS.
        const cssSrc = readFileSync(
            resolve(__dirname, '../../../../src/components/shared/cards/ReviewCard.module.css'),
            'utf8'
        );

        it('removes the legacy `.entityBadge` rule', () => {
            expect(cssSrc).not.toMatch(/\.entityBadge\s*\{/);
        });

        it('removes the legacy `.entityBadgeLink` rule', () => {
            expect(cssSrc).not.toMatch(/\.entityBadgeLink\s*\{/);
        });

        it('defines the `.entityHeader` and `.entityNameLink` rules the markup uses', () => {
            expect(cssSrc).toMatch(/\.entityHeader\s*\{/);
            expect(cssSrc).toMatch(/\.entityNameLink\s*\{/);
        });
    });
});
