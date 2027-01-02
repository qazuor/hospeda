/**
 * @file detail-actions.test.tsx
 * @description The actions of a detail page name what they act on, never by its id (HOS-4598).
 * The buttons and cards are stubbed to print the name they are given.
 */
import { render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const ID = '11111111-1111-4111-8111-111111111111';
const page = vi.hoisted(() => ({ entity: undefined as Record<string, unknown> | undefined }));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: object) => ({
        options,
        useParams: () => ({ id: '11111111-1111-4111-8111-111111111111' })
    }),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { readonly children: ReactNode }) => <a href="/">{children}</a>
}));

const usePage = () => ({ entity: page.entity, sections: [], userPermissions: [], canEdit: false });
vi.mock('@/features/host-trades/hooks/useHostTradePage', () => ({
    useHostTradePage: () => usePage()
}));
vi.mock('@/features/attractions/hooks/useAttractionPage', () => ({
    useAttractionPage: () => usePage()
}));
vi.mock('@/features/points-of-interest/hooks/usePointOfInterestPage', () => ({
    usePointOfInterestPage: () => usePage()
}));
vi.mock('@/features/venue', () => ({
    useVenuePage: () => usePage(),
    useAssignVenueOwnerMutation: () => ({ isPending: false, mutate: vi.fn() })
}));
vi.mock('@/features/experience', () => ({
    useExperiencePage: () => usePage(),
    useAssignExperienceOwnerMutation: () => ({ isPending: false, mutate: vi.fn() })
}));
vi.mock('@/components/entity-list/DeleteRowButton', () => ({
    DeleteRowButton: ({ entityName }: { readonly entityName: string }) => (
        <span data-testid="named">{entityName}</span>
    )
}));
vi.mock('@/features/listing/components/ListingPurgeOnRequestCard', () => ({
    ListingPurgeOnRequestCard: ({ entityName }: { readonly entityName: string }) => (
        <span data-testid="named">{entityName}</span>
    )
}));
vi.mock('@/features/listing/components/ListingModerationCard', () => ({
    ListingModerationCard: ({ entityName }: { readonly entityName: string }) => (
        <span data-testid="named">{entityName}</span>
    )
}));
vi.mock('@/features/listing/components/DisableExternalReputationButton', () => ({
    DisableExternalReputationButton: ({ entityName }: { readonly entityName: string }) => (
        <span data-testid="named">{entityName}</span>
    )
}));
vi.mock('@/components/entity-pages/EntityPageBase', () => ({ EntityPageBase: () => null }));
vi.mock('@/components/layout/PageTabs', () => ({
    PageTabs: () => null,
    venueTabs: [],
    experienceTabs: []
}));
vi.mock('@/components/selects/OwnerSelect', () => ({ OwnerSelect: () => null }));
vi.mock('@/features/points-of-interest/components/PointOfInterestSubTabLayout', () => ({
    PointOfInterestSubTabLayout: ({ children }: { readonly children: ReactNode }) => children
}));

const routes = [
    {
        kind: 'host trade',
        load: () => import('@/routes/_authed/clientes/oficios/$id'),
        named: { name: 'Plomería López' },
        shown: 'Plomería López',
        unnamed: 'admin-common.entityRef.types.hostTrade.unnamed'
    },
    {
        kind: 'attraction',
        load: () => import('@/routes/_authed/catalogo/atracciones/$id'),
        named: { name: 'Termas' },
        shown: 'Termas',
        unnamed: 'admin-common.entityRef.unnamedRecord.attraction'
    },
    {
        kind: 'point of interest',
        load: () => import('@/routes/_authed/catalogo/puntos-de-interes/$id'),
        named: { nameI18n: { es: 'Muelle', en: 'Pier', pt: 'Cais' } },
        shown: 'Muelle',
        unnamed: 'admin-common.entityRef.unnamedRecord.pointOfInterest'
    },
    {
        kind: 'venue',
        load: () => import('@/routes/_authed/catalogo/comer-y-salir/$id'),
        named: { name: 'La Costa' },
        shown: 'La Costa',
        unnamed: 'admin-common.entityRef.types.venue.unnamed'
    },
    {
        kind: 'experience',
        load: () => import('@/routes/_authed/catalogo/experiencias/$id'),
        named: { name: 'Kayak' },
        shown: 'Kayak',
        unnamed: 'admin-common.entityRef.types.experience.unnamed'
    }
] as const;

async function renderRoute(load: () => Promise<{ Route: unknown }>) {
    const { Route } = await load();
    const Page = (Route as { options: { component: ComponentType } }).options.component;
    return render(<Page />);
}

describe.each(routes)('$kind detail actions', ({ load, named, shown, unnamed }) => {
    // Importing a whole page can take longer than a test is given on a busy CI machine.
    beforeAll(load, 60_000);

    it('name the record', async () => {
        page.entity = { ...named };
        await renderRoute(load);
        for (const node of screen.getAllByTestId('named')) expect(node).toHaveTextContent(shown);
    });

    it('say the record has no name', async () => {
        page.entity = {};
        await renderRoute(load);
        for (const node of screen.getAllByTestId('named')) {
            expect(node).toHaveTextContent(unnamed);
            expect(node).not.toHaveTextContent(ID);
        }
    });

    it('are not offered before the record has loaded', async () => {
        page.entity = undefined;
        await renderRoute(load);
        expect(screen.queryByTestId('named')).not.toBeInTheDocument();
    });
});
