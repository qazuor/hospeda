/**
 * HOS-4497 (AC-F1-1.1): the panel shows an ADMIN only what their permissions allow. The menu, the
 * search and the landing of each section come from the permission, never from the role, and an
 * address typed by hand sends them to «sin permiso» instead of a screen that fails to load.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { isRedirect } from '@tanstack/react-router';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildNavigationIndex } from '@/components/search/build-navigation-index';
import { validatedConfig } from '@/config/ia/validate';
import { useVisibleSidebarItems } from '@/hooks/use-visible-sidebar-items';
import { hasSidebarAccessibleItem } from '@/lib/nav/permission-visibility';
import { Route as BillingSettingsRoute } from '@/routes/_authed/clientes/ajustes-de-cobro';
import { Route as PlanCatalogRoute } from '@/routes/_authed/clientes/planes';
import { Route as BusinessSummaryRoute } from '@/routes/_authed/clientes/resumen';
import { Route as SubscriptionsRoute } from '@/routes/_authed/clientes/suscripciones/index';
import { Route as AiSettingsRoute } from '@/routes/_authed/ia/ajustes';
import { Route as AiUsageRoute } from '@/routes/_authed/ia/consumo';
import { Route as AiCredentialsRoute } from '@/routes/_authed/ia/credenciales';
import { Route as WhatsappSpendRoute } from '@/routes/_authed/ia/gasto-whatsapp';
import { Route as AiPlaygroundRoute } from '@/routes/_authed/ia/playground';
import { Route as AiPromptsRoute } from '@/routes/_authed/ia/prompts';
import { Route as CriticalRoute } from '@/routes/_authed/plataforma/ajustes-criticos/index';
import { Route as CalendarsRoute } from '@/routes/_authed/plataforma/calendarios';
import { Route as CloudinaryRoute } from '@/routes/_authed/plataforma/cloudinary';
import { Route as CronRunsRoute } from '@/routes/_authed/plataforma/corridas';
import { Route as SentryIssuesRoute } from '@/routes/_authed/plataforma/errores';
import { Route as FlagRoute } from '@/routes/_authed/plataforma/flags/$id';
import { Route as FlagEditRoute } from '@/routes/_authed/plataforma/flags/$id_.edit';
import { Route as FlagsRoute } from '@/routes/_authed/plataforma/flags/index';
import { Route as FlagNewRoute } from '@/routes/_authed/plataforma/flags/new';
import { Route as AppLogsRoute } from '@/routes/_authed/plataforma/logs';
import { Route as AnalyticsUsageRoute } from '@/routes/_authed/plataforma/metricas/uso';
import { Route as PermissionsRoute } from '@/routes/_authed/plataforma/permisos';
import { Route as RolesRoute } from '@/routes/_authed/plataforma/roles';
import { Route as CronRoute } from '@/routes/_authed/plataforma/tareas';
import { ROLE_PERMISSIONS } from '../../../../../packages/seed/src/required/rolePermissions.seed';

vi.unmock('@tanstack/react-router');

let current: readonly PermissionEnum[] = [];
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => current }));

const ADMIN: readonly PermissionEnum[] = ROLE_PERMISSIONS[RoleEnum.ADMIN];
const SUPER_ADMIN: readonly PermissionEnum[] = Object.values(PermissionEnum);

/** The entries a section draws for these permissions, greyed ones included. */
const drawn = (sectionId: string, permissions: readonly PermissionEnum[]): string[] => {
    current = permissions;
    const sidebar = validatedConfig.sidebars[validatedConfig.sections[sectionId]?.sidebar ?? ''];
    const { result } = renderHook(() => useVisibleSidebarItems({ items: sidebar?.items ?? [] }));
    return result.current
        .flatMap((item) => (item.type === 'group' ? item.items : [item]))
        .flatMap((item) => (item.type === 'link' ? [item.route] : []));
};

/** What only SUPER_ADMIN can use: charging, critical settings, roles and AI settings. */
const RESTRICTED = [
    '/clientes/acuerdos',
    '/clientes/propuestas',
    '/clientes/suscripciones',
    '/clientes/conciliacion',
    '/clientes/devoluciones',
    '/clientes/planes',
    '/clientes/complementos',
    '/clientes/migracion-de-planes',
    '/clientes/plazos',
    '/clientes/ajustes-de-cobro',
    '/clientes/cotizaciones',
    '/clientes/accesos-permanentes',
    '/clientes/codigos-promocionales',
    '/clientes/referidos',
    '/plataforma/ajustes-criticos',
    '/comunicacion/avisos',
    '/plataforma/seo',
    '/plataforma/estadisticas-publicas',
    '/plataforma/estadisticas-publicas/enlaces',
    '/plataforma/tareas',
    '/plataforma/corridas',
    '/plataforma/logs',
    '/plataforma/cloudinary',
    '/plataforma/errores',
    '/plataforma/roles',
    '/plataforma/permisos',
    '/ia/ajustes',
    '/ia/credenciales',
    '/ia/prompts',
    '/ia/playground',
    '/ia/consumo',
    '/ia/gasto-whatsapp'
] as const;

const sectionIds = Object.keys(validatedConfig.sections);

