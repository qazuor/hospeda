/**
 * @file ExperienceReviews.test.tsx
 * @description RTL tests for the ExperienceReviews React island (SPEC-240 T-028).
 *
 * Covers:
 * - Renders initial reviews
 * - Empty state when no reviews provided
 * - "Load more" button absent when no more pages
 * - SPEC-228 T-022: "Load more" button shows Spinner instead of '...' while loading
 * - SPEC-228 T-022: button carries aria-busy=true while loading
 * - SPEC-228 T-022: '...' text never appears on the button
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExperienceReviewsProps } from '@/components/experience/ExperienceReviews.client';
import { ExperienceReviews } from '@/components/experience/ExperienceReviews.client';
import type { ExperienceReviewPublicItem } from '../../../src/lib/api/endpoints';
import { buildAuthSnapshot } from '../../helpers/auth-session';

// ─── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('@/lib/i18n', () => ({
    createTranslations: (_locale: string) => ({
        t: (key: string, fallback?: string) =>
            fallback ??
            (
                {
                    'review.list.firstReview': 'Sé el primero en reseñar',
                    'review.venueSidebar.cta': 'Dejar reseña',
                    'review.venueSidebar.signInCta': 'Iniciá sesión para dejar una reseña'
                } as Record<string, string>
            )[key] ??
            key,
        tPlural: (key: string, count: number) =>
            key === 'experience.reviews.more' ? `+ ${count} más reseñas` : `${key} ${count}`
    })
}));

vi.mock('@/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const REVIEW_1: ExperienceReviewPublicItem = {
    id: 'rev-1',
    averageRating: 4.5,
    title: 'Great experience',
    content: 'Loved it!',
    createdAt: '2026-01-01T00:00:00Z',
    user: { name: 'Alice', image: null }
};

const REVIEW_2: ExperienceReviewPublicItem = {
    id: 'rev-2',
    averageRating: 3,
    title: 'It was okay',
    content: 'Decent.',
    createdAt: '2026-01-02T00:00:00Z',
    user: { name: 'Bob', image: null }
};

// HOS-369 WB0-4: the component resolves the session client-side via
// `useAccountPermissions`, which reads `auth-cache`. See test/helpers/auth-session.ts.
const mockReadCachedAuthMe = vi.fn();
const mockFetchAuthMe = vi.fn<() => Promise<unknown>>(() => new Promise(() => undefined));

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => mockFetchAuthMe(),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

const DEFAULT_PROPS = {
    signInHref: '/es/auth/signin/',
    experienceId: 'exp-abc',
    initialReviews: [REVIEW_1] as readonly ExperienceReviewPublicItem[],
    totalReviews: 6,
    averageRating: 4.5,
    experienceName: 'River trip',
    reviewDimensions: ['guide', 'organization', 'safety', 'value'],
    locale: 'es' as const
};

/**
 * Render the section for a guest by default. `isAuthenticated` is no longer a
 * prop — it arranges the session the component resolves.
 */
