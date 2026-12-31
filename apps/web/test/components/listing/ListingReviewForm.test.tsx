/**
 * @file ListingReviewForm.test.tsx
 * @description Unit tests for ListingReviewForm.client.tsx (HOS-190 slice 3,
 * form 11). Focused on the client-side title/content min-length gate added to
 * mirror DestinationReviewSidebarCard.client.tsx's pattern — the API does not
 * return per-field errors in production, so this validation is the only gate.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingReviewForm } from '@/components/listing/ListingReviewForm.client';
import { buildAuthSnapshot } from '../../helpers/auth-session';
import { trackTimers } from '../../helpers/track-timers';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/i18n', () => ({
    createTranslations: (_locale: string) => ({
        // CARD-052 H-8: the shared card looks up its CTA without a fallback.
        t: (key: string, fallback?: string, params?: Record<string, unknown>) =>
            fallback?.replace('{{aspects}}', String(params?.aspects)) ??
            (
                {
                    'review.venueSidebar.cta': 'Dejar reseña',
                    'review.venueSidebar.signInCta': 'Iniciá sesión para opinar',
                    'review.list.firstReview': 'Sé el primero en reseñar'
                } as Record<string, string>
            )[key] ??
            key
    })
}));

vi.mock('@/lib/api-errors', () => ({
    translateApiError: ({ fallback }: { error: unknown; locale: string; fallback: string }) =>
        fallback
}));

vi.mock('@/lib/cn', () => ({
    cn: (...classes: (string | undefined | false)[]) => classes.filter(Boolean).join(' ')
}));

vi.mock('@/components/listing/ListingReviewForm.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// HOS-369 WB0-4: the component resolves the session client-side via
// `useAccountPermissions`, which reads `auth-cache`. See test/helpers/auth-session.ts.
const mockReadCachedAuthMe = vi.fn();
const mockFetchAuthMe = vi.fn((): Promise<unknown> => new Promise(() => undefined));

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => mockFetchAuthMe(),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

const DEFAULT_PROPS = {
    vertical: 'venue' as const,
    collection: 'venues' as const,
    listingId: 'venue-123',
    listingName: 'La Parrilla de Juan',
    dimensionIds: ['food', 'service', 'ambiance', 'value'],
    locale: 'es' as const,
    apiUrl: 'http://localhost:3001',
    signInHref: '/es/auth/signin'
};

type FormProps = Parameters<typeof ListingReviewForm>[0];

/**
 * Render the card for a signed-in visitor by default. `isAuthenticated` is no
 * longer a prop — it arranges the session the component resolves.
 */
function renderForm({
    isAuthenticated = true,
    ...overrides
}: Partial<FormProps> & { readonly isAuthenticated?: boolean } = {}) {
    mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated }));
    // A cached guest is not trusted: the session settles when `/auth/me` answers.
    mockFetchAuthMe.mockImplementation(() =>
        isAuthenticated
            ? new Promise(() => undefined)
            : Promise.resolve(buildAuthSnapshot({ isAuthenticated: false }))
    );
    return render(
        <ListingReviewForm
            {...DEFAULT_PROPS}
            {...overrides}
        />
    );
}

function setupDialogMocks() {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
}

function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: /dejar reseña/i }));
}

