/**
 * Admin IA — Sidebar Definitions (T-008, T-009, T-010, extended T-039)
 *
 * One Sidebar per section. The SUPER_ADMIN universe is the full item set —
 * per-role filtering happens at render time via permission gates, NOT here.
 *
 * Coverage rule (AC-22): every navigable page from the old 5-section configs
 * must be reachable as a `link` in some new sidebar. See the coverage mapping
 * in the implementation report (returned to the caller as text).
 *
 * Design source of truth: `.claude/audit/admin-redesign/proposals/01-information-architecture.md` §13.
 *
 * IMPORTANT: All `link.route` values point to existing router files under
 * `apps/admin/src/routes/_authed/`.
 *
 * @see apps/admin/src/config/ia/schema.ts  — Sidebar / SidebarItem type contracts
 */

import adminPages from '@repo/i18n/locales/es/admin-pages.json';
import { catalogoSidebar } from './sidebars/catalogo';
import { clientesSidebar } from './sidebars/clientes';
import { comunicacionSidebar } from './sidebars/comunicacion';
import { contenidoSidebar } from './sidebars/contenido';
import { iaSidebar } from './sidebars/ia';
import { plataformaSidebar } from './sidebars/plataforma';
import type { SidebarInput } from './sidebars/sidebar-input';

// ---------------------------------------------------------------------------
// T-008 — inicioSidebar
// ---------------------------------------------------------------------------

/**
 * Inicio sidebar — Personal work hub.
 *
 * - Dashboard link (label overridden per role in role config)
 * - Mi inbox (beta) using the existing /notifications route
 * - Pending work inbox
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.inicioSidebar.items;
 * ```
 */
const inicioSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'dashboard',
            label: 'Dashboard',
            icon: 'DashboardIcon',
            route: '/dashboard',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'inbox',
            label: 'Mi inbox (beta)',
            icon: 'NotificationIcon',
            route: '/notifications',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'pending-work',
            label: adminPages.pendingWork.title,
            icon: 'LogsIcon',
            route: '/pendientes',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-010 — analisisSidebar
// ---------------------------------------------------------------------------

/**
 * Análisis sidebar — Business analytics, system usage, content metrics, SEO, debug.
 *
 * The Debug item (7.6) is gated on DEBUG_TOOLS_ACCESS and uses `onMissing: 'hide'`.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const debug = sidebars.analisisSidebar.items[3]; // debug link (hidden for non-SUPER)
 * ```
 */
const analisisSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'analytics-usage',
            label: 'Uso del sistema',
            icon: 'MetricsIcon',
            route: '/analytics/usage',
            permissions: ['ANALYTICS_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'analytics-views',
            label: 'Vistas',
            icon: 'EyeIcon',
            route: '/analytics/views',
            permissions: ['ANALYTICS_VIEW'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-debug' },
        // ── Debug (onMissing: 'hide') ─────────────────
        {
            type: 'link',
            id: 'debug',
            label: 'Debug',
            icon: 'DebugIcon',
            route: '/analytics/debug',
            permissions: ['DEBUG_TOOLS_ACCESS'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-039 — miCuentaSidebar
// ---------------------------------------------------------------------------

/**
 * Mi cuenta sidebar — Personal profile, settings, security, and own tags.
 *
 * Reached from the avatar dropdown in the topbar.
 *
 * Routes verified against `apps/admin/src/routes/_authed/me/`:
 *   profile.tsx, settings.tsx, change-password.tsx, tags.tsx
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.miCuentaSidebar.items; // 5 items
 * ```
 */
const miCuentaSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'mi-perfil',
            label: 'Mi perfil',
            icon: 'UserIcon',
            route: '/account/profile',
            exact: true,
            permissions: ['USER_VIEW_PROFILE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'preferencias',
            label: 'Preferencias',
            icon: 'SettingsIcon',
            route: '/account/preferences',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'notificaciones',
            label: 'Notificaciones',
            icon: 'BellIcon',
            route: '/account/notifications',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'seguridad',
            label: 'Seguridad',
            icon: 'ShieldIcon',
            route: '/account/security',
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'mis-tags',
            label: 'Mis tags',
            icon: 'TagsIcon',
            route: '/account/tags',
            exact: true,
            permissions: ['TAG_USER_VIEW_OWN'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// Registry export
// ---------------------------------------------------------------------------

/**
 * Registry of all admin sidebars, keyed by canonical sidebar ID.
 *
 * Role configs reference these IDs in their `mainMenu` section references.
 * The renderer looks up the active sidebar from this registry.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const sidebar = sidebars['inicioSidebar'];
 * ```
 */
export const sidebars: Record<string, SidebarInput> = {
    inicioSidebar,
    catalogoSidebar,
    contenidoSidebar,
    comunicacionSidebar,
    clientesSidebar,
    iaSidebar,
    plataformaSidebar,
    analisisSidebar,
    miCuentaSidebar
};
