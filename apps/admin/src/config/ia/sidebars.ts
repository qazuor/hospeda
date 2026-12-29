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

import { catalogoSidebar } from './sidebars/catalogo';
import { clientesSidebar } from './sidebars/clientes';
import { comunicacionSidebar } from './sidebars/comunicacion';
import { contenidoSidebar } from './sidebars/contenido';
import { iaSidebar } from './sidebars/ia';
import { pendientesSidebar } from './sidebars/pendientes';
import { plataformaSidebar } from './sidebars/plataforma';
import type { SidebarInput } from './sidebars/sidebar-input';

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
            route: '/cuenta/perfil',
            exact: true,
            permissions: ['USER_VIEW_PROFILE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'preferencias',
            label: 'Preferencias',
            icon: 'SettingsIcon',
            route: '/cuenta/preferencias',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'notificaciones',
            label: 'Notificaciones',
            icon: 'BellIcon',
            route: '/cuenta/notificaciones',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'seguridad',
            label: 'Seguridad',
            icon: 'ShieldIcon',
            route: '/cuenta/seguridad',
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'mis-tags',
            label: 'Mis tags',
            icon: 'TagsIcon',
            route: '/cuenta/etiquetas',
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
 * const sidebar = sidebars['pendientesSidebar'];
 * ```
 */
export const sidebars: Record<string, SidebarInput> = {
    pendientesSidebar,
    catalogoSidebar,
    contenidoSidebar,
    comunicacionSidebar,
    clientesSidebar,
    iaSidebar,
    plataformaSidebar,
    miCuentaSidebar
};
