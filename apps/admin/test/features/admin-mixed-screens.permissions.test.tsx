/**
 * HOS-4497 (AC-F1-1.1): on the screens an ADMIN shares with SUPER_ADMIN, the part they cannot use
 * is hidden and the rest keeps working, without asking the API for anything it would refuse.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboards } from '@/config/ia/dashboards';
import { DashboardSchema } from '@/config/ia/schema';
import { TranslationSection } from '@/features/content/components/TranslationSection';
import { PartnerBillingSetupCard } from '@/features/partners/components/PartnerBillingSetupCard';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';
import { Route as UserPermissionsRoute } from '@/routes/_authed/clientes/usuarios/$id_.permissions';
import { Route as RevalidationRoute } from '@/routes/_authed/plataforma/cache/index';
import { ROLE_PERMISSIONS } from '../../../../packages/seed/src/required/rolePermissions.seed';

vi.unmock('@tanstack/react-router');

const fetchApi = vi.hoisted(() => vi.fn());
const permissions = vi.hoisted(() => ({ current: [] as readonly string[] }));

vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi
}));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: { id: 'u1', permissions: permissions.current },
        isAuthenticated: true,
        isLoading: false
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactElement }) => children
}));
vi.mock('@/features/users/components/UserSiblingPageShell', () => ({
    UserSiblingPageShell: ({ children }: { children: ReactElement }) => children
}));
vi.mock('@/features/users/components/roles/UserRolesCard', () => ({
    UserRolesCard: () => <div data-testid="user-roles" />
}));
vi.mock('@/features/users/components/permissions/PermissionOverridesCard', () => ({
    PermissionOverridesCard: () => <div data-testid="permission-overrides" />
}));

const ADMIN: readonly PermissionEnum[] = ROLE_PERMISSIONS[RoleEnum.ADMIN];
const SUPER_ADMIN: readonly PermissionEnum[] = Object.values(PermissionEnum);

const show = (ui: ReactElement, held: readonly PermissionEnum[]) => {
    permissions.current = held;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
};

const askedFor = () => fetchApi.mock.calls.map(([input]) => (input as { path: string }).path);

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockResolvedValue({ data: { success: true, data: { items: [] } } });
});

describe('the partner record', () => {
    const card = (
        <PartnerBillingSetupCard
            partnerId="27f9b37c-8d07-4f93-8340-6819e8740517"
            ownerUserId="20b9b37c-8d07-4f93-8340-6819e8740517"
        />
    );

    it('hides the billing card from an ADMIN and asks for no subscription', () => {
        show(card, ADMIN);
        expect(screen.queryByTestId('partner-billing-setup-card')).not.toBeInTheDocument();
        expect(askedFor()).toEqual([]);
    });

    it('shows it to SUPER_ADMIN', async () => {
        show(card, SUPER_ADMIN);
        expect(screen.getByTestId('partner-billing-setup-card')).toBeInTheDocument();
        await waitFor(() => expect(askedFor()[0]).toContain('/api/v1/admin/billing-subscription'));
    });
});

describe('the permissions of a user', () => {
    const Page = UserPermissionsRoute.options.component as ComponentType;
    vi.spyOn(UserPermissionsRoute, 'useParams').mockReturnValue({ id: 'u2' } as never);

    it('keeps the roles for an ADMIN, without the link to a page they cannot open', () => {
        show(<Page />, ADMIN);
        expect(screen.getByTestId('user-roles')).toBeInTheDocument();
        expect(document.querySelector('a[href="/plataforma/roles"]')).toBeNull();
        expect(screen.queryByTestId('permission-overrides')).not.toBeInTheDocument();
    });

    it('is complete for SUPER_ADMIN', () => {
        show(<Page />, SUPER_ADMIN);
        expect(document.querySelector('a[href="/plataforma/roles"]')).not.toBeNull();
        expect(screen.getByTestId('permission-overrides')).toBeInTheDocument();
    });
});

describe('the translations of a record', () => {
    const section = (
        <TranslationSection
            entityType="post"
            entityId="p1"
            entity={{ title: 'Hola', titleI18n: { es: 'Hola', en: 'Hello' } }}
        />
    );
    const buttons = () =>
        screen
            .queryAllByText(/aiTranslate\.(translateNow|editButton|retryButton)/)
            .map(({ textContent }) => textContent);

    it('without the translation permission shows the state and no buttons (HOS-4519)', () => {
        const without = SUPER_ADMIN.filter((held) => held !== PermissionEnum.AI_TRANSLATION_MANAGE);
        show(section, without);
        fireEvent.click(screen.getByTestId('accordion-header-translations'));
        expect(screen.getByText('Hello')).toBeInTheDocument();
        expect(buttons()).toEqual([]);
    });

    it('lets an ADMIN translate and edit (HOS-4519)', () => {
        show(section, ADMIN);
        fireEvent.click(screen.getByTestId('accordion-header-translations'));
        expect(buttons().length).toBeGreaterThan(0);
    });
});

describe('the revalidation settings', () => {
    const Page = RevalidationRoute.options.component as ComponentType;
    const config = {
        id: 'c1',
        entityType: 'accommodation',
        enabled: true,
        autoRevalidateOnChange: true,
        cronIntervalMinutes: 47,
        debounceSeconds: 13
    };

    it.each([
        ['an ADMIN reads them and cannot change them', ADMIN, false],
        ['SUPER_ADMIN changes them', SUPER_ADMIN, true]
    ] as const)('%s', async (_name, held, editable) => {
        fetchApi.mockResolvedValue({ data: { success: true, data: [config] } });
        show(<Page />, held);
        const toggles = await screen.findAllByRole('switch');
        expect(toggles).toHaveLength(2);
        for (const toggle of toggles) expect(toggle.hasAttribute('disabled')).toBe(!editable);
        expect(screen.getByText('47').closest('button') !== null).toBe(editable);
    });
});

describe('the home of the panel', () => {
    const cards = (held: readonly PermissionEnum[]) =>
        DashboardSchema.parse(dashboards.adminBaseDashboard)
            .widgets.filter(({ permissions: gate }) =>
                isPermissionGateGranted({ gate, userPermissions: held })
            )
            .map(({ config }) => (config as { source: string }).source);

    it('leaves out for an ADMIN the cards whose API refuses them, and only those', () => {
        const kept = cards(ADMIN);
        const complete = cards(SUPER_ADMIN);
        expect(complete.filter((source) => !kept.includes(source))).toEqual([
            'admin.crons.list',
            'admin.system.health'
        ]);
    });
});
