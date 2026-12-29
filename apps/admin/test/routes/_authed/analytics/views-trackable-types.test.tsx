/**
 * HOS-1188 regressions for the `/plataforma/metricas/vistas` page: the summary cards, the
 * top-10 rankings and the daily-series chart must cover EVERY trackable entity
 * type, with labels that exist in es/en/pt.
 *
 * Unlike `views.test.tsx` (which echoes translation keys), this file uses the
 * REAL `@repo/i18n` translations: nothing is mocked or defaulted, so a missing
 * `labelVenue` or a render capped to three types fails here.
 */

import { LocaleProvider, trans, useTranslations } from '@repo/i18n';
import { TRACKABLE_ENTITY_TYPES } from '@repo/schemas';
import { waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
    VIEW_ENTITY_CHART_LABEL_KEYS,
    VIEW_ENTITY_LABEL_KEYS
} from '@/lib/analytics/views-entity-types';
import { renderWithProviders } from '../../../helpers/render-with-providers';

// Real translations instead of the global key-echo mock.
vi.mock('@/hooks/use-translations', () => ({ useTranslations }));

// Lines are rendered as probes so the chart series set is observable in jsdom.
vi.mock('recharts', () => ({
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    LineChart: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="chart">{children}</div>
    ),
    Line: ({ dataKey }: { dataKey: string }) => <span data-testid={`chart-line-${dataKey}`} />,
    Legend: () => null,
    Tooltip: () => null,
    XAxis: () => null,
    YAxis: () => null
}));

const SUMMARY_ROWS = TRACKABLE_ENTITY_TYPES.map((entityType, i) => ({
    entityType,
    unique: 10 + i,
    total: 100 + i
}));
const TOP_ROWS = [{ entityId: 'entity-1', unique: 3, total: 4 }];
const DAILY_ROWS = TRACKABLE_ENTITY_TYPES.map((entityType) => ({
    date: '2026-06-01',
    entityType,
    total: 1
}));

vi.mock('@tanstack/react-query', async (importActual) => {
    const actual = await importActual<typeof import('@tanstack/react-query')>();
    return {
        ...actual,
        useQuery: vi.fn(({ queryKey }: { queryKey: readonly unknown[] }) => {
            const key = queryKey[0] as string;
            if (key === 'admin-views-summary') return { data: SUMMARY_ROWS, isLoading: false };
            if (key === 'admin-views-top') return { data: TOP_ROWS, isLoading: false };
            if (key === 'admin-views-daily-series') {
                return { data: DAILY_ROWS, isLoading: false, isError: false };
            }
            return { data: undefined, isLoading: false, isError: false };
        }),
        useQueries: vi.fn(({ queries }: { queries: unknown[] }) =>
            queries.map(() => ({ data: null, isLoading: false, isError: false }))
        )
    };
});

import { Route } from '@/routes/_authed/plataforma/metricas/vistas';

const LOCALES = ['es', 'en', 'pt'] as const;

function renderPage({ locale }: { readonly locale: (typeof LOCALES)[number] }) {
    const Page = Route.options.component;
    if (!Page) throw new Error('Component not found in Route.options');
    return renderWithProviders(
        <LocaleProvider locale={locale}>
            <Page />
        </LocaleProvider>
    );
}

function label({ locale, type }: { locale: (typeof LOCALES)[number]; type: string }): string {
    const key = VIEW_ENTITY_LABEL_KEYS[type as keyof typeof VIEW_ENTITY_LABEL_KEYS];
    return (trans[locale] as Record<string, string>)[key] as string;
}

describe('/plataforma/metricas/vistas covers every trackable type (HOS-1188)', () => {
    it.each(LOCALES)('should render one summary card per type in %s', async (locale) => {
        // Act
        const { container } = renderPage({ locale });

        // Assert
        await waitFor(() => {
            const section = container.querySelector(
                'section[aria-labelledby="summary-section-heading"]'
            ) as HTMLElement;
            expect(section).not.toBeNull();
            for (const type of TRACKABLE_ENTITY_TYPES) {
                expect(within(section).getByText(label({ locale, type }))).toBeTruthy();
            }
            // each card shows its own total
            for (const row of SUMMARY_ROWS) {
                expect(within(section).getAllByText(String(row.total)).length).toBeGreaterThan(0);
            }
        });
    });

    it('should render one ranking table per type', async () => {
        // Act
        const { container } = renderPage({ locale: 'es' });

        // Assert
        await waitFor(() => {
            const section = container.querySelector(
                'section[aria-labelledby="top10-section-heading"]'
            ) as HTMLElement;
            expect(section.querySelectorAll('table')).toHaveLength(TRACKABLE_ENTITY_TYPES.length);
            for (const type of TRACKABLE_ENTITY_TYPES) {
                expect(
                    within(section).getByRole('heading', {
                        level: 4,
                        name: label({ locale: 'es', type })
                    })
                ).toBeTruthy();
            }
        });
    });

    it('should render one chart line per type', async () => {
        // Act
        const { queryByTestId } = renderPage({ locale: 'es' });

        // Assert
        await waitFor(() => {
            for (const type of TRACKABLE_ENTITY_TYPES) {
                expect(queryByTestId(`chart-line-${type}`)).not.toBeNull();
            }
        });
    });
});

describe('views analytics labels exist in every locale without fallback (HOS-1188)', () => {
    const KEYS = [
        ...Object.values(VIEW_ENTITY_LABEL_KEYS),
        ...Object.values(VIEW_ENTITY_CHART_LABEL_KEYS)
    ];

    it.each(LOCALES)('should define every label and chart key in %s', (locale) => {
        // Arrange
        const catalog = trans[locale] as Record<string, string | undefined>;

        // Assert — read the locale catalog directly: no es fallback, no mocked t().
        const missing = KEYS.filter((key) => !catalog[key] || catalog[key] === key);
        expect(missing).toEqual([]);
    });

    it('should cover every trackable type in both key maps', () => {
        expect(Object.keys(VIEW_ENTITY_LABEL_KEYS).sort()).toEqual(
            [...TRACKABLE_ENTITY_TYPES].sort()
        );
        expect(Object.keys(VIEW_ENTITY_CHART_LABEL_KEYS).sort()).toEqual(
            [...TRACKABLE_ENTITY_TYPES].sort()
        );
    });
});