/** Rates every offered dimension with five stars. */
function rateFiveStars() {
    for (const group of screen.getAllByRole('radiogroup')) {
        fireEvent.click(within(group).getByRole('radio', { name: '5' }));
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ListingReviewForm — title/content min-length gate (HOS-190)', () => {
    beforeEach(() => {
        setupDialogMocks();
    });

    it('disables submit and shows a field error when title is 1-2 chars', () => {
        renderForm();
        openDialog();
        rateFiveStars();

        fireEvent.change(screen.getByPlaceholderText(/resumen de tu experiencia/i), {
            target: { value: 'ab' }
        });

        expect(screen.getByRole('button', { name: /enviar reseña/i })).toBeDisabled();
        expect(screen.getByText('El título debe tener al menos 3 caracteres')).toBeInTheDocument();
    });

    it('disables submit and shows a field error when content is 1-9 chars', () => {
        renderForm();
        openDialog();
        rateFiveStars();

        fireEvent.change(screen.getByPlaceholderText(/contá tu experiencia en detalle/i), {
            target: { value: 'too short' }
        });

        expect(screen.getByRole('button', { name: /enviar reseña/i })).toBeDisabled();
        expect(
            screen.getByText('El comentario debe tener al menos 10 caracteres')
        ).toBeInTheDocument();
    });

    it('does NOT call fetch when title is under the minimum and the form is submitted', () => {
        vi.stubGlobal('fetch', vi.fn());
        renderForm();
        openDialog();
        rateFiveStars();

        fireEvent.change(screen.getByPlaceholderText(/resumen de tu experiencia/i), {
            target: { value: 'ab' }
        });

        const form = document.querySelector('form') as HTMLFormElement;
        fireEvent.submit(form);

        expect(global.fetch).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('says which aspects are missing and the minimum comment length (P-416)', () => {
        renderForm();
        openDialog();

        expect(screen.getByText(/^Para enviar, puntuá: .+, .+/)).toBeInTheDocument();
        expect(
            screen.getByPlaceholderText(/contá tu experiencia en detalle/i)
        ).toHaveAccessibleDescription(/al menos 10 caracteres/);

        rateFiveStars();
        expect(screen.queryByText(/^Para enviar, puntuá/)).not.toBeInTheDocument();
    });

    it('allows submit with empty (optional) title and content once rated', () => {
        renderForm();
        openDialog();
        rateFiveStars();

        expect(screen.getByRole('button', { name: /enviar reseña/i })).not.toBeDisabled();
    });

    it('re-enables submit once title/content reach their minimums', () => {
        renderForm();
        openDialog();
        rateFiveStars();

        const titleInput = screen.getByPlaceholderText(/resumen de tu experiencia/i);
        const contentTextarea = screen.getByPlaceholderText(/contá tu experiencia en detalle/i);

        fireEvent.change(titleInput, { target: { value: 'ab' } });
        fireEvent.change(contentTextarea, { target: { value: 'short' } });
        expect(screen.getByRole('button', { name: /enviar reseña/i })).toBeDisabled();

        fireEvent.change(titleInput, { target: { value: 'Buena experiencia' } });
        fireEvent.change(contentTextarea, {
            target: { value: 'Volvería sin dudas, todo excelente.' }
        });
        expect(screen.getByRole('button', { name: /enviar reseña/i })).not.toBeDisabled();
    });
});

describe('ListingReviewForm — client-side session resolution (HOS-369 WB0-4)', () => {
    beforeEach(() => {
        setupDialogMocks();
    });

    it('does not ask to sign in while the session is unresolved (P-168)', () => {
        mockReadCachedAuthMe.mockReturnValue(null);
        mockFetchAuthMe.mockImplementation(() => new Promise(() => undefined));
        render(<ListingReviewForm {...DEFAULT_PROPS} />);

        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /dejar reseña/i })).toBeDisabled();
    });

    it('shows the sign-in card for a guest', async () => {
        renderForm({ isAuthenticated: false });
        expect(
            await screen.findByRole('link', { name: 'Iniciá sesión para opinar' })
        ).toHaveAttribute('href', DEFAULT_PROPS.signInHref);
        expect(screen.queryByRole('button', { name: /dejar reseña/i })).not.toBeInTheDocument();
    });

    it('offers a single first-review CTA in the empty state (CARD-052 H-8)', async () => {
        renderForm({ empty: true, isAuthenticated: false });
        expect(
            await screen.findByRole('link', { name: 'Sé el primero en reseñar' })
        ).toHaveAttribute('href', DEFAULT_PROPS.signInHref);
        expect(
            screen.queryByRole('link', { name: 'Iniciá sesión para opinar' })
        ).not.toBeInTheDocument();
    });

    it('no longer accepts isAuthenticated — removed from ListingReviewForm props (HOS-369 WB0-5)', () => {
        // Assert — this only typechecks if the field is gone. If a future
        // change resurrects it, `@ts-expect-error` starts reporting an
        // unused-directive error and typecheck fails.
        // @ts-expect-error — isAuthenticated was removed; session is resolved client-side via useAccountPermissions.
        const props: FormProps = {
            ...DEFAULT_PROPS,
            isAuthenticated: false
        };
        expect(props.listingId).toBe(DEFAULT_PROPS.listingId);
    });

    it('shows the review CTA for a signed-in visitor — state comes only from the session, never a prop', () => {
        // Cached anonymous HTML served to a reader who has a session.
        // There is no prop left that could disagree with that session.
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        render(<ListingReviewForm {...DEFAULT_PROPS} />);

        expect(screen.getByRole('button', { name: /dejar reseña/i })).toBeInTheDocument();
        expect(
            screen.queryByRole('link', { name: 'Iniciá sesión para opinar' })
        ).not.toBeInTheDocument();
    });
});

