/**
 * HOS-4044: the pages of an accommodation show the tab of the units only for a complex or hotel,
 * and its own page asks for the permission and starts again for each listing.
 */
import { PermissionEnum } from '@repo/schemas';
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AccommodationSubTabLayout } from '@/features/accommodations/components/AccommodationSubTabLayout';
import { Route as ViewRoute } from '@/routes/_authed/catalogo/alojamientos/$id';
import { Route as CommonAreasRoute } from '@/routes/_authed/catalogo/alojamientos/$id_.common-areas';
import { Route as EditRoute } from '@/routes/_authed/catalogo/alojamientos/$id_.edit';
import { Route as UnitsRoute } from '@/routes/_authed/catalogo/alojamientos/$id_.units';

const { state } = vi.hoisted(() => ({
    state: { id: 'a1', family: 'SINGLE' as string | undefined }
}));
vi.mock('@/features/accommodations/hooks/useAccommodationQuery', () => ({
    useAccommodationQuery: () => ({ data: { ownerId: 'o1', name: 'Río', family: state.family } })
}));
vi.mock('@/features/accommodations/hooks/useAccommodationPage', () => ({
    useAccommodationPage: () => ({ sections: [], userPermissions: [], entity: undefined })
}));
vi.mock('@/features/accommodations/hooks/useAccommodationHeaderProps', () => ({
    useAccommodationHeaderProps: () => ({})
}));
vi.mock('@/components/layout/PageTabs', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/components/layout/PageTabs')>()),
    PageTabs: ({ tabs }: { tabs: readonly { id: string }[] }) => (
        <nav>{tabs.map(({ id }) => id).join(' ')}</nav>
    )
}));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/RevalidateEntityButton', () => ({ RevalidateEntityButton: () => null }));
vi.mock('@/components/entity-pages/EntityPageBase', () => ({ EntityPageBase: () => null }));
vi.mock('@/features/listing/components/ListingModerationCard', () => ({
    ListingModerationCard: () => null
}));
vi.mock('@/features/listing/components/ListingPurgeOnRequestCard', () => ({
    ListingPurgeOnRequestCard: () => null
}));
vi.mock('@/features/accommodations/components/units/CommonAreasPanel', () => ({
    CommonAreasPanel: ({ accommodationId }: { accommodationId: string }) => {
        const [openedFor] = useState(accommodationId);
        return <p>opened for {openedFor}</p>;
    }
}));
vi.mock('@/features/accommodations/components/units/UnitGroupsPanel', () => ({
    UnitGroupsPanel: ({ accommodationId }: { accommodationId: string }) => {
        const [openedFor] = useState(accommodationId);
        return <p>opened for {openedFor}</p>;
    }
}));

/** A route, as the parts these tests use. */
interface TestedRoute {
    readonly options: { readonly component?: unknown; readonly beforeLoad?: unknown };
}

const pageOf = (route: unknown): ComponentType => {
    Object.assign(route as object, { useParams: () => ({ id: state.id }) });
    return (route as TestedRoute).options.component as ComponentType;
};
const Layout = () => (
    <AccommodationSubTabLayout accommodationId="a1">{null}</AccommodationSubTabLayout>
);
const COMMON_TABS = 'overview gallery amenities reviews pricing seo faqs occupancy';

beforeEach(() => {
    state.id = 'a1';
    state.family = 'SINGLE';
});

it.each([
    ['the overview', () => pageOf(ViewRoute)],
    ['the edit form', () => pageOf(EditRoute)],
    ['the other tabs', () => Layout]
])('%s shows the units of a complex or hotel, and a common listing as before', (_name, load) => {
    const Page = load();
    const tabsOf = (family: string | undefined) => {
        state.family = family;
        render(<Page />);
        const ids = screen.getByRole('navigation').textContent?.split(' ') ?? [];
        cleanup();
        return ids;
    };

    const common = tabsOf('SINGLE');
    expect(common).toEqual(COMMON_TABS.split(' '));
    expect(tabsOf(undefined)).toEqual(common);
    for (const family of ['COMPLEX', 'HOTEL']) {
        const ids = tabsOf(family);
        expect(ids[1]).toBe('units');
        expect(ids[2]).toBe('common-areas');
        expect(ids.filter((id) => id !== 'units' && id !== 'common-areas')).toEqual(common);
    }
});

const OWN_PAGES = [
    ['units', UnitsRoute],
    ['common areas', CommonAreasRoute]
] as const;

it.each(OWN_PAGES)('the page of the %s starts again for another listing', (_name, route) => {
    const Page = pageOf(route);
    const { rerender } = render(<Page />);
    expect(screen.getByText('opened for a1')).toBeInTheDocument();

    state.id = 'a2';
    rerender(<Page />);
    expect(screen.getByText('opened for a2')).toBeInTheDocument();
});

it.each(OWN_PAGES)('the page of the %s needs to see every accommodation', (_name, route) => {
    const enter = (permissions: readonly PermissionEnum[]) => () =>
        ((route as unknown as TestedRoute).options.beforeLoad as (input: unknown) => void)({
            context: { permissions }
        });

    expect(
        enter([PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.ACCOMMODATION_VIEW_ALL])
    ).not.toThrow();
    expect(enter([PermissionEnum.ACCESS_API_ADMIN])).toThrow();
    expect(enter([PermissionEnum.ACCOMMODATION_VIEW_ALL])).toThrow();
});