describe('the menu of an ADMIN (HOS-4497)', () => {
    const all = (permissions: readonly PermissionEnum[]) =>
        sectionIds.flatMap((id) => drawn(id, permissions));

    it.each(RESTRICTED)('does not draw %s, not even greyed out', (route) => {
        expect(all(ADMIN)).not.toContain(route);
        expect(all(SUPER_ADMIN)).toContain(route);
    });

    it('keeps people and allies, and leaves charging out', () => {
        expect(drawn('clientes', ADMIN)).toEqual([
            '/clientes/usuarios',
            '/clientes/promociones',
            '/clientes/aliados',
            '/clientes/aliados/contactos',
            '/clientes/aliados/postulaciones',
            '/clientes/aliados/tipos',
            '/clientes/oficios',
            '/clientes/oficios/moderacion',
            '/clientes/oficios/usos',
            '/clientes/oficios/categorias',
            '/clientes/patrocinadores',
            '/clientes/patrocinios'
        ]);
        expect(drawn('ia', ADMIN)).toEqual(['/ia/conversaciones']);
    });

    it('no entry of the menu is ever greyed out: what is not allowed is hidden', () => {
        const items = Object.values(validatedConfig.sidebars)
            .flatMap(({ items }) => items)
            .flatMap((item) => (item.type === 'group' ? [item, ...item.items] : [item]))
            .filter((item) => item.type !== 'separator');
        expect(items.length).toBeGreaterThan(50);
        expect(items.filter(({ onMissing }) => onMissing !== 'hide').map(({ id }) => id)).toEqual(
            []
        );
    });

    it.each(sectionIds)('the section %s disappears when nothing in it is allowed', (id) => {
        const sidebar = validatedConfig.sidebars[validatedConfig.sections[id]?.sidebar ?? ''];
        expect(hasSidebarAccessibleItem({ items: sidebar?.items ?? [], userPermissions: [] })).toBe(
            false
        );
    });

    it('comes from the permission: an ADMIN who is given one sees its entry', () => {
        const given = [...ADMIN, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        expect(drawn('clientes', given)).toContain('/clientes/suscripciones');
    });
});

describe('the search of an ADMIN (HOS-4497)', () => {
    const offered = (userPermissions: readonly PermissionEnum[]) => {
        const { screens, actions } = buildNavigationIndex({
            config: validatedConfig,
            userPermissions
        });
        return [...screens, ...actions].map(({ route }) => route);
    };

    it.each(RESTRICTED)('does not offer %s', (route) => {
        expect(offered(ADMIN)).not.toContain(route);
        expect(offered(SUPER_ADMIN)).toContain(route);
    });
});

describe('an address typed by hand (HOS-4497)', () => {
    /** Runs the guard of a page; the address it sends the visitor to, or `null` if it opens. */
    const sentTo = (
        route: { options: { beforeLoad?: unknown } },
        permissions: readonly PermissionEnum[]
    ): string | null => {
        const guard = route.options.beforeLoad as ((input: unknown) => void) | undefined;
        try {
            guard?.({ context: { permissions } });
            return null;
        } catch (thrown) {
            if (!isRedirect(thrown)) throw thrown;
            return String(thrown.options.to);
        }
    };

    it.each([
        ['/plataforma/roles', RolesRoute],
        ['/plataforma/permisos', PermissionsRoute],
        ['/ia/ajustes', AiSettingsRoute],
        ['/ia/credenciales', AiCredentialsRoute],
        ['/ia/prompts', AiPromptsRoute],
        ['/ia/playground', AiPlaygroundRoute],
        ['/ia/consumo', AiUsageRoute],
        ['/ia/gasto-whatsapp', WhatsappSpendRoute],
        ['/clientes/suscripciones', SubscriptionsRoute],
        ['/clientes/resumen', BusinessSummaryRoute],
        ['/clientes/planes', PlanCatalogRoute],
        ['/clientes/ajustes-de-cobro', BillingSettingsRoute],
        ['/plataforma/ajustes-criticos', CriticalRoute],
        ['/plataforma/flags', FlagsRoute],
        ['/plataforma/flags/new', FlagNewRoute],
        ['/plataforma/flags/$id', FlagRoute],
        ['/plataforma/flags/$id/edit', FlagEditRoute],
        ['/plataforma/cloudinary', CloudinaryRoute],
        ['/plataforma/errores', SentryIssuesRoute],
        ['/plataforma/tareas', CronRoute],
        ['/plataforma/corridas', CronRunsRoute],
        ['/plataforma/logs', AppLogsRoute]
    ])('%s says «sin permiso» to an ADMIN and opens for SUPER_ADMIN', (_address, route) => {
        expect(sentTo(route, ADMIN)).toBe('/auth/forbidden');
        expect(sentTo(route, SUPER_ADMIN)).toBeNull();
    });

    it('opens Calendarios only with the accommodation update permission', () => {
        expect(
            sentTo(
                CalendarsRoute,
                ADMIN.filter((permission) => permission !== PermissionEnum.ACCOMMODATION_UPDATE_ANY)
            )
        ).toBe('/auth/forbidden');
        expect(sentTo(CalendarsRoute, ADMIN)).toBeNull();
    });

    it.each([
        ['/plataforma/metricas/uso', AnalyticsUsageRoute]
    ])('%s opens with ANALYTICS_VIEW and nothing else', (_address, route) => {
        const without = SUPER_ADMIN.filter((held) => held !== PermissionEnum.ANALYTICS_VIEW);
        expect(sentTo(route, without)).toBe('/auth/forbidden');
        expect(sentTo(route, ADMIN)).toBeNull();
    });
});
