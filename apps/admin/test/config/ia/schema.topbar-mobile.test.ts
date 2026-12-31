/**
 * Tests for TopbarConfigSchema and MobileConfigSchema (T-005)
 *
 * Covers:
 * - bottomNav min(2) enforced
 * - bottomNav max(8) enforced
 * - bottomNav null is valid
 * - showQuickCreate as 'all' / as array / as null all valid
 */

import { describe, expect, it } from 'vitest';
import { MobileConfigSchema, TopbarConfigSchema } from '@/config/ia/schema';

// ============================================================================
// TopbarConfigSchema
// ============================================================================

describe('TopbarConfigSchema', () => {
    describe('when given valid input', () => {
        it('should accept showQuickCreate as "all"', () => {
            // Arrange
            const input = { showSearch: true, showQuickCreate: 'all', accountInMenu: false };
            // Act + Assert
            expect(TopbarConfigSchema.safeParse(input).success).toBe(true);
        });

        it('should accept showQuickCreate as an explicit array', () => {
            // Arrange
            const input = {
                showSearch: true,
                showQuickCreate: ['newAccommodation', 'newPost'],
                accountInMenu: true
            };
            // Act + Assert
            expect(TopbarConfigSchema.safeParse(input).success).toBe(true);
        });

        it('should accept showQuickCreate as null (no button)', () => {
            // Arrange
            const input = { showSearch: false, showQuickCreate: null, accountInMenu: true };
            // Act + Assert
            expect(TopbarConfigSchema.safeParse(input).success).toBe(true);
        });
    });

    describe('when given invalid input', () => {
        it('should reject an empty showQuickCreate array', () => {
            // Arrange — union requires 'all' | array min(1) | null; empty array matches neither
            const input = { showSearch: true, showQuickCreate: [], accountInMenu: false };
            // Act + Assert
            expect(TopbarConfigSchema.safeParse(input).success).toBe(false);
        });

        it('should reject missing showSearch', () => {
            // Arrange
            const input = { showQuickCreate: null, accountInMenu: false };
            // Act + Assert
            expect(TopbarConfigSchema.safeParse(input).success).toBe(false);
        });
    });
});

// ============================================================================
// MobileConfigSchema
// ============================================================================

describe('MobileConfigSchema', () => {
    describe('when given valid input', () => {
        it('should accept bottomNav with exactly 2 items (min boundary)', () => {
            // Arrange
            const input = { bottomNav: ['inicio', 'catalogo'], fab: null };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(true);
        });

        it('should accept bottomNav with exactly 5 items (max boundary)', () => {
            // Arrange
            const input = {
                bottomNav: ['s1', 's2', 's3', 's4', 's5'],
                fab: 'newAccommodation'
            };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(true);
        });

        it('should accept bottomNav as null (hamburger-only mode)', () => {
            // Arrange
            const input = { bottomNav: null, fab: null };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(true);
        });

        it('should accept fab as a string reference', () => {
            // Arrange
            const input = { bottomNav: ['inicio', 'catalogo'], fab: 'newAccommodation' };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(true);
        });

        it('should accept bottomNav with 8 items (admin/super-admin compact nav)', () => {
            // Arrange
            const input = {
                bottomNav: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'],
                fab: null
            };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(true);
        });
    });

    describe('when given invalid input', () => {
        it('should reject bottomNav with only 1 item (violates min 2)', () => {
            // Arrange
            const input = { bottomNav: ['inicio'], fab: null };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(false);
        });

        it('should reject bottomNav with 9 items (exceeds max 8)', () => {
            // Arrange
            const input = {
                bottomNav: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'],
                fab: null
            };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(false);
        });

        it('should reject an empty bottomNav array (min 2 not met)', () => {
            // Arrange
            const input = { bottomNav: [], fab: null };
            // Act + Assert
            expect(MobileConfigSchema.safeParse(input).success).toBe(false);
        });
    });
});
