import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route as VenueRoute } from '../../../src/routes/_authed/catalogo/comer-y-salir/$id_.reviews';
import { Route as ExperienceRoute } from '../../../src/routes/_authed/catalogo/experiencias/$id_.reviews';

const { fetchApi, listingId } = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    listingId: '550e8400-e29b-41d4-a716-446655440000'
}));

vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, locale: 'en' })
}));
vi.mock('@/hooks/use-user-permissions', async () => {
    const { PermissionEnum } = await import('@repo/schemas');
    return {
        useUserPermissions: () => [
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.VENUE_MODERATE_REVIEW,
            PermissionEnum.EXPERIENCE_MODERATE_REVIEW
        ]
    };
});
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: (path: string) => (options: object) => ({
        path,
        options,
        useParams: () => ({ id: listingId })
    }),
    useLocation: () => ({ pathname: '/' }),
    Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
        <a
            href={to}
            {...props}
        >
            {children}
        </a>
    )
}));

const review = {
    id: 'review-1',
    title: 'Review headline',
    content: 'Visitor review text',
    reviewerName: 'Ana',
    overallRating: 4.5,
    moderationState: 'PENDING',
    rating: null
};

function pageResponse({ items, total }: { items: readonly unknown[]; total: number }) {
    return {
        data: {
            data: {
                items,
                pagination: { page: 1, pageSize: 20, total, totalPages: Math.ceil(total / 20) }
            }
        }
    };
}

describe.each([
    { segment: 'venues', idParam: 'venueId', route: VenueRoute },
    { segment: 'experiences', idParam: 'experienceId', route: ExperienceRoute }
])('$segment review moderation route', ({ segment, idParam, route }) => {
    const base = `/api/v1/admin/${segment}/reviews`;

    beforeEach(() => {
        fetchApi.mockReset();
    });

    function renderRoute() {
        const Page = route.options.component;
        if (!Page) throw new Error('Missing route component');
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        );
    }

    it('renders both queues and scopes filter and pagination requests to the listing', async () => {
        fetchApi.mockImplementation(async ({ path }: { path: string }) =>
            path.startsWith(`${base}/replies?`)
                ? pageResponse({
                      items: [
                          {
                              id: 'reply-1',
                              reviewId: review.id,
                              reviewerName: review.reviewerName,
                              reviewTitle: review.title,
                              reviewAverageRating: review.overallRating,
                              content: 'Visible owner reply',
                              moderationState: 'APPROVED'
                          }
                      ],
                      total: 1
                  })
                : pageResponse({ items: [review], total: 21 })
        );
        renderRoute();

        expect(await screen.findByText(review.content)).toBeVisible();
        expect(
            within(screen.getByText(review.content).closest('li') as HTMLElement).getByText('4.5 ★')
        ).toBeVisible();
        expect(await screen.findByText('Visible owner reply')).toBeVisible();
        expect(fetchApi).toHaveBeenCalledWith({
            path: `${base}?page=1&pageSize=20&${idParam}=${listingId}`
        });
        expect(fetchApi).toHaveBeenCalledWith({
            path: `${base}/replies?listingId=${listingId}&page=1&pageSize=20`
        });
        expect(screen.getByRole('tab', { name: 'admin-tabs.reviews' })).toHaveAttribute(
            'href',
            `/catalogo/${segment === 'venues' ? 'comer-y-salir' : 'experiencias'}/${listingId}/reviews`
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'admin-pages.listingReviewReplies.pagination.next' })
        );
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `${base}?page=2&pageSize=20&${idParam}=${listingId}`
            })
        );
        fireEvent.change(
            screen.getByRole('combobox', { name: 'admin-pages.listingReviews.filter' }),
            { target: { value: 'REJECTED' } }
        );
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `${base}?page=1&pageSize=20&status=REJECTED&${idParam}=${listingId}`
            })
        );
    });

    it.each([
        ['approve', 'APPROVED'],
        ['reject', 'REJECTED']
    ])('can %s a review and refreshes the list', async (action, decision) => {
        let moderationState = review.moderationState;
        fetchApi.mockImplementation(async ({ path, method }: { path: string; method?: string }) => {
            if (method === 'POST') {
                moderationState = decision;
                return { data: { data: { ...review, moderationState } } };
            }
            if (path.startsWith(`${base}/replies?`)) return pageResponse({ items: [], total: 0 });
            return pageResponse({ items: [{ ...review, moderationState }], total: 1 });
        });
        renderRoute();

        const button = await screen.findByRole('button', {
            name: `admin-pages.listingReviews.${action}`
        });
        fireEvent.change(
            screen.getByRole('textbox', { name: 'admin-pages.listingReviewReplies.reasonAria' }),
            { target: { value: '  Checked by staff  ' } }
        );
        fireEvent.click(button);

        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith({
                path: `${base}/${review.id}/moderate`,
                method: 'POST',
                body: { decision, reason: 'Checked by staff' },
                schema: expect.anything()
            })
        );
        const card = within(screen.getByText(review.content).closest('li') as HTMLElement);
        expect(
            await card.findByText(
                `admin-pages.listingReviewReplies.state${decision === 'APPROVED' ? 'Approved' : 'Rejected'}`
            )
        ).toBeVisible();
        expect(button).toBeDisabled();
    });

    it('distinguishes a failed review request from an empty list', async () => {
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.startsWith(`${base}/replies?`)) return pageResponse({ items: [], total: 0 });
            throw new Error('Unavailable');
        });
        renderRoute();

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'admin-pages.listingReviews.loadError'
        );
        expect(screen.queryByText('admin-pages.listingReviews.empty')).not.toBeInTheDocument();
    });
});