describe('ListingReviewForm — nothing outlives the component (BETA-215)', () => {
    beforeEach(() => {
        setupDialogMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('cancels the post-close reset timer when unmounted mid-flight', () => {
        const timers = trackTimers();
        const { unmount } = renderForm();
        openDialog();
        // Only timers created from here on count (unrelated ones must not).
        const baseline = timers.mark();
        fireEvent.keyDown(document.querySelector('dialog') as HTMLDialogElement, {
            key: 'Escape'
        });
        // Arrange: the 200ms reset is scheduled and still pending.
        expect(timers.pendingSince({ baseline, delay: 200 })).toHaveLength(1);

        unmount();

        // Assert: it was cancelled, so it can never set state on a gone tree.
        expect(timers.pendingSince({ baseline, delay: 200 })).toHaveLength(0);
    });

    it('aborts the in-flight submit when unmounted', () => {
        let signal: AbortSignal | undefined;
        vi.stubGlobal(
            'fetch',
            vi.fn((_url: string, init?: RequestInit) => {
                signal = init?.signal ?? undefined;
                return new Promise<Response>(() => undefined);
            })
        );
        const { unmount } = renderForm();
        openDialog();
        rateFiveStars();
        fireEvent.submit(document.querySelector('form') as HTMLFormElement);
        expect(signal?.aborted).toBe(false);

        unmount();

        expect(signal?.aborted).toBe(true);
    });
});

describe('ListingReviewForm — the confirmation follows the persisted status (HOS-3116)', () => {
    beforeEach(() => {
        setupDialogMocks();
    });

    const submitWith = async (body: unknown, status = 201) => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(JSON.stringify(body), { status }))
        );
        renderForm();
        openDialog();
        rateFiveStars();
        fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    };

    it('says «publicada» when the API persisted the review as APPROVED', async () => {
        await submitWith({ success: true, data: { id: 'r1', moderationState: 'APPROVED' } });

        expect(
            await screen.findByText('Tu reseña ya está publicada y visible en la ficha.')
        ).toBeInTheDocument();
        expect(screen.queryByText(/pendiente de aprobación/i)).not.toBeInTheDocument();
        expect(screen.getByText('Reseña publicada')).toBeInTheDocument();
    });

    it('says «en revisión» when the API persisted the review as PENDING', async () => {
        await submitWith({ success: true, data: { id: 'r1', moderationState: 'PENDING' } });

        expect(await screen.findByText(/pendiente de aprobación/i)).toBeInTheDocument();
        expect(screen.queryByText(/ya está publicada/i)).not.toBeInTheDocument();
        expect(screen.getByText('Reseña en revisión')).toBeInTheDocument();
    });

    it('stays cautious («en revisión») when the response carries no status', async () => {
        await submitWith({ success: true, data: { id: 'r1' } });

        expect(await screen.findByText(/pendiente de aprobación/i)).toBeInTheDocument();
    });
});

describe('ListingReviewForm — every dimension is required (HOS-3255)', () => {
    beforeEach(() => {
        setupDialogMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('keeps submit disabled until the last dimension is rated', () => {
        renderForm();
        openDialog();
        const groups = screen.getAllByRole('radiogroup');
        expect(groups).toHaveLength(4);
        for (const group of groups.slice(0, 3)) {
            fireEvent.click(within(group).getByRole('radio', { name: '4' }));
        }
        expect(screen.getByRole('button', { name: /enviar reseña/i })).toBeDisabled();

        fireEvent.click(within(groups[3] as HTMLElement).getByRole('radio', { name: '4' }));
        expect(screen.getByRole('button', { name: /enviar reseña/i })).not.toBeDisabled();
    });

    it('posts the breakdown to the experience route without an overall score', async () => {
        const fetchMock = vi.fn(
            async (_url: string, _init?: RequestInit) =>
                new Response(JSON.stringify({ success: true, data: {} }), { status: 201 })
        );
        vi.stubGlobal('fetch', fetchMock);
        renderForm({
            vertical: 'experience',
            collection: 'experiences',
            listingId: 'exp-1',
            dimensionIds: ['guide', 'organization', 'safety', 'value']
        });
        openDialog();
        rateFiveStars();
        fireEvent.submit(document.querySelector('form') as HTMLFormElement);

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(fetchMock.mock.calls[0]?.[0]).toContain(
            '/api/v1/protected/experiences/exp-1/reviews'
        );
        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
            rating: { guide: 5, organization: 5, safety: 5, value: 5 }
        });
    });

    it('renders nothing when the page publishes no dimensions', () => {
        const { container } = renderForm({ dimensionIds: undefined });

        expect(container).toBeEmptyDOMElement();
    });
});
