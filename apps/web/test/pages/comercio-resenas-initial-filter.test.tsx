/**
 * @file comercio-resenas-initial-filter.test.tsx
 * @description HOS-3117: the «reseñas por responder» pending item links to
 * `/mi-cuenta/comercio/<vertical>/resenas/?filtro=sin-responder`. The page must read that
 * REAL URL and the panel must then ask the API for the unanswered reviews only.
 *
 * `.astro` frontmatter cannot render in Vitest, so the page is covered in two halves: the
 * helper the page calls is fed real URLs and its result is rendered into the real panel,
 * and a source check pins that the page calls the helper with `Astro.url` and passes the
 * result to the panel.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
    listReceived: vi.fn(),
    listReceivedByOwner: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn()
}));
vi.mock('../../src/lib/api/endpoints-protected-review-replies', () => ({
    listingReviewRepliesApi: api
}));

import { ListingReviewsPanel } from '../../src/components/account/ListingReviewsPanel.client';
import { readReviewsInitialFilter } from '../../src/lib/account/reviews-initial-filter';

const PAGE = resolve(
    __dirname,
    '../../src/pages/[lang]/mi-cuenta/comercio/[vertical]/resenas.astro'
);
const REVIEW = {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Excelente',
    content: 'Se come muy bien.',
    averageRating: 4.5,
    createdAt: '2026-11-01T10:00:00Z',
    reviewerName: 'Ana P.',
    reply: null
};

beforeEach(() => {
    vi.clearAllMocks();
    api.listReceivedByOwner.mockResolvedValue({
        ok: true,
        data: { items: [REVIEW], total: 1, canRespond: true }
    });
});

describe('the pending item link reaches the panel as «Sin responder»', () => {
    it.each([
        'venue',
        'experience'
    ] as const)('%s: ?filtro=sin-responder opens the unanswered list', async (vertical) => {
        const url = new URL(
            `https://hospeda.com.ar/es/mi-cuenta/comercio/${vertical}/resenas/?filtro=sin-responder`
        );

        render(
            <ListingReviewsPanel
                locale="es"
                vertical={vertical}
                initialFilter={readReviewsInitialFilter({ url })}
            />
        );
        await screen.findByText('Se come muy bien.');

        expect(api.listReceivedByOwner).toHaveBeenCalledWith(
            expect.objectContaining({ vertical, unanswered: true })
        );
        expect(api.listReceivedByOwner).not.toHaveBeenCalledWith(
            expect.objectContaining({ unanswered: false })
        );
    });

    it.each([
        'https://hospeda.com.ar/es/mi-cuenta/comercio/venue/resenas/',
        'https://hospeda.com.ar/es/mi-cuenta/comercio/venue/resenas/?filtro=otro',
        'https://hospeda.com.ar/es/mi-cuenta/comercio/venue/resenas/?filtro='
    ])('opens the full list for %s', async (href) => {
        render(
            <ListingReviewsPanel
                locale="es"
                vertical="venue"
                initialFilter={readReviewsInitialFilter({ url: new URL(href) })}
            />
        );
        await screen.findByText('Se come muy bien.');

        expect(api.listReceivedByOwner).toHaveBeenCalledWith(
            expect.objectContaining({ unanswered: false })
        );
    });

    it('the page feeds the request URL to the helper and its result to the panel', () => {
        const src = readFileSync(PAGE, 'utf8');

        expect(src).toContain('readReviewsInitialFilter({ url: Astro.url })');
        expect(src).toMatch(/<ListingReviewsPanel[^>]*initialFilter=\{initialFilter\}/);
    });
});
