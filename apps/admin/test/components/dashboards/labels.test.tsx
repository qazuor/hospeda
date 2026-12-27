/**
 * Every reader of a config label accepts both forms of it (HOS-3680): a single
 * string and the old `{ es, en, pt }` object.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DashboardRenderer } from '@/components/dashboards/DashboardRenderer';
import { DashboardSchema, type I18nLabel, SectionSchema } from '@/config/ia/schema';
import { getDocumentTitle } from '@/lib/nav/document-title';

/** No source is registered: each card shows its title and the unavailable state. */
vi.mock('@/contexts/dashboard-resolver-context', () => ({
    DashboardResolverProvider: ({ children }: { readonly children: ReactNode }) => children,
    useDashboardResolver: () => ({
        resolveForScope: () => ({
            found: false,
            options: { queryKey: ['missing'], queryFn: async () => null }
        })
    })
}));

const FORMS: ReadonlyArray<readonly [string, I18nLabel]> = [
    ['a string', 'Etiqueta'],
    ['the old object', { es: 'Etiqueta', en: 'Label', pt: 'Rótulo' }]
];

/** Every widget type with a live card, plus one that renders the deferred card. */
const WIDGET_TYPES = ['kpi', 'list', 'chart', 'status', 'views', 'callout'] as const;

const CASES = WIDGET_TYPES.flatMap((type) =>
    FORMS.map(([form, label]) => [type, form, label] as const)
);

describe('config labels (AC-F3-5.4)', () => {
    it.each(CASES)('the %s card shows %s', (type, _form, label) => {
        const dashboard = DashboardSchema.parse({
            widgets: [{ id: 'card', type, label, config: { source: 'missing.source' } }]
        });

        render(
            <QueryClientProvider client={new QueryClient()}>
                <DashboardRenderer
                    dashboard={dashboard}
                    userRole="ADMIN"
                />
            </QueryClientProvider>
        );

        expect(screen.getByText('Etiqueta')).toBeInTheDocument();
    });

    it.each(FORMS)('the document title shows %s', (_form, label) => {
        const section = SectionSchema.parse({
            id: 'catalogo',
            label,
            icon: 'HomeIcon',
            route: '/accommodations',
            sidebar: null
        });

        expect(
            getDocumentTitle({ pathname: '/accommodations/1', sections: { catalogo: section } })
        ).toBe('Etiqueta · Hospeda Admin');
    });

    it('falls back to the base title outside every section', () => {
        expect(getDocumentTitle({ pathname: '/nowhere', sections: {} })).toBe('Hospeda Admin');
    });
});
