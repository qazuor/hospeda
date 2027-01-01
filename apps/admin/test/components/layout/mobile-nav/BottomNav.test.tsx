import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    commandPaletteStore,
    isCommandPaletteOpen
} from '@/components/search/command-palette-store';
import type { RoleConfig, Section } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';

// ---------------------------------------------------------------------------
// Mock TanStack Router
// ---------------------------------------------------------------------------

const mockNavigate = vi.fn();

vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        children,
        className,
        'aria-current': ariaCurrent,
        'data-section-id': dataSectionId
    }: {
        to: string;
        children: ReactNode;
        className?: string;
        'aria-current'?: string | boolean;
        'data-section-id'?: string;
    }) => (
        <a
            href={to}
            className={className}
            aria-current={ariaCurrent as 'page' | undefined}
            data-section-id={dataSectionId}
        >
            {children}
        </a>
    ),
    useNavigate: () => mockNavigate,
    useLocation: () => ({ pathname: '/inicio' })
}));

// ---------------------------------------------------------------------------
// Mock translations + localized label
// ---------------------------------------------------------------------------

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (k: string) => k, locale: 'es' })
}));

// ---------------------------------------------------------------------------
// Mock icons
// ---------------------------------------------------------------------------

vi.mock('@/lib/nav-icon-map', () => ({
    resolveNavIcon: ({ iconName }: { iconName: string }) => {
        const MockIcon = ({ 'aria-hidden': _h, weight: _w, ...p }: Record<string, unknown>) => (
            <span
                data-testid={`icon-${iconName}`}
                {...p}
            />
        );
        MockIcon.displayName = `MockIcon(${iconName})`;
        return MockIcon;
    }
}));

// ---------------------------------------------------------------------------
// Controllable mocks
// ---------------------------------------------------------------------------

let mockRoleConfig: RoleConfig | undefined;
let mockUserPermissions: string[] = [];
let mockActiveSection: Section | undefined;

vi.mock('@/hooks/use-current-role-config', () => ({
    useCurrentRoleConfig: () => mockRoleConfig
}));

vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => mockUserPermissions
}));

vi.mock('@/hooks/use-current-section', () => ({
    useCurrentSection: () => mockActiveSection
}));

// ---------------------------------------------------------------------------
// Mock validatedConfig with deterministic fixtures.
// NOTE: vi.mock factories are hoisted; fixture objects must be inlined.
// Fixture consts used in test assertions are declared AFTER vi.mock blocks.
// ---------------------------------------------------------------------------

vi.mock('@/config/ia/validate', () => ({
    validatedConfig: {
        sections: {
            pendientes: {
                id: 'pendientes',
                label: 'Pendientes',
                route: '/pendientes',
                sidebar: null
            },
            clientes: {
                id: 'clientes',
                label: 'Clientes y cobros',
                route: '/clientes',
                sidebar: null
            },
            mixta: {
                id: 'mixta',
                label: 'Mixta',
                route: '/mixta',
                defaultRoute: '/mixta/ajustes',
                sidebar: 'mixtaSidebar'
            },
            inicio: {
                id: 'inicio',
                label: 'Inicio',
                icon: 'HouseIcon',
                route: '/inicio',
                defaultRoute: '/inicio/dashboard',
                sidebar: 'inicioSidebar'
            },
            catalogo: {
                id: 'catalogo',
                label: 'Catálogo',
                icon: 'PackageIcon',
                route: '/catalogo',
                sidebar: 'catalogoSidebar'
            },
            // sidebar:null sections are always visible (no items to filter) — used
            // to exercise the compact (icon-only) threshold without permission setup.
            s3: { id: 's3', label: 'S3', route: '/s3', sidebar: null },
            s4: { id: 's4', label: 'S4', route: '/s4', sidebar: null },
            s5: { id: 's5', label: 'S5', route: '/s5', sidebar: null },
            s6: { id: 's6', label: 'S6', route: '/s6', sidebar: null },
            s7: { id: 's7', label: 'S7', route: '/s7', sidebar: null }
        },
        sidebars: {
            mixtaSidebar: {
                items: [
                    {
                        type: 'link',
                        id: 'mixta-ajustes',
                        label: 'Ajustes',
                        route: '/mixta/ajustes',
                        exact: false,
                        onMissing: 'hide',
                        permissions: ['ACCOMMODATION_VIEW_ALL']
                    },
                    {
                        type: 'link',
                        id: 'mixta-conversaciones',
                        label: 'Conversaciones',
                        route: '/mixta/conversaciones',
                        exact: false,
                        onMissing: 'hide',
                        permissions: ['ACCOMMODATION_CREATE']
                    }
                ]
            },
            inicioSidebar: {
                items: [
                    {
                        type: 'link',
                        id: 'link-public',
                        label: 'Public',
                        route: '/inicio/dashboard',
                        exact: false,
                        onMissing: 'disable'
                    }
                ]
            },
            catalogoSidebar: {
                items: [
                    {
                        type: 'link',
                        id: 'link-gated',
                        label: 'Gated',
                        route: '/catalogo/alojamientos',
                        exact: false,
                        onMissing: 'hide',
                        permissions: ['ACCOMMODATION_VIEW_ALL']
                    }
                ]
            }
        },
        createActions: {
            newAccommodation: {
                id: 'newAccommodation',
                label: 'Nuevo alojamiento',
                route: '/catalogo/alojamientos/new',
                icon: 'AccommodationIcon',
                permissions: ['ACCOMMODATION_CREATE']
            }
        },
        roles: {}
    }
}));

