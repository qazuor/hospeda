/**
 * @file ListingViewsWidget.test.tsx
 * @description RTL tests for the venue/experience basic view-stats
 * widget (HOS-734).
 *
 * Verifies:
 *  - Renders nothing when the owner has zero listings.
 *  - Fetches views per distinct vertical present in `listings` and renders
 *    one row per listing, zipped with its name.
 *  - The 7d/30d toggle re-fetches with the new window.
 *  - A failed fetch shows the inline error message.
 *  - A 403 (an owner with no tier yet: never published, or trial ended
 *    unpaid) is an informative locked sentence, not that error.
 *  - HOS-1193: one daily chart per live, unlocked vertical inside the
 *    "Vistas" section, handed the new `window` on toggle without remounting.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ListingViewsWidget,
    type ListingViewsWidgetListing
} from '../../../src/components/listing/ListingViewsWidget.client';

vi.mock('../../../src/lib/i18n', () => ({
    createT: () => (key: string) => key,
    createTranslations: (_locale: string) => ({
        t: (_key: string, fallback?: string, params?: Record<string, unknown>) =>
            Object.entries(params ?? {}).reduce(
                (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
                fallback ?? _key
            )
    })
}));

vi.mock('../../../src/components/listing/ListingViewsWidget.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const {
    mockGetViews,
    mockGetViewsDailySeries,
    mockIslandMounted,
    mockIslandUnmounted,
    mockChartMounted,
    mockChartUnmounted
} = vi.hoisted(() => ({
    mockGetViews: vi.fn(),
    mockGetViewsDailySeries: vi.fn(),
    mockIslandMounted: vi.fn(),
    mockIslandUnmounted: vi.fn(),
    mockChartMounted: vi.fn(),
    mockChartUnmounted: vi.fn()
}));

vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    listingAnalyticsApi: {
        getViews: mockGetViews,
        getViewsDailySeries: mockGetViewsDailySeries
    }
}));

vi.mock('../../../src/components/listing/TrafficStatsCards.client', () => ({
    TrafficStatsCards: (props: { entityType: string; entityId: string; window: string }) => {
        // Lifecycle spies prove an island is handed a new prop, not remounted.
        useEffect(() => {
            mockIslandMounted(props.entityId);
            return () => mockIslandUnmounted(props.entityId);
        }, [props.entityId]);
        return (
            <div
                data-testid="traffic-stub"
                data-entity-type={props.entityType}
                data-entity-id={props.entityId}
                data-window={props.window}
            />
        );
    }
}));

vi.mock('../../../src/components/listing/ListingViewsDailyChart.client', () => ({
    ListingViewsDailyChart: (props: { vertical: string; window: string }) => {
        // Same lifecycle-spy contract as the traffic islands: a new `window`
        // prop must reach a mounted chart, never rebuild it.
        useEffect(() => {
            mockChartMounted(props.vertical);
            return () => mockChartUnmounted(props.vertical);
        }, [props.vertical]);
        return (
            <div
                data-testid="listing-views-daily-chart-stub"
                data-vertical={props.vertical}
                data-window={props.window}
            />
        );
    }
}));

const GASTRO_LISTING: ListingViewsWidgetListing = {
    id: 'venue-1',
    vertical: 'venue',
    name: 'La Parrilla del Puerto'
};

const EXPERIENCE_LISTING: ListingViewsWidgetListing = {
    id: 'exp-1',
    vertical: 'experience',
    name: 'Paseo en Kayak'
};

describe('ListingViewsWidget (HOS-734)', () => {
    it('reserves the views content with a kit skeleton while the read is pending', () => {
        mockGetViews.mockReturnValue(new Promise(() => {}));
        const { container } = render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING]}
            />
        );
        const section = container.querySelector('[data-kit-section]');
        expect(section).toHaveAttribute('data-help', 'section:comercio.vistas');
        expect(
            section?.querySelector('[aria-busy="true"] [aria-hidden="true"]')
        ).toBeInTheDocument();
    });
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders nothing when the owner has zero listings', () => {
        const { container } = render(
            <ListingViewsWidget
                locale="es"
                listings={[]}
            />
        );
        expect(container.firstChild).toBeNull();
        expect(mockGetViews).not.toHaveBeenCalled();
    });

    it('fetches views for each distinct vertical and renders one row per listing', async () => {
        mockGetViews.mockImplementation(({ vertical }: { vertical: string }) => {
            if (vertical === 'venue') {
                return Promise.resolve({
                    ok: true,
                    data: [{ entityId: 'venue-1', unique: 12, total: 30 }]
                });
            }
            return Promise.resolve({
                ok: true,
                data: [{ entityId: 'exp-1', unique: 4, total: 9 }]
            });
        });

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
            />
        );

        await waitFor(() => expect(mockGetViews).toHaveBeenCalledTimes(2));

        // Scoped to the views list: the traffic section repeats each listing name.
        const list = await screen.findByTestId('listing-views-list');
        expect(within(list).getByText('La Parrilla del Puerto')).toBeTruthy();
        expect(within(list).getByText('Paseo en Kayak')).toBeTruthy();
        expect(screen.getAllByTestId('listing-views-unique')).toHaveLength(2);
        const rows = screen.getAllByTestId('listing-views-row');
        expect(within(rows[0]!).getByTestId('listing-views-unique')).toHaveTextContent('12');
        expect(within(rows[0]!).getByTestId('listing-views-total')).toHaveTextContent('30');
        expect(within(rows[1]!).getByTestId('listing-views-unique')).toHaveTextContent('4');
        expect(within(rows[1]!).getByTestId('listing-views-total')).toHaveTextContent('9');
        // One semantic table: column headers, one row header per listing.
        expect(
            within(list)
                .getAllByRole('columnheader')
                .map((cell) => cell.textContent)
        ).toEqual(['Publicación', 'Visitantes únicos', 'Vistas totales']);
        expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('La Parrilla del Puerto');
        const sections = document.querySelectorAll('[data-kit-section]');
        expect(sections).toHaveLength(3);
        for (const section of sections) {
            expect(section).toHaveAttribute('data-help');
            expect(section.querySelector('[data-kit-section]')).toBeNull();
        }

        // Both verticals were queried with the default 30d window.
        for (const call of mockGetViews.mock.calls) {
            expect(call[0]).toMatchObject({ window: '30d' });
        }
    });

    it('re-fetches with window=7d when the 7 días toggle is clicked', async () => {
        mockGetViews.mockResolvedValue({
            ok: true,
            data: [{ entityId: 'venue-1', unique: 1, total: 2 }]
        });

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING]}
            />
        );
        await waitFor(() => expect(mockGetViews).toHaveBeenCalledTimes(1));

        fireEvent.click(screen.getByText('7 días'));

        await waitFor(() => expect(mockGetViews).toHaveBeenCalledTimes(2));
        const lastCall = mockGetViews.mock.calls[1]?.[0] as { window: string };
        expect(lastCall.window).toBe('7d');
    });

    it('shows the inline error message on a failed fetch, never a locked CTA', async () => {
        mockGetViews.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'boom' }
        });

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING]}
            />
        );

        expect(
            await screen.findByText('No pudimos cargar las vistas. Probá de nuevo más tarde.')
        ).toBeTruthy();
        expect(screen.queryByTestId('listing-views-row')).toBeNull();
        expect(screen.queryByTestId('listing-views-locked')).toBeNull();
    });

    it('shows an informative locked sentence, not an error, when the API answers 403', async () => {
        mockGetViews.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' }
        });

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
            />
        );

        expect(await screen.findByTestId('listing-views-locked')).toHaveTextContent(
            'Las vistas de tus fichas aparecen mientras están publicadas'
        );
        expect(screen.queryByRole('alert')).toBeNull();
        expect(
            screen.queryByText('No pudimos cargar las vistas. Probá de nuevo más tarde.')
        ).toBeNull();
    });

    it('one vertical locked does not hide another vertical that has data', async () => {
        mockGetViews.mockImplementation(async ({ vertical }: { vertical: string }) =>
            vertical === 'venue'
                ? { ok: false, error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' } }
                : { ok: true, data: [{ entityId: 'exp-1', unique: 7, total: 11 }] }
        );

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
            />
        );

        const row = await screen.findByTestId('listing-views-row');
        expect(row).toHaveTextContent('Paseo en Kayak');
        expect(row).toHaveTextContent('7');
        expect(screen.getAllByTestId('listing-views-row')).toHaveLength(1);
        expect(screen.getByTestId('listing-views-locked')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a 403 with another code is the error, not the locked sentence', async () => {
        mockGetViews.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'EMAIL_NOT_VERIFIED', message: 'x' }
        });

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING]}
            />
        );

        await screen.findByText('No pudimos cargar las vistas. Probá de nuevo más tarde.');
        expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar las vistas');
        expect(screen.queryByTestId('listing-views-locked')).toBeNull();
    });

    it('a 403 mixed with a genuine failure is still the error', async () => {
        mockGetViews.mockImplementation(async ({ vertical }: { vertical: string }) =>
            vertical === 'venue'
                ? { ok: false, error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' } }
                : { ok: false, error: { status: 500, message: 'boom' } }
        );

        render(
            <ListingViewsWidget
                locale="es"
                listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
            />
        );

        await screen.findByText('No pudimos cargar las vistas. Probá de nuevo más tarde.');
        expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar las vistas');
        expect(screen.queryByTestId('listing-views-locked')).toBeNull();
    });

    describe('traffic cards (HOS-2119)', () => {
        it('mounts one island per listing beneath the views list with the right entity type and id', async () => {
            mockGetViews.mockImplementation(async ({ vertical }: { vertical: string }) => ({
                ok: true,
                data:
                    vertical === 'venue'
                        ? [{ entityId: 'venue-1', unique: 12, total: 30 }]
                        : [{ entityId: 'exp-1', unique: 4, total: 9 }]
            }));

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
                />
            );

            const section = await screen.findByTestId('listing-traffic-section-venue');
            const expSection = screen.getByTestId('listing-traffic-section-experience');
            // Separate section and h2 per vertical, never one mixed block.
            expect(section.querySelector('h2')).toHaveTextContent('Tráfico: Comer y salir');
            expect(expSection.querySelector('h2')).toHaveTextContent('Tráfico: Experiencia');
            expect(section.querySelector('h2')?.textContent).not.toContain('{{');
            const venueStubs = section.querySelectorAll('[data-testid="traffic-stub"]');
            const expStubs = expSection.querySelectorAll('[data-testid="traffic-stub"]');
            expect(venueStubs).toHaveLength(1);
            expect(expStubs).toHaveLength(1);
            expect(venueStubs[0]).toHaveAttribute('data-entity-type', 'VENUE');
            expect(venueStubs[0]).toHaveAttribute('data-entity-id', 'venue-1');
            expect(expStubs[0]).toHaveAttribute('data-entity-type', 'EXPERIENCE');
            expect(expStubs[0]).toHaveAttribute('data-entity-id', 'exp-1');
            // Beneath the existing views list, in document order.
            const list = screen.getByTestId('listing-views-list');
            expect(
                list.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
            // Existing cards unchanged.
            expect(screen.getAllByTestId('listing-views-unique')[0]).toHaveTextContent('12');
            expect(screen.getAllByTestId('listing-views-total')[0]).toHaveTextContent('30');
        });

        it('passes the selected window to every island and updates it on toggle WITHOUT remounting', async () => {
            let resolveSecond: (value: { ok: true; data: [] }) => void = () => undefined;
            mockGetViews.mockResolvedValueOnce({ ok: true, data: [] });
            mockGetViews.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING]}
                />
            );

            const stub = await screen.findByTestId('traffic-stub');
            // `findBy*` resolves as soon as the node is in the DOM, which is a
            // commit; the island's mount effect is passive and flushes later. Under
            // CPU contention that gap is observable, so flush it deterministically
            // instead of racing it (HOS-2411).
            await act(async () => undefined);
            expect(stub).toHaveAttribute('data-window', '30d');
            expect(mockIslandMounted).toHaveBeenCalledTimes(1);

            // `fireEvent` is act-wrapped: the click re-renders and runs the effect
            // that re-fetches before it returns, so no wait is needed.
            fireEvent.click(screen.getByText('7 días'));

            // The views read is still in flight: the section must not vanish.
            expect(mockGetViews).toHaveBeenCalledTimes(2);
            expect(screen.getByTestId('listing-traffic-section-venue')).toBeTruthy();
            expect(screen.getByTestId('traffic-stub')).toHaveAttribute('data-window', '7d');

            await act(async () => {
                resolveSecond({ ok: true, data: [] });
            });

            // Same DOM node, handed the new prop; never torn down and rebuilt.
            expect(screen.getByTestId('traffic-stub')).toBe(stub);
            expect(stub).toHaveAttribute('data-window', '7d');
            expect(mockIslandMounted).toHaveBeenCalledTimes(1);
            expect(mockIslandUnmounted).not.toHaveBeenCalled();
        });

        it('scopes each listing block with a section labelled by the listing name', async () => {
            mockGetViews.mockResolvedValue({ ok: true, data: [] });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING]}
                />
            );

            // Wait on a cheap test-id query, then resolve the role synchronously:
            // `findByRole` re-runs the (slow in jsdom) accessible-name computation on
            // every poll, so under CPU contention it exhausted its 1 s budget by
            // itself (HOS-2411).
            const stub = await screen.findByTestId('traffic-stub');
            const region = screen.getByRole('region', { name: 'La Parrilla del Puerto' });
            expect(region).toContainElement(stub);
        });

        it('renders no traffic island for a PURGED listing but keeps it in the views list', async () => {
            mockGetViews.mockResolvedValue({
                ok: true,
                data: [
                    { entityId: 'venue-1', unique: 1, total: 2 },
                    { entityId: 'venue-2', unique: 3, total: 4 }
                ]
            });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[
                        GASTRO_LISTING,
                        { id: 'venue-2', vertical: 'venue', name: 'Cerrado', purged: true }
                    ]}
                />
            );

            await screen.findByTestId('listing-views-list');
            const stubs = await screen.findAllByTestId('traffic-stub');
            expect(stubs).toHaveLength(1);
            expect(stubs[0]).toHaveAttribute('data-entity-id', 'venue-1');
            expect(screen.getAllByTestId('listing-views-row')).toHaveLength(2);
        });

        it('offers no traffic for an unpublished listing and shows one venue at a time', async () => {
            mockGetViews.mockResolvedValue({ ok: true, data: [] });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[
                        { ...GASTRO_LISTING, published: true },
                        { id: 'venue-2', vertical: 'venue', name: 'Otro', published: true },
                        { id: 'venue-3', vertical: 'venue', name: 'Borrador', published: false }
                    ]}
                />
            );

            expect(await screen.findAllByTestId('traffic-stub')).toHaveLength(1);
            const options = within(screen.getByRole('combobox')).getAllByRole('option');
            expect(options).toHaveLength(2);
            expect(options.map((option) => option.textContent)).not.toContain('Borrador');
        });

        it('renders no traffic section when the only listing is PURGED', async () => {
            mockGetViews.mockResolvedValue({ ok: true, data: [] });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[{ ...GASTRO_LISTING, purged: true }]}
                />
            );

            await waitFor(() => expect(mockGetViews).toHaveBeenCalledTimes(1));
            await act(async () => undefined);
            expect(screen.queryByTestId('listing-traffic-section-venue')).toBeNull();
            expect(screen.queryByTestId('traffic-stub')).toBeNull();
        });

        it('renders no traffic island for a locked vertical, only for the one that answered', async () => {
            mockGetViews.mockImplementation(async ({ vertical }: { vertical: string }) =>
                vertical === 'venue'
                    ? {
                          ok: false,
                          error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' }
                      }
                    : { ok: true, data: [{ entityId: 'exp-1', unique: 7, total: 11 }] }
            );

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
                />
            );

            const stub = await screen.findByTestId('traffic-stub');
            expect(screen.queryByTestId('listing-traffic-section-venue')).toBeNull();
            expect(stub).toHaveAttribute('data-entity-type', 'EXPERIENCE');
            expect(screen.getAllByTestId('traffic-stub')).toHaveLength(1);
        });

        it('renders no traffic section when every vertical is locked', async () => {
            mockGetViews.mockResolvedValue({
                ok: false,
                error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' }
            });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
                />
            );

            await screen.findByTestId('listing-views-locked');
            expect(screen.queryByTestId('listing-traffic-section-venue')).toBeNull();
            expect(screen.queryByTestId('listing-traffic-section-experience')).toBeNull();
            expect(screen.queryByTestId('traffic-stub')).toBeNull();
        });

        it('renders no traffic section on a genuine views failure', async () => {
            mockGetViews.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING]}
                />
            );

            await screen.findByText('No pudimos cargar las vistas. Probá de nuevo más tarde.');
            expect(screen.getByRole('alert')).toBeTruthy();
            expect(screen.queryByTestId('listing-traffic-section-venue')).toBeNull();
            expect(screen.queryByTestId('listing-traffic-section-experience')).toBeNull();
        });
    });

    describe('daily chart (HOS-1193)', () => {
        it('mounts one chart per present vertical, in TRAFFIC_VERTICALS order, after the list', async () => {
            mockGetViews.mockImplementation(async ({ vertical }: { vertical: string }) => ({
                ok: true,
                data:
                    vertical === 'venue'
                        ? [{ entityId: 'venue-1', unique: 12, total: 30 }]
                        : [{ entityId: 'exp-1', unique: 4, total: 9 }]
            }));

            // Listings deliberately out of order: the charts follow
            // TRAFFIC_VERTICALS, not the listings array.
            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[EXPERIENCE_LISTING, GASTRO_LISTING]}
                />
            );

            const stubs = await screen.findAllByTestId('listing-views-daily-chart-stub');
            // `findAllBy*` resolves on commit; the island's mount effect is passive.
            await act(async () => undefined);
            expect(stubs).toHaveLength(2);
            expect(stubs[0]).toHaveAttribute('data-vertical', 'venue');
            expect(stubs[1]).toHaveAttribute('data-vertical', 'experience');
            expect(stubs[0]).toHaveAttribute('data-window', '30d');
            expect(mockChartMounted).toHaveBeenCalledTimes(2);

            // Inside the "Vistas" section, after the per-listing rows.
            const list = screen.getByTestId('listing-views-list');
            const section = list.closest('[data-kit-section]');
            expect(section).not.toBeNull();
            expect(section).toContainElement(stubs[0]!);
            expect(
                list.compareDocumentPosition(stubs[0]!) & Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
        });

        it('renders no chart for a locked vertical, only for the one that answered', async () => {
            mockGetViews.mockImplementation(async ({ vertical }: { vertical: string }) =>
                vertical === 'venue'
                    ? {
                          ok: false,
                          error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' }
                      }
                    : { ok: true, data: [{ entityId: 'exp-1', unique: 7, total: 11 }] }
            );

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING, EXPERIENCE_LISTING]}
                />
            );

            const stub = await screen.findByTestId('listing-views-daily-chart-stub');
            expect(screen.getAllByTestId('listing-views-daily-chart-stub')).toHaveLength(1);
            expect(stub).toHaveAttribute('data-vertical', 'experience');
        });

        it('renders no chart when the vertical only has PURGED listings', async () => {
            mockGetViews.mockResolvedValue({ ok: true, data: [] });

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[{ ...GASTRO_LISTING, purged: true }]}
                />
            );

            await waitFor(() => expect(mockGetViews).toHaveBeenCalledTimes(1));
            await act(async () => undefined);
            expect(screen.queryByTestId('listing-views-daily-chart-stub')).toBeNull();
        });

        it('hands the new window to the chart on toggle WITHOUT remounting it', async () => {
            let resolveSecond: (value: { ok: true; data: [] }) => void = () => undefined;
            mockGetViews.mockResolvedValueOnce({ ok: true, data: [] });
            mockGetViews.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );

            render(
                <ListingViewsWidget
                    locale="es"
                    listings={[GASTRO_LISTING]}
                />
            );

            const stub = await screen.findByTestId('listing-views-daily-chart-stub');
            // `findBy*` resolves on commit; the island's mount effect is passive.
            await act(async () => undefined);
            expect(stub).toHaveAttribute('data-window', '30d');
            expect(mockChartMounted).toHaveBeenCalledTimes(1);

            // `fireEvent` is act-wrapped: the click re-renders before returning.
            fireEvent.click(screen.getByText('7 días'));

            // The views read is still in flight: the chart must not vanish.
            expect(mockGetViews).toHaveBeenCalledTimes(2);
            expect(screen.getByTestId('listing-views-daily-chart-stub')).toHaveAttribute(
                'data-window',
                '7d'
            );

            await act(async () => {
                resolveSecond({ ok: true, data: [] });
            });

            // Same DOM node, handed the new prop; never torn down and rebuilt.
            expect(screen.getByTestId('listing-views-daily-chart-stub')).toBe(stub);
            expect(stub).toHaveAttribute('data-window', '7d');
            expect(mockChartMounted).toHaveBeenCalledTimes(1);
            expect(mockChartUnmounted).not.toHaveBeenCalled();
        });
    });
});