function renderReviews({
    isAuthenticated = false,
    ...overrides
}: Partial<typeof DEFAULT_PROPS> & { readonly isAuthenticated?: boolean } = {}) {
    mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated }));
    return render(
        <ExperienceReviews
            {...DEFAULT_PROPS}
            {...overrides}
        />
    );
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ExperienceReviews', () => {
    beforeEach(() => {
        global.fetch = vi.fn();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('Initial render', () => {
        it('renders the section heading', () => {
            renderReviews();
            expect(screen.getByRole('heading', { name: /reseñas/i })).toBeInTheDocument();
        });

        it('renders the initial review', () => {
            renderReviews();
            expect(screen.getByText('Great experience')).toBeInTheDocument();
            expect(screen.getByText('Alice')).toBeInTheDocument();
        });

        it('shows the owner reply under its review, labelled (HOS-2707)', () => {
            renderReviews({
                initialReviews: [
                    {
                        ...REVIEW_1,
                        reply: { content: 'Gracias por venir!', editedAt: null }
                    }
                ]
            });
            const reply = document.querySelector('[data-review-reply]');
            expect(reply).not.toBeNull();
            expect(reply?.textContent).toContain('Gracias por venir!');
            expect(reply?.textContent).toContain('review.ownerReply.label');
            expect(reply?.textContent).not.toContain('review.ownerReply.edited');
        });

        it('labels an edited reply as edited (HOS-2707)', () => {
            renderReviews({
                initialReviews: [
                    {
                        ...REVIEW_1,
                        reply: { content: 'Gracias!', editedAt: '2026-01-03T00:00:00Z' }
                    }
                ]
            });
            expect(document.querySelector('[data-review-reply]')?.textContent).toContain(
                'review.ownerReply.edited'
            );
        });

        it('renders no reply block for a review without one (HOS-2707)', () => {
            renderReviews({ initialReviews: [{ ...REVIEW_1, reply: null }, REVIEW_2] });
            expect(document.querySelector('[data-review-reply]')).toBeNull();
        });

        it('shows empty state when no reviews', async () => {
            mockFetchAuthMe.mockResolvedValue(buildAuthSnapshot({ isAuthenticated: false }));
            renderReviews({ initialReviews: [], totalReviews: 0 });
            expect(
                await screen.findByRole('link', { name: 'Sé el primero en reseñar' })
            ).toHaveAttribute('href', DEFAULT_PROPS.signInHref);
        });

        it('hides "load more" when total matches initial count', () => {
            renderReviews({ totalReviews: 1 });
            expect(screen.queryByRole('button', { name: /más reseñas/i })).not.toBeInTheDocument();
        });
    });

    describe('review card rating (HOS-2082)', () => {
        it('shows the reviewer overallRating, not the dimension mean', () => {
            // Arrange: overall 2 chosen by the reviewer, dimension mean 5
            renderReviews({
                initialReviews: [{ ...REVIEW_1, overallRating: 2, averageRating: 5 }],
                averageRating: 4.5
            });
            // Assert
            expect(screen.getByText('2,0')).toBeInTheDocument();
            expect(screen.queryByText('5.0')).not.toBeInTheDocument();
        });

        it('falls back to averageRating when overallRating is absent', () => {
            renderReviews({
                initialReviews: [{ ...REVIEW_1, overallRating: null, averageRating: 3 }],
                averageRating: 4.5
            });
            expect(screen.getByText('3,0')).toBeInTheDocument();
        });
    });

    describe('client-side session resolution (HOS-369 WB0-4)', () => {
        it('replaces the review CTA with a sign-in link once the visitor is known to be a guest', async () => {
            mockFetchAuthMe.mockResolvedValue(buildAuthSnapshot({ isAuthenticated: false }));
            renderReviews({ isAuthenticated: false });
            expect(await screen.findByRole('link', { name: /reseñ/i })).toHaveAttribute(
                'href',
                DEFAULT_PROPS.signInHref
            );
            expect(screen.queryByRole('button', { name: 'Dejar reseña' })).not.toBeInTheDocument();
        });

        it('no longer accepts isAuthenticated — removed from ExperienceReviewsProps (HOS-369 WB0-5)', () => {
            // Assert — this only typechecks if the field is gone. If a future
            // change resurrects it, `@ts-expect-error` starts reporting an
            // unused-directive error and typecheck fails.
            // @ts-expect-error — isAuthenticated was removed; session is resolved client-side via useAccountPermissions.
            const props: ExperienceReviewsProps = {
                ...DEFAULT_PROPS,
                isAuthenticated: false
            };
            expect(props.experienceId).toBe(DEFAULT_PROPS.experienceId);
        });

        it('shows the review CTA for a signed-in visitor — state comes only from the session, never a prop', () => {
            // Cached anonymous HTML served to a reader who has a session.
            // There is no prop left that could disagree with that session.
            mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
            render(<ExperienceReviews {...DEFAULT_PROPS} />);

            expect(screen.getByText('Dejar reseña')).toBeInTheDocument();
        });
    });

    describe('review dialog and breakdown (HOS-3255)', () => {
        it('opens the shared dialog with one star row per dimension and no select', () => {
            HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
                this.setAttribute('open', '');
            });
            renderReviews({ isAuthenticated: true });
            fireEvent.click(screen.getByRole('button', { name: 'Dejar reseña' }));

            expect(screen.getAllByRole('radiogroup')).toHaveLength(4);
            expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        });

        it('renders the server-rendered breakdown under the heading', () => {
            mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: false }));
            render(
                <ExperienceReviews
                    {...DEFAULT_PROPS}
                    breakdown={<p>breakdown-slot</p>}
                />
            );

            expect(screen.getByText('breakdown-slot')).toBeInTheDocument();
        });
    });

    describe('Load more — SPEC-228 T-022 async contract', () => {
        it('shows "load more" button when total > initial count', () => {
            renderReviews();
            expect(screen.getByRole('button', { name: /más reseñas/i })).toBeInTheDocument();
        });

        it('"load more" button never contains "..." text in idle state', () => {
            renderReviews();
            const btn = screen.getByRole('button', { name: /más reseñas/i });
            expect(btn.textContent).not.toContain('...');
        });

        it('"load more" button is NOT aria-busy when idle', () => {
            renderReviews();
            const btn = screen.getByRole('button', { name: /más reseñas/i });
            expect(btn).not.toHaveAttribute('aria-busy', 'true');
        });

        it('shows Spinner (role="status") while loading more reviews', async () => {
            // Fetch never resolves — keeps loading state active
            vi.mocked(global.fetch).mockReturnValue(new Promise(() => {}));

            renderReviews();
            fireEvent.click(screen.getByRole('button', { name: /más reseñas/i }));

            await waitFor(() => {
                expect(screen.getByRole('status')).toBeInTheDocument();
            });
        });

        it('"load more" button is aria-busy=true while loading', async () => {
            vi.mocked(global.fetch).mockReturnValue(new Promise(() => {}));

            renderReviews();
            fireEvent.click(screen.getByRole('button', { name: /más reseñas/i }));

            await waitFor(() => {
                // When loading, the button name changes to the Spinner label.
                // Query by aria-busy attribute instead of the idle name.
                const btn = document.querySelector('button[aria-busy="true"]');
                expect(btn).not.toBeNull();
            });
        });

        it('"load more" button is disabled while loading', async () => {
            vi.mocked(global.fetch).mockReturnValue(new Promise(() => {}));

            renderReviews();
            fireEvent.click(screen.getByRole('button', { name: /más reseñas/i }));

            await waitFor(() => {
                const btn = document.querySelector('button[aria-busy="true"]');
                expect(btn).toHaveAttribute('disabled');
            });
        });

        it('does NOT show "..." text anywhere while loading', async () => {
            vi.mocked(global.fetch).mockReturnValue(new Promise(() => {}));

            renderReviews();
            fireEvent.click(screen.getByRole('button', { name: /más reseñas/i }));

            await waitFor(() => {
                expect(screen.getByRole('status')).toBeInTheDocument();
            });

            expect(document.body.textContent).not.toContain('...');
        });

        it('appends new reviews and hides Spinner after successful load', async () => {
            const PAGE_2_RESPONSE = {
                data: {
                    items: [REVIEW_2],
                    pagination: { totalPages: 2 }
                }
            };
            vi.mocked(global.fetch).mockResolvedValue({
                ok: true,
                json: async () => PAGE_2_RESPONSE
            } as Response);

            renderReviews();
            fireEvent.click(screen.getByRole('button', { name: /más reseñas/i }));

            await waitFor(() => {
                expect(screen.getByText('Bob')).toBeInTheDocument();
            });

            expect(screen.queryByRole('status')).not.toBeInTheDocument();
        });
    });
});
