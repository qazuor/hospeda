/**
 * HOS-1188 regressions for the ADMIN summary variant of `ViewsWidget`, run with
 * the REAL `@repo/i18n` translations (no mocked `t`) so the labels and the
 * "unique/total" suffixes are proven to come from the shared keys and to follow
 * the active locale, not from copy hard-coded in Spanish.
 */

import { LocaleProvider, useTranslations } from '@repo/i18n';
import { TRACKABLE_ENTITY_TYPES } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Widget } from '@/config/ia/schema';
import { ViewsWidget } from '../ViewsWidget';

const mockResolveForScope = vi.fn();

vi.mock('@/contexts/dashboard-resolver-context', () => ({
    useDashboardResolver: () => ({ resolveForScope: mockResolveForScope })
}));

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { id: 'u-1', role: 'ADMIN' } }),
    useHasPermission: vi.fn(() => true),
    useHasRole: vi.fn(() => false),
    useHasAnyRole: vi.fn(() => false)
}));

// Real translations: override the global key-echo mock of the admin test setup.
vi.mock('@/hooks/use-translations', () => ({ useTranslations }));

const mockFetchApi = vi.fn();
vi.mock('@/lib/api/client', () => ({
    fetchApi: (...args: unknown[]) => mockFetchApi(...args)
}));

const adminWidget: Widget = {
    id: 'admin-card-views',
    type: 'views',
    label: { es: 'Vistas de plataforma', en: 'Platform views', pt: 'Visualizações' },
    scope: 'all',
    onMissing: 'hide',
    config: { source: 'admin.views.summary', viewsVariant: 'admin-summary', accent: 'sky' }
};

function renderWidget({ locale }: { readonly locale: 'es' | 'en' | 'pt' }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree: ReactNode = (
        <QueryClientProvider client={client}>
            <LocaleProvider locale={locale}>
                <ViewsWidget widget={adminWidget} />
            </LocaleProvider>
        </QueryClientProvider>
    );
    return render(tree);
}

const SUMMARY_ROWS = {
    data: {
        success: true,
        data: [
            { entityType: 'ACCOMMODATION', unique: 100, total: 400 },
            { entityType: 'VENUE', unique: 12, total: 34 },
            { entityType: 'EXPERIENCE', unique: 5, total: 6 },
            { entityType: 'PARTNER', unique: 1, total: 2 }
        ]
    },
    status: 200
};

const EXPECTED = {
    es: {
        labels: [
            'Alojamientos',
            'Publicaciones',
            'Eventos',
            'Comer y salir',
            'Experiencias',
            'Partners'
        ],
        unique: '12 únicos',
        total: '34 totales'
    },
    en: {
        labels: [
            'Accommodations',
            'Posts',
            'Events',
            'Food & nightlife',
            'Experiences',
            'Partners'
        ],
        unique: '12 unique',
        total: '34 total'
    },
    pt: {
        labels: [
            'Hospedagens',
            'Publicações',
            'Eventos',
            'Comer e sair',
            'Experiências',
            'Partners'
        ],
        unique: '12 únicos',
        total: '34 totais'
    }
} as const;

describe('ViewsWidget admin summary shows every trackable type, localized (HOS-1188)', () => {
    beforeEach(() => {
        mockFetchApi.mockReset();
        mockResolveForScope.mockReturnValue({
            found: true,
            options: {
                queryKey: ['dashboard', 'admin.views.summary', 'ADMIN', 'all'],
                queryFn: async () => null,
                staleTime: 60_000
            }
        });
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('should render one row per type with %s labels and suffixes', async (locale) => {
        // Arrange
        mockFetchApi.mockResolvedValueOnce(SUMMARY_ROWS);

        // Act
        renderWidget({ locale });

        // Assert
        await waitFor(() => {
            expect(screen.getByTestId('views-admin-summary')).toBeInTheDocument();
        });
        const rows = screen.getAllByTestId('views-admin-row');
        expect(rows).toHaveLength(TRACKABLE_ENTITY_TYPES.length);
        const rowText = rows.map((row) => row.textContent ?? '');
        EXPECTED[locale].labels.forEach((label, i) => {
            expect(rowText[i]).toContain(label);
        });
        const venueRow = rows[3] as HTMLElement;
        expect(within(venueRow).getByTestId('views-unique').textContent).toBe(
            EXPECTED[locale].unique
        );
        expect(within(venueRow).getByTestId('views-total').textContent).toBe(
            EXPECTED[locale].total
        );
        expect(rowText.join(' ')).not.toContain('MISSING');
    });
});
