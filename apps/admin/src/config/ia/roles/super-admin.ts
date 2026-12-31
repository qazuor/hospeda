/**
 * Admin IA — SUPER_ADMIN role configuration (T-012)
 *
 * The SUPER_ADMIN has access to all 7 top-level sections, full quick-create
 * access, and a compact icon-only bottom nav on mobile exposing every section.
 *
 * Design source of truth:
 *   `.claude/audit/admin-redesign/proposals/01-information-architecture.md` §12.
 *
 * @see apps/admin/src/config/ia/schema.ts    — RoleConfigSchema
 * @see apps/admin/src/config/ia/sections.ts  — Section IDs referenced in mainMenu
 */

import type { z } from 'zod';
import type { RoleConfigSchema } from '../schema';

/**
 * Role configuration for SUPER_ADMIN.
 *
 * - All sections are exposed in the main menu.
 * - Quick-create shows all registered create actions (filtered at render time by
 *   the user's actual permissions, which for SUPER_ADMIN is the full set).
 * - Bottom nav exposes every section on mobile (icon-only compact mode); no FAB.
 * - No label overrides — canonical labels apply throughout.
 *
 * @example
 * ```ts
 * import { superAdminRole } from '@/config/ia/roles/super-admin';
 * superAdminRole.mainMenu;  // ['pendientes', 'clientes', 'catalogo', ...]
 * ```
 */
export const superAdminRole: z.input<typeof RoleConfigSchema> = {
    enabled: true,
    label: 'Super admin',
    mainMenu: [
        'pendientes',
        'clientes',
        'catalogo',
        'contenido',
        'comunicacion',
        'ia',
        'plataforma'
    ],
    topbar: {
        showSearch: true,
        showQuickCreate: 'all',
        accountInMenu: false
    },
    mobile: {
        bottomNav: ['pendientes', 'clientes', 'catalogo'],
        fab: null
    }
};
