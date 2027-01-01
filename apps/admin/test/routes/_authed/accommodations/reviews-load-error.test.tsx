/**
 * The reviews tab when the accommodation does not load (HOS-4158): it must not look like an
 * accommodation without reviews. Real route, layout and query; only the HTTP client is fake.
 */

import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { Route } from '@/routes/_authed/catalogo/alojamientos/$id_.reviews';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: object) => ({ options, useParams: () => ({ id: 'acc-1' }) })
}));
vi.mock('@/components/layout/PageTabs', () => ({ accommodationTabs: [], PageTabs: () => null }));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));

const DETAIL = '/api/v1/admin/accommodations/acc-1';
const NO_REVIEWS = 'admin-pages.accommodations.reviews.noReviews';
const RETRY = 'admin-common.listStates.retry';
/** The query retries a 500 three times, with a growing wait, before it gives up. */
const AFTER_RETRIES = { timeout: 15_000 };

let detail: unknown;

function renderTab() {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing route component');
    renderWithProviders(<Page />);
}

describe('reviews tab of an accommodation that did not load', () => {
    beforeEach(() => {
        fetchApi.mockReset().mockImplementation(async ({ path }: { readonly path: string }) => {
            if (path !== DETAIL) return { data: { data: { items: [] } } };
            if (detail instanceof Error) throw detail;
            return { data: { success: true, data: detail } };
        });
    });

    it('should show the failure of a 500 and recover on retry', async () => {
        detail = new ApiError('Internal error', { status: 500 });
        renderTab();

        const retry = await screen.findByRole('button', { name: RETRY }, AFTER_RETRIES);
        expect(screen.getByRole('alert')).toHaveTextContent(
            'admin-common.detailStates.loadErrorTitle'
        );
        expect(screen.queryByText(NO_REVIEWS)).not.toBeInTheDocument();

        detail = { id: 'acc-1', ownerId: 'owner-1', name: 'Hotel Sol', reviewsCount: 0 };
        fireEvent.click(retry);

        expect(await screen.findByText(NO_REVIEWS)).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }, 20_000);

    it('should say that a 404 was not found, without a retry', async () => {
        detail = new ApiError('Not found', { status: 404 });
        renderTab();

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'admin-common.detailStates.notFound'
        );
        expect(screen.queryByRole('button', { name: RETRY })).not.toBeInTheDocument();
        expect(screen.queryByText(NO_REVIEWS)).not.toBeInTheDocument();
    });
});
