/**
 * Tests for apps/admin/src/config/ia/sections.ts (T-007, extended T-039)
 *
 * Verifies that all sections parse correctly against
 * SectionSchema and that canonical IDs and sidebar references are consistent.
 */

import { describe, expect, it } from 'vitest';
import { SectionSchema } from '@/config/ia/schema';
import { sections } from '@/config/ia/sections';

/** A label written once: a plain string with some text in it. */
const NON_EMPTY_TEXT = expect.stringMatching(/\S/);

// All sidebar IDs referenced in the sections registry
const ALL_SIDEBAR_IDS = [
    'inicioSidebar',
    'catalogoSidebar',
    'contenidoSidebar',
    'comunicacionSidebar',
    'iaSidebar',
    'comunidadSidebar',
    'comercialSidebar',
    'plataformaSidebar',
    'analisisSidebar',
    'miCuentaSidebar'
] as const;

// Original 7 section IDs
const ORIGINAL_SECTION_IDS = [
    'inicio',
    'catalogo',
    'contenido',
    'comunidad',
    'comercial',
    'plataforma',
    'analisis'
] as const;

// Sections added after the original 7
const ADDED_SECTION_IDS = ['miCuenta', 'comunicacion', 'ia'] as const;

describe('sections', () => {
    describe('registry shape', () => {
        it('should export exactly 10 sections', () => {
            // Arrange
            const keys = Object.keys(sections);

            // Assert
            expect(keys).toHaveLength(10);
        });

        it('should contain all original section IDs', () => {
            // Arrange
            const keys = Object.keys(sections);

            // Assert
            for (const id of ORIGINAL_SECTION_IDS) {
                expect(keys).toContain(id);
            }
        });

        it('should contain the sections added later and none of the retired owner ones', () => {
            // Arrange
            const keys = Object.keys(sections);

            // Assert
            for (const id of ADDED_SECTION_IDS) {
                expect(keys).toContain(id);
            }
            expect(keys).not.toContain('misAlojamientos');
            expect(keys).not.toContain('consultas');
        });
    });

    describe('schema validation', () => {
        it('should parse all sections against SectionSchema without errors', () => {
            // Arrange + Act + Assert
            for (const [key, section] of Object.entries(sections)) {
                const result = SectionSchema.safeParse(section);
                expect(
                    result.success,
                    `section '${key}' failed schema validation: ${JSON.stringify(result.error?.issues)}`
                ).toBe(true);
            }
        });

        it('should have id matching the registry key for every section', () => {
            // Assert
            for (const [key, section] of Object.entries(sections)) {
                expect(section.id).toBe(key);
            }
        });
    });

    describe('routes', () => {
        it('should have route starting with "/" for every section', () => {
            // Assert
            for (const [key, section] of Object.entries(sections)) {
                expect(section.route, `section '${key}' has invalid route`).toMatch(/^\//);
            }
        });

        it('should have defaultRoute starting with "/" when present', () => {
            // Assert
            for (const [key, section] of Object.entries(sections)) {
                if (section.defaultRoute !== undefined) {
                    expect(
                        section.defaultRoute,
                        `section '${key}' has invalid defaultRoute`
                    ).toMatch(/^\//);
                }
            }
        });
    });

    describe('sidebar references', () => {
        it('should reference a known sidebar ID for every section', () => {
            // Assert
            for (const [key, section] of Object.entries(sections)) {
                expect(section.sidebar, `section '${key}' has null sidebar`).not.toBeNull();

                expect(
                    ALL_SIDEBAR_IDS,
                    `section '${key}' references unknown sidebar '${section.sidebar}'`
                ).toContain(section.sidebar);
            }
        });

        it('should map each original section to its matching sidebar', () => {
            // Assert exact pairings for original 7
            expect(sections.inicio.sidebar).toBe('inicioSidebar');
            expect(sections.catalogo.sidebar).toBe('catalogoSidebar');
            expect(sections.contenido.sidebar).toBe('contenidoSidebar');
            expect(sections.comunidad.sidebar).toBe('comunidadSidebar');
            expect(sections.comercial.sidebar).toBe('comercialSidebar');
            expect(sections.plataforma.sidebar).toBe('plataformaSidebar');
            expect(sections.analisis.sidebar).toBe('analisisSidebar');
        });

        it('should map each added section to its matching sidebar', () => {
            expect(sections.miCuenta.sidebar).toBe('miCuentaSidebar');
            expect(sections.comunicacion.sidebar).toBe('comunicacionSidebar');
            expect(sections.ia.sidebar).toBe('iaSidebar');
        });
    });

    describe('i18n labels', () => {
        it('should have a non-empty label for every section', () => {
            // Assert
            for (const [key, section] of Object.entries(sections)) {
                expect(section.label, `section '${key}' needs a plain non-empty label`).toEqual(
                    NON_EMPTY_TEXT
                );
            }
        });
    });

    describe('inicio section', () => {
        it('should have /dashboard as route', () => {
            expect(sections.inicio.route).toBe('/dashboard');
        });

        it('should have /dashboard as defaultRoute', () => {
            expect(sections.inicio.defaultRoute).toBe('/dashboard');
        });
    });

    describe('miCuenta section', () => {
        it('should have miCuenta pointing to /account/profile', () => {
            expect(sections.miCuenta.route).toBe('/account/profile');
            expect(sections.miCuenta.defaultRoute).toBe('/account/profile');
        });
    });
});
