/**
 * @file ReviewDimensionFields.test.tsx
 * @description HOS-3255 — the review form asks for one required star row per
 * applicable dimension and the POST body carries all of them. The catalog is
 * not mocked: it is the contract under test.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthSnapshot } from '../../helpers/auth-session';

// ---------------------------------------------------------------------------
// Module mocks — same shape as ListingReviewForm.test.tsx
// ---------------------------------------------------------------------------

vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({
        t: (key: string, fallback?: string) =>
            (
                ({
                    // CARD-052 H-8: the CTA is supplied by the shared review card.
                    'review.venueSidebar.cta': 'Dejar reseña',
                    'review.dimensions.food': 'Comida',
                    'review.dimensions.service': 'Servicio',
                    'review.dimensions.ambiance': 'Ambiente',
                    'review.dimensions.value': 'Relación precio-calidad',
                    'review.form.dimensions.title': 'Calificá por aspecto',
                    'review.form.dimensions.optional': 'Opcional',
                    'review.form.dimensions.removeHint':
                        'Tocá de nuevo la estrella elegida para quitar tu voto'
                }) as Record<string, string>
            )[key] ??
            fallback ??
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

const mockReadCachedAuthMe = vi.fn();

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

import { ListingReviewForm } from '@/components/listing/ListingReviewForm.client';
import { ReviewDimensionFields } from '@/components/listing/ReviewDimensionFields.client';
import { resolveOfferedReviewDimensions } from '@/lib/venue/review-dimensions-view';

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

function setupDialogMocks() {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
}

function renderForm(overrides: Partial<FormProps> = {}) {
    mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
    return render(
        <ListingReviewForm
            {...DEFAULT_PROPS}
            {...overrides}
        />
    );
}

function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: /dejar reseña/i }));
}

function dimensionGroup(label: string): HTMLElement | null {
    return screen.queryByRole('radiogroup', { name: label });
}

function stubSuccessfulFetch() {
    const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({})
    } as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

async function submitAndReadBody(fetchMock: ReturnType<typeof vi.fn>): Promise<unknown> {
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    return JSON.parse(String(init.body));
}

const ALL = ['food', 'service', 'ambiance', 'value'];
const LABELS = ['Comida', 'Servicio', 'Ambiente', 'Relación precio-calidad'];

function rate(label: string, star: number) {
    fireEvent.click(
        within(dimensionGroup(label) as HTMLElement).getByRole('radio', { name: `${star}` })
    );
}

describe('ReviewDimensionFields — offered dimensions', () => {
    beforeEach(setupDialogMocks);

    it('renders one required row per offered dimension and no optional hint', () => {
        render(
            <ReviewDimensionFields
                dimensions={resolveOfferedReviewDimensions({
                    vertical: 'venue',
                    dimensionIds: ALL
                })}
                votes={{}}
                onVote={vi.fn()}
                disabled={false}
                locale="es"
            />
        );

        expect(screen.getByText('Calificá por aspecto')).toBeInTheDocument();
        expect(screen.getAllByRole('radiogroup')).toHaveLength(4);
        for (const label of LABELS) {
            expect(screen.getByRole('radiogroup', { name: label })).toHaveAttribute(
                'aria-required',
                'true'
            );
        }
        expect(screen.queryByText('Opcional')).not.toBeInTheDocument();
    });

    it('offers only the published dimensions and no overall row', () => {
        renderForm({ dimensionIds: ['service', 'value'] });
        openDialog();

        expect(screen.getAllByRole('radiogroup')).toHaveLength(2);
        expect(dimensionGroup('Comida')).toBeNull();
    });
});

describe('ListingReviewForm — dimension votes in the POST body', () => {
    beforeEach(setupDialogMocks);
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('sends every dimension, and a second tap changes the vote instead of removing it', async () => {
        const fetchMock = stubSuccessfulFetch();
        renderForm();
        openDialog();
        for (const label of LABELS) rate(label, 5);
        rate('Servicio', 4);
        rate('Servicio', 4);

        expect(await submitAndReadBody(fetchMock)).toEqual({
            rating: { food: 5, service: 4, ambiance: 5, value: 5 }
        });
    });

    it('resets every vote after the dialog closes and reopens', async () => {
        renderForm();
        openDialog();
        rate('Servicio', 4);

        fireEvent.click(screen.getByRole('button', { name: /cancelar/i }));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 250));
        });
        openDialog();

        expect(
            within(dimensionGroup('Servicio') as HTMLElement).getByRole('radio', { name: '4' })
        ).toHaveAttribute('aria-checked', 'false');
    });
});
