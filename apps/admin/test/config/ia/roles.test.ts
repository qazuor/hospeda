/**
 * Tests for the two role config files the panel knows (T-012, HOS-3643)
 *
 * Each role const is validated against RoleConfigSchema.parse() so the static
 * config data never drifts from the schema contract.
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

    it('should have all seven sections in mainMenu', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.mainMenu).toEqual([
            'pendientes',
            'clientes',
            'catalogo',
            'contenido',
            'comunicacion',
            'ia',
            'plataforma'
        ]);
    });

    it('should have topbar with showSearch=true, showQuickCreate="all", accountInMenu=false', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.topbar?.showSearch).toBe(true);
        expect(result.topbar?.showQuickCreate).toBe('all');
        expect(result.topbar?.accountInMenu).toBe(false);
    });

    it('should have mobile with bottomNav shortcuts and fab=null', () => {
        // Arrange
        const result = RoleConfigSchema.parse(superAdminRole);
        // Assert
        expect(result.mobile?.bottomNav).toEqual(['pendientes', 'clientes', 'catalogo']);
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

    it('should have all seven sections in mainMenu', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.mainMenu).toEqual([
            'pendientes',
            'clientes',
            'catalogo',
            'contenido',
            'comunicacion',
            'ia',
            'plataforma'
        ]);
    });

    it('should have topbar with showSearch=true, showQuickCreate="all", accountInMenu=false', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.topbar?.showSearch).toBe(true);
        expect(result.topbar?.showQuickCreate).toBe('all');
        expect(result.topbar?.accountInMenu).toBe(false);
    });

    it('should have mobile with bottomNav shortcuts and fab=null', () => {
        // Arrange
        const result = RoleConfigSchema.parse(adminRole);
        // Assert
        expect(result.mobile?.bottomNav).toEqual(['pendientes', 'clientes', 'catalogo']);
        expect(result.mobile?.fab).toBeNull();
    });
});
