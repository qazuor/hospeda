/**
 * Tests for the two role config files the panel knows (T-012, HOS-3643)
 *
 * Each role const is validated against RoleConfigSchema.parse() so the static
 * config data never drifts from the schema contract. superRefine is checked
 * with a synthetically invalid enabled role missing `dashboard`.
 *
 * @see apps/admin/src/config/ia/roles/super-admin.ts
 * @see apps/admin/src/config/ia/roles/admin.ts
 */

import { describe, expect, it } from 'vitest';
import { adminRole } from '@/config/ia/roles/admin';
import { superAdminRole } from '@/config/ia/roles/super-admin';
import { RoleConfigSchema } from '@/config/ia/schema';

// ============================================================================
// superAdminRole
// ============================================================================

describe('superAdminRole', () => {
    it('should parse without throwing', () => {
        // Arrange + Act + Assert
        expect(() => RoleConfigSchema.parse(superAdminRole)).not.toThrow();
    });

    it('should be enabled', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Act + Assert
        expect(result.enabled).toBe(true);
    });

    it('should have all 9 sections in mainMenu', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.mainMenu).toEqual([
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

    it('should reference superAdminDashboard', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.dashboard).toBe('superAdminDashboard');
    });

    it('should have topbar with showSearch=true, showQuickCreate="all", accountInMenu=false', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.topbar?.showSearch).toBe(true);
        expect(result.topbar?.showQuickCreate).toBe('all');
        expect(result.topbar?.accountInMenu).toBe(false);
    });

    it('should have mobile with bottomNav = all 9 sections and fab=null', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.mobile?.bottomNav).toEqual([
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
        expect(result.mobile?.fab).toBeNull();
    });

    it('should have empty labelOverrides by default', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.labelOverrides).toEqual({});
    });
});

// ============================================================================
// adminRole
// ============================================================================

describe('adminRole', () => {
    it('should parse without throwing', () => {
        // Arrange + Act + Assert
        expect(() => RoleConfigSchema.parse(adminRole)).not.toThrow();
    });

    it('should be enabled', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.enabled).toBe(true);
    });

    it('should have all 9 sections in mainMenu', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.mainMenu).toEqual([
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

    it('should reference adminBaseDashboard (SPEC-155 base+section model)', () => {
        // SPEC-155 AC-8: ADMIN resolves to adminBaseDashboard (7 cards A-G).
        // Cards H-I are absent from adminBaseDashboard by config (AC-31).
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.dashboard).toBe('adminBaseDashboard');
    });

    it('should have topbar with showSearch=true, showQuickCreate="all", accountInMenu=false', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.topbar?.showSearch).toBe(true);
        expect(result.topbar?.showQuickCreate).toBe('all');
        expect(result.topbar?.accountInMenu).toBe(false);
    });

    it('should have mobile with bottomNav = all 9 sections and fab=null', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.mobile?.bottomNav).toEqual([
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
        expect(result.mobile?.fab).toBeNull();
    });
});

// ============================================================================
// superRefine — synthetic invalid enabled role missing dashboard
// ============================================================================

describe('RoleConfigSchema superRefine — enabled role missing dashboard', () => {
    it('should fail when enabled=true and dashboard is absent', () => {
        // Arrange — construct an inline invalid object
        const invalidRole = {
            enabled: true,
            label: { es: 'Test', en: 'Test', pt: 'Test' },
            mainMenu: ['inicio'],
            // dashboard intentionally omitted
            topbar: { showSearch: false, showQuickCreate: null, accountInMenu: false },
            mobile: { bottomNav: null, fab: null }
        };

        // Act
        const result = RoleConfigSchema.safeParse(invalidRole);

        // Assert
        expect(result.success).toBe(false);
        if (!result.success) {
            const paths = result.error.issues.map((issue) => issue.path.join('.'));
            expect(paths).toContain('dashboard');
        }
    });
});