// ---------------------------------------------------------------------------
// Fixture consts — defined AFTER vi.mock blocks, used in test assertions.
// ---------------------------------------------------------------------------

const SECTION_INICIO: Section = {
    id: 'inicio',
    label: 'Inicio',
    icon: 'HouseIcon',
    route: '/inicio',
    defaultRoute: '/inicio/dashboard',
    sidebar: 'inicioSidebar'
};

vi.mock('@/config/ia/permission-bundles', () => ({
    expandPermissions: ({ expressions }: { expressions: readonly string[] }) => {
        const map: Record<string, string> = {
            ACCOMMODATION_VIEW_ALL: 'accommodation.viewAll',
            ACCOMMODATION_CREATE: 'accommodation.create'
        };
        return expressions.flatMap((expr) => {
            if (expr === '*') return ['accommodation.viewAll', 'accommodation.create'];
            const resolved = map[expr];
            if (!resolved) throw new Error(`Unknown permission: ${expr}`);
            return [resolved];
        });
    }
}));

vi.mock('@/lib/utils', () => ({
    cn: (...cls: (string | undefined | false)[]) => cls.filter(Boolean).join(' ')
}));

// ---------------------------------------------------------------------------
// Import after mocks
// ---------------------------------------------------------------------------

import { BottomNav } from '@/components/layout/mobile-nav/BottomNav';

