/**
 * Role acceptance tests — SUPER_ADMIN (AC-11) and ADMIN (AC-12), T-034
 *
 * Validates that both SUPER_ADMIN and ADMIN role configs match the locked
 * acceptance criteria from SPEC-154, with real permission bundles from the seed.
 *
 * What ADMIN sees follows its REAL permissions, not a role aspiration. Since HOS-4498
 * ADMIN holds everything except charging, critical configuration and access control:
 *
 *   - critical-settings: gated on SYSTEM_MAINTENANCE_MODE, reserved for SUPER_ADMIN, so
 *     it is HIDDEN for ADMIN (AC-12).
 *   - audit-log and debug: gated on AUDIT_LOG_VIEW and DEBUG_TOOLS_ACCESS, which ADMIN
 *     holds, so both are visible.
 *
 * The ADMIN bundle is read from the seed itself, so it cannot drift from it.
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import { hasSidebarAccessibleItem, isPermissionGateGranted } from '@/lib/nav/permission-visibility';
import { ROLE_PERMISSIONS } from '../../../../../packages/seed/src/required/rolePermissions.seed';

// ---------------------------------------------------------------------------
// SUPER_ADMIN permission bundle
// (source: packages/seed/src/required/rolePermissions.seed.ts — RoleEnum.SUPER_ADMIN)
// SUPER_ADMIN holds all permissions; we represent this with the full enum.
// ---------------------------------------------------------------------------

const SUPER_ADMIN_PERMISSIONS: readonly PermissionEnum[] = Object.values(PermissionEnum);

// ---------------------------------------------------------------------------
// ADMIN permission bundle: the baseline the seed writes to `role_permission`.
// ---------------------------------------------------------------------------

const ADMIN_PERMISSIONS: readonly PermissionEnum[] = ROLE_PERMISSIONS[RoleEnum.ADMIN];

// ---------------------------------------------------------------------------
// AC-11 — SUPER_ADMIN
// ---------------------------------------------------------------------------

describe(`AC-11 — ${RoleEnum.SUPER_ADMIN} role navigation`, () => {
    it.each([
        RoleEnum.ADMIN,
        RoleEnum.SUPER_ADMIN
    ])('%s can see and create recurring templates', (role) => {
        const userPermissions =
            role === RoleEnum.ADMIN ? ADMIN_PERMISSIONS : SUPER_ADMIN_PERMISSIONS;
        const group = validatedConfig.sidebars.comunicacionSidebar.items.find(
            (item) => item.id === 'newsletter'
        );
        const schedules =
            group?.type === 'group'
                ? group.items.find((item) => item.id === 'plantillas-recurrentes')
                : undefined;
        const action = validatedConfig.createActions.newNewsletterSchedule;

        expect(schedules?.type === 'link' && schedules.route).toBe('/newsletter/schedules');
        expect(
            hasSidebarAccessibleItem({
                items:
                    group?.type === 'group' && schedules ? [{ ...group, items: [schedules] }] : [],
                userPermissions
            })
        ).toBe(true);
        expect(isPermissionGateGranted({ gate: action.permissions, userPermissions })).toBe(true);
        expect(
            hasSidebarAccessibleItem({
                items:
                    group?.type === 'group' && schedules ? [{ ...group, items: [schedules] }] : [],
                userPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW]
            })
        ).toBe(true);
    });
    const EXPECTED_MAIN_MENU = [
        'inicio',
        'catalogo',
        'contenido',
        'comunicacion',
        'comunidad',
        'comercial',
        'ia',
        'plataforma',
        'analisis'
    ] as const;

    it('mainMenu is exactly the 9 platform sections in order', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.SUPER_ADMIN];

        // Act
        const mainMenu = role?.mainMenu;

        // Assert
        expect(role?.enabled).toBe(true);
        expect(mainMenu).toEqual([...EXPECTED_MAIN_MENU]);
    });

    it('topbar.showSearch is true', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.SUPER_ADMIN];

        // Act / Assert
        expect(role?.topbar?.showSearch).toBe(true);
    });

    it('topbar.showQuickCreate is "all"', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.SUPER_ADMIN];

        // Act / Assert
        expect(role?.topbar?.showQuickCreate).toBe('all');
    });

    it('topbar.accountInMenu is false', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.SUPER_ADMIN];

        // Act / Assert
        expect(role?.topbar?.accountInMenu).toBe(false);
    });

    it('mobile.bottomNav is the same 9 sections (icon-only compact nav on mobile)', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.SUPER_ADMIN];

        // Act / Assert
        expect(role?.mobile?.bottomNav).toEqual([
            'inicio',
            'catalogo',
            'contenido',
            'comunicacion',
            'comunidad',
            'comercial',
            'ia',
            'plataforma',
            'analisis'
        ]);
    });

    it('all 9 sections have ≥1 accessible sidebar item for SUPER_ADMIN', () => {
        // SUPER_ADMIN holds all permissions — every item is accessible.
        for (const sectionId of EXPECTED_MAIN_MENU) {
            // Arrange
            const section = validatedConfig.sections[sectionId];
            expect(section).toBeDefined();
            if (!section?.sidebar) continue;
            const sidebar = validatedConfig.sidebars[section.sidebar];
            expect(sidebar).toBeDefined();
            if (!sidebar) continue;

            // Act
            const accessible = hasSidebarAccessibleItem({
                items: sidebar.items,
                userPermissions: SUPER_ADMIN_PERMISSIONS
            });

            // Assert
            expect(accessible).toBe(true);
        }
    });

    it('SUPER_ADMIN-only debug item in analisisSidebar is visible (DEBUG_TOOLS_ACCESS)', () => {
        // Arrange — the debug link in analisisSidebar has onMissing:'hide'
        const analisisSidebar = validatedConfig.sidebars.analisisSidebar;
        const debugItem = analisisSidebar.items.find((item) => item.id === 'debug');
        expect(debugItem).toBeDefined();
        expect(debugItem?.type).toBe('link');

        // Act — SUPER_ADMIN has DEBUG_TOOLS_ACCESS
        const granted = isPermissionGateGranted({
            gate: debugItem?.type === 'link' ? debugItem.permissions : undefined,
            userPermissions: SUPER_ADMIN_PERMISSIONS
        });

        // Assert
        expect(granted).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// AC-12 — ADMIN
// ---------------------------------------------------------------------------

describe(`AC-12 — ${RoleEnum.ADMIN} role navigation`, () => {
    const EXPECTED_MAIN_MENU = [
        'inicio',
        'catalogo',
        'contenido',
        'comunicacion',
        'comunidad',
        'comercial',
        'ia',
        'plataforma',
        'analisis'
    ] as const;

    it('mainMenu is exactly the same 9-section list as SUPER_ADMIN', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.ADMIN];

        // Act
        const mainMenu = role?.mainMenu;

        // Assert
        expect(role?.enabled).toBe(true);
        expect(mainMenu).toEqual([...EXPECTED_MAIN_MENU]);
    });

    it('topbar.showSearch is true (Cmd+K enabled)', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.ADMIN];

        // Act / Assert
        expect(role?.topbar?.showSearch).toBe(true);
    });

    it('topbar.showQuickCreate is "all"', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.ADMIN];

        // Act / Assert
        expect(role?.topbar?.showQuickCreate).toBe('all');
    });

    it('topbar.accountInMenu is false', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.ADMIN];

        // Act / Assert
        expect(role?.topbar?.accountInMenu).toBe(false);
    });

    it('mobile.bottomNav is the same 9 sections (icon-only compact nav on mobile)', () => {
        // Arrange
        const role = validatedConfig.roles[RoleEnum.ADMIN];

        // Act / Assert
        expect(role?.mobile?.bottomNav).toEqual([
            'inicio',
            'catalogo',
            'contenido',
            'comunicacion',
            'comunidad',
            'comercial',
            'ia',
            'plataforma',
            'analisis'
        ]);
    });

    // ── AC-12 KEY ASSERTIONS — SUPER_ADMIN-only item visibility ─────────────

    it('[AC-12] critical-settings is hidden for ADMIN (gated on SUPER-only SYSTEM_MAINTENANCE_MODE)', () => {
        /**
         * critical-settings is gated on SYSTEM_MAINTENANCE_MODE (SUPER_ADMIN-only).
         * ADMIN does NOT hold it → onMissing:'hide' → item hidden for ADMIN.
         * Satisfies AC-12 (Configuración crítica is SUPER_ADMIN-only).
         */
        // Arrange
        const plataformaSidebar = validatedConfig.sidebars.plataformaSidebar;
        const configGeneralGroup = plataformaSidebar.items.find(
            (item) => item.id === 'config-general'
        );
        expect(configGeneralGroup?.type).toBe('group');
        const criticalSettingsItem =
            configGeneralGroup?.type === 'group'
                ? configGeneralGroup.items.find((item) => item.id === 'critical-settings')
                : undefined;
        expect(criticalSettingsItem).toBeDefined();
        expect(criticalSettingsItem?.type).toBe('link');

        // Act — ADMIN does NOT hold SYSTEM_MAINTENANCE_MODE
        const granted = isPermissionGateGranted({
            gate:
                criticalSettingsItem?.type === 'link'
                    ? criticalSettingsItem.permissions
                    : undefined,
            userPermissions: ADMIN_PERMISSIONS
        });

        // Assert — hidden for ADMIN (AC-12 satisfied)
        expect(granted).toBe(false);
    });

    it('[AC-12] audit-log IS visible to ADMIN — ADMIN holds AUDIT_LOG_VIEW (access follows real permissions)', () => {
        /**
         * audit-log is gated on AUDIT_LOG_VIEW, which ADMIN holds in the seed
         * since HOS-4498. Navigation access follows the user's REAL permissions;
         * doc 01 §16's "hide audit from ADMIN" is superseded.
         */
        // Arrange
        const plataformaSidebar = validatedConfig.sidebars.plataformaSidebar;
        const auditLogItem = plataformaSidebar.items.find((item) => item.id === 'audit-log');
        expect(auditLogItem).toBeDefined();
        expect(auditLogItem?.type).toBe('link');

        // Act
        const adminHasAuditLogView = ADMIN_PERMISSIONS.includes(PermissionEnum.AUDIT_LOG_VIEW);
        const granted = isPermissionGateGranted({
            gate: auditLogItem?.type === 'link' ? auditLogItem.permissions : undefined,
            userPermissions: ADMIN_PERMISSIONS
        });

        // Assert — visible because ADMIN holds the permission
        expect(adminHasAuditLogView).toBe(true);
        expect(granted).toBe(true);
    });

    it('[HOS-4498] debug item in analisisSidebar IS visible to ADMIN (ADMIN holds DEBUG_TOOLS_ACCESS)', () => {
        // Arrange
        const analisisSidebar = validatedConfig.sidebars.analisisSidebar;
        const debugItem = analisisSidebar.items.find((item) => item.id === 'debug');
        expect(debugItem).toBeDefined();
        expect(debugItem?.type).toBe('link');

        // Act
        const adminHasDebugAccess = ADMIN_PERMISSIONS.includes(PermissionEnum.DEBUG_TOOLS_ACCESS);
        const granted = isPermissionGateGranted({
            gate: debugItem?.type === 'link' ? debugItem.permissions : undefined,
            userPermissions: ADMIN_PERMISSIONS
        });

        // Assert
        expect(adminHasDebugAccess).toBe(true);
        expect(granted).toBe(true);
    });

    it('ADMIN does NOT hold SYSTEM_MAINTENANCE_MODE (SUPER_ADMIN-exclusive)', () => {
        // Arrange / Act
        const adminHasMaintenance = ADMIN_PERMISSIONS.includes(
            PermissionEnum.SYSTEM_MAINTENANCE_MODE
        );

        // Assert
        expect(adminHasMaintenance).toBe(false);
    });

    it('all 9 sections have ≥1 accessible sidebar item for ADMIN', () => {
        for (const sectionId of EXPECTED_MAIN_MENU) {
            // Arrange
            const section = validatedConfig.sections[sectionId];
            expect(section).toBeDefined();
            if (!section?.sidebar) continue;
            const sidebar = validatedConfig.sidebars[section.sidebar];
            expect(sidebar).toBeDefined();
            if (!sidebar) continue;

            // Act
            const accessible = hasSidebarAccessibleItem({
                items: sidebar.items,
                userPermissions: ADMIN_PERMISSIONS
            });

            // Assert
            expect(accessible, sectionId).toBe(true);
        }
    });
});
