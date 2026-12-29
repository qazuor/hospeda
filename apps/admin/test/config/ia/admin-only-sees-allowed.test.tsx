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
import { Route as PermissionsRoute } from '@/routes/_authed/access/permissions';
import { Route as RolesRoute } from '@/routes/_authed/access/roles';
import { Route as AiCredentialsRoute } from '@/routes/_authed/ai/credentials';
import { Route as AiPlaygroundRoute } from '@/routes/_authed/ai/playground';
import { Route as AiPromptsRoute } from '@/routes/_authed/ai/prompts';
import { Route as AiSettingsRoute } from '@/routes/_authed/ai/settings';
import { Route as AiUsageRoute } from '@/routes/_authed/ai/usage';
import { Route as WhatsappSpendRoute } from '@/routes/_authed/ai/whatsapp-spend';
import { Route as AnalyticsBusinessRoute } from '@/routes/_authed/analytics/business';
import { Route as AnalyticsUsageRoute } from '@/routes/_authed/analytics/usage';
import { Route as PlanCatalogRoute } from '@/routes/_authed/billing/plan-catalog';
import { Route as BillingSettingsRoute } from '@/routes/_authed/billing/settings';
import { Route as SubscriptionsRoute } from '@/routes/_authed/billing/subscriptions/index';
import { Route as CriticalRoute } from '@/routes/_authed/platform/critical/index';
import { Route as FlagRoute } from '@/routes/_authed/platform/feature-flags/$id';
import { Route as FlagEditRoute } from '@/routes/_authed/platform/feature-flags/$id_.edit';
import { Route as FlagsRoute } from '@/routes/_authed/platform/feature-flags/index';
import { Route as FlagNewRoute } from '@/routes/_authed/platform/feature-flags/new';
import { Route as CloudinaryRoute } from '@/routes/_authed/platform/ops/cloudinary';
import { Route as CronRoute } from '@/routes/_authed/platform/ops/cron';
import { Route as AppLogsRoute } from '@/routes/_authed/platform/ops/logs';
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
    '/billing/subscriptions',
    '/billing/reconciliation',
    '/billing/reconciliation/refunds',
    '/billing/plan-catalog',
    '/billing/addon-catalog',
    '/billing/plan-migration',
    '/billing/deadlines',
    '/billing/settings',
    '/billing/exchange-rates',
    '/billing/permanent-grants',
    '/billing/promo-codes',
    '/billing/referrals',
    '/platform/critical',
    '/platform/critical/announcements',
    '/platform/configuration/seo',
    '/platform/public-stats',
    '/platform/public-stats/links',
    '/platform/ops/cron',
    '/platform/ops/logs',
    '/platform/ops/cloudinary',
    '/access/roles',
    '/access/permissions',
    '/ai/settings',
    '/ai/credentials',
    '/ai/prompts',
    '/ai/playground',
    '/ai/usage',
    '/ai/whatsapp-spend'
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
            '/access/users',
            '/analytics/business',
            '/billing/owner-promotions',
            '/partners',
            '/platform/alliance-leads',
            '/platform/partner-applications',
            '/content/partner-types',
            '/platform/host-trades',
            '/platform/host-trades/moderation',
            '/platform/host-trades/usages',
            '/content/host-trade-categories',
            '/sponsors',
            '/billing/sponsorships'
        ]);
        expect(drawn('ia', ADMIN)).toEqual(['/ai/conversations']);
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
        expect(drawn('clientes', given)).toContain('/billing/subscriptions');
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
        ['/access/roles', RolesRoute],
        ['/access/permissions', PermissionsRoute],
        ['/ai/settings', AiSettingsRoute],
        ['/ai/credentials', AiCredentialsRoute],
        ['/ai/prompts', AiPromptsRoute],
        ['/ai/playground', AiPlaygroundRoute],
        ['/ai/usage', AiUsageRoute],
        ['/ai/whatsapp-spend', WhatsappSpendRoute],
        ['/billing/subscriptions', SubscriptionsRoute],
        ['/billing/plan-catalog', PlanCatalogRoute],
        ['/billing/settings', BillingSettingsRoute],
        ['/platform/critical', CriticalRoute],
        ['/platform/feature-flags', FlagsRoute],
        ['/platform/feature-flags/new', FlagNewRoute],
        ['/platform/feature-flags/$id', FlagRoute],
        ['/platform/feature-flags/$id/edit', FlagEditRoute],
        ['/platform/ops/cloudinary', CloudinaryRoute],
        ['/platform/ops/cron', CronRoute],
        ['/platform/ops/logs', AppLogsRoute]
    ])('%s says «sin permiso» to an ADMIN and opens for SUPER_ADMIN', (_address, route) => {
        expect(sentTo(route, ADMIN)).toBe('/auth/forbidden');
        expect(sentTo(route, SUPER_ADMIN)).toBeNull();
    });

    it.each([
        ['/analytics/usage', AnalyticsUsageRoute],
        ['/analytics/business', AnalyticsBusinessRoute]
    ])('%s opens with ANALYTICS_VIEW and nothing else', (_address, route) => {
        const without = SUPER_ADMIN.filter((held) => held !== PermissionEnum.ANALYTICS_VIEW);
        expect(sentTo(route, without)).toBe('/auth/forbidden');
        expect(sentTo(route, ADMIN)).toBeNull();
    });
});