const openMobile = vi.fn();
const closeMobile = vi.fn();
vi.mock('@/contexts/sidebar-context', () => ({
    useSidebarContext: () => ({ openMobile, closeMobile, isMobileOpen: false })
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildRoleConfig(bottomNav: string[] | null): RoleConfig {
    return {
        enabled: true,
        label: 'Admin',
        mainMenu: ['inicio', 'catalogo'],
        topbar: { showSearch: true, showQuickCreate: null, accountInMenu: true },
        mobile: { bottomNav },
        labelOverrides: {}
    };
}

function setRole(config: RoleConfig | undefined): void {
    mockRoleConfig = config;
}

function setPermissions(...perms: string[]): void {
    mockUserPermissions = [...perms];
}

function setActiveSection(section: Section | undefined): void {
    mockActiveSection = section;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BottomNav', () => {
    beforeEach(() => {
        mockRoleConfig = undefined;
        mockUserPermissions = [];
        mockActiveSection = undefined;
        mockNavigate.mockClear();
    });

    describe('null / no-render cases', () => {
        it('renders nothing when no role config', () => {
            setRole(undefined);
            const { container } = render(<BottomNav />);
            expect(container.firstChild).toBeNull();
        });

        it('renders nothing when bottomNav is null', () => {
            setRole(buildRoleConfig(null));
            const { container } = render(<BottomNav />);
            expect(container.firstChild).toBeNull();
        });
    });

    describe('section rendering', () => {
        it.each([
            ['its landing', 'accommodation.viewAll', '/mixta/ajustes'],
            ['the first entry they can open', 'accommodation.create', '/mixta/conversaciones']
        ])('opens a section on %s (HOS-4182)', (_name, permission, href) => {
            setRole(buildRoleConfig(['mixta']));
            setPermissions(permission);
            render(<BottomNav />);
            expect(screen.getByRole('link')).toHaveAttribute('href', href);
        });

        it('renders bottomNav section links in declared order', () => {
            setRole(buildRoleConfig(['inicio', 'catalogo']));
            setPermissions('accommodation.viewAll'); // grants catalogo
            render(<BottomNav />);

            const links = screen.getAllByRole('link');
            expect(links[0]).toHaveAttribute('data-section-id', 'inicio');
            expect(links[1]).toHaveAttribute('data-section-id', 'catalogo');
        });

        it('renders section labels', () => {
            setRole(buildRoleConfig(['inicio']));
            render(<BottomNav />);
            expect(screen.getByText('Inicio')).toBeInTheDocument();
        });

        it('uses section.defaultRoute as href when available', () => {
            setRole(buildRoleConfig(['inicio']));
            render(<BottomNav />);
            expect(screen.getByRole('link')).toHaveAttribute('href', '/inicio/dashboard');
        });

        it('falls back to section.route when defaultRoute is absent', () => {
            setRole(buildRoleConfig(['catalogo']));
            setPermissions('accommodation.viewAll');
            render(<BottomNav />);
            expect(screen.getByRole('link')).toHaveAttribute('href', '/catalogo');
        });
    });

    describe('active state', () => {
        it('marks the active section with aria-current="page"', () => {
            setRole(buildRoleConfig(['inicio', 'catalogo']));
            setPermissions('accommodation.viewAll');
            setActiveSection(SECTION_INICIO);
            render(<BottomNav />);

            const activeLink = screen.getByRole('link', { current: 'page' });
            expect(activeLink).toHaveAttribute('data-section-id', 'inicio');
        });

        it('does not set aria-current on inactive sections', () => {
            setRole(buildRoleConfig(['inicio', 'catalogo']));
            setPermissions('accommodation.viewAll');
            setActiveSection(SECTION_INICIO);
            render(<BottomNav />);

            const catalogoLink = screen.getByRole('link', {
                name: (_name, el) => el.getAttribute('data-section-id') === 'catalogo'
            });
            expect(catalogoLink).not.toHaveAttribute('aria-current');
        });
    });

    describe('permission-driven section visibility', () => {
        it('hides a section when user has 0 accessible items in its sidebar', () => {
            // catalogo sidebar: gated item with onMissing:'hide', user has no access
            setRole(buildRoleConfig(['inicio', 'catalogo']));
            setPermissions(); // no perms
            render(<BottomNav />);

            expect(screen.queryByText('Catálogo')).not.toBeInTheDocument();
            expect(screen.getByText('Inicio')).toBeInTheDocument();
        });

        it('shows a section when user has the required permission', () => {
            setRole(buildRoleConfig(['catalogo']));
            setPermissions('accommodation.viewAll');
            render(<BottomNav />);
            expect(screen.getByText('Catálogo')).toBeInTheDocument();
        });
    });

    describe('mobile-only visibility', () => {
        it('renders the nav element with md:hidden class for mobile-only display', () => {
            setRole(buildRoleConfig(['inicio']));
            render(<BottomNav />);

            const nav = screen.getByRole('navigation', { name: 'admin-nav.mobile.navigation' });
            expect(nav.className).toContain('md:hidden');
        });
    });

    describe('accessibility', () => {
        it('has navigation role with accessible label', () => {
            setRole(buildRoleConfig(['inicio']));
            render(<BottomNav />);
            expect(
                screen.getByRole('navigation', { name: 'admin-nav.mobile.navigation' })
            ).toBeInTheDocument();
        });
    });
});

vi.mock('@/features/pending-work/hooks/usePendingWork', () => ({
    usePendingWork: () => ({ data: { knownTotal: 8, unreadableCount: 1 }, isError: false })
}));

it('shows five labeled mobile targets with safe area and the pending snapshot', () => {
    mockRoleConfig = buildRoleConfig(['pendientes', 'clientes', 'inicio']);
    const { getByRole } = render(<BottomNav />);
    const nav = getByRole('navigation');
    expect(nav).toHaveClass('md:hidden', 'pb-[env(safe-area-inset-bottom)]');
    const targets = [...within(nav).getAllByRole('link'), ...within(nav).getAllByRole('button')];
    expect(targets).toHaveLength(5);
    for (const target of targets) expect(target).toHaveClass('min-h-11', 'min-w-11');
    expect(within(nav).getByText('Clientes')).toBeVisible();
    expect(within(nav).getByText('8+')).toBeVisible();
});

it('opens search through the shared command palette store', () => {
    mockRoleConfig = buildRoleConfig(['inicio', 'catalogo']);
    commandPaletteStore.close();
    render(<BottomNav />);
    try {
        fireEvent.click(screen.getByRole('button', { name: 'admin-nav.mobile.search' }));
        expect(isCommandPaletteOpen()).toBe(true);
    } finally {
        commandPaletteStore.close();
    }
});

it('opens the full menu through the shared sidebar context', () => {
    mockRoleConfig = buildRoleConfig(['inicio', 'catalogo']);
    render(<BottomNav />);
    fireEvent.click(screen.getByRole('button', { name: 'admin-nav.mobile.menu' }));
    expect(openMobile).toHaveBeenCalledOnce();
});

it('uses a renamed section label from the shared definition', () => {
    mockRoleConfig = buildRoleConfig(['clientes', 'inicio']);
    const section = validatedConfig.sections.clientes;
    if (!section) throw new Error('Missing clients fixture');
    const original = section.label;
    Object.assign(section, { label: 'Cuentas y cobros' });
    try {
        render(<BottomNav />);
        expect(screen.getByRole('link', { name: 'Cuentas' })).toBeVisible();
    } finally {
        Object.assign(section, { label: original });
    }
});
