/**
 * @file features-content-veracity.test.ts
 * @description Regression guard for plan-catalog veracity across BOTH plan
 * surfaces (HOS-213): the `/funcionalidades` brochure (`features-content.ts`)
 * and the plan comparison table (`plan-comparison-rows.ts`). Phantom
 * entitlements (announced but not implemented) must never render as a plain
 * "✓", and implemented features must not be under-represented as "upcoming".
 * These assertions pin each row so a future edit cannot silently regress the
 * honesty of the catalog.
 */

import { EntitlementKeyEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { OWNER_ROWS } from '../../components/billing/plan-comparison-rows';
import { ANFITRIONES_TABLE_ROWS, SOON_ITEMS } from '../features-content';

// HOS-1352: transitional until V3 (HOS-1357), see PR — removed plan-catalogue entitlement comparison guard.
function anfitrionesRow(labelKey: string) {
    const row = ANFITRIONES_TABLE_ROWS.find((r) => r.labelKey === labelKey);
    if (!row) throw new Error(`Row not found: ${labelKey}`);
    return row;
}

function ownerRow(id: string) {
    const row = OWNER_ROWS.find((r) => r.id === id);
    if (!row) throw new Error(`OWNER_ROWS row not found: ${id}`);
    return row;
}

describe('features-content catalog veracity — /funcionalidades (HOS-213)', () => {
    it('CUSTOM_BRANDING is announced as upcoming, never a plain yes', () => {
        const row = anfitrionesRow('features.anfitriones.table.rows.customBranding.label');
        // Básico / Pro: not offered · Premium: upcoming (phantom, not shipped).
        expect(row.cells.map((c) => c.kind)).toEqual(['no', 'no', 'upcoming']);
    });

    it('PRIORITY_SUPPORT is announced as upcoming, never a plain yes', () => {
        const row = anfitrionesRow('features.anfitriones.table.rows.prioritySupport.label');
        expect(row.cells.map((c) => c.kind)).toEqual(['no', 'upcoming', 'upcoming']);
    });

    it('VIEW_ADVANCED_STATS is announced as Premium-only', () => {
        const row = anfitrionesRow('features.anfitriones.table.rows.advancedStats.label');
        expect(row.cells.map((c) => c.kind)).toEqual(['no', 'no', 'yes']);
    });

    it('never marks a phantom entitlement as a shipped yes', () => {
        const phantomLabels = [
            'features.anfitriones.table.rows.customBranding.label',
            'features.anfitriones.table.rows.prioritySupport.label'
        ];
        for (const labelKey of phantomLabels) {
            const row = anfitrionesRow(labelKey);
            expect(row.cells.some((c) => c.kind === 'yes')).toBe(false);
        }
    });
});

describe('plan-comparison-rows catalog veracity — comparison table (HOS-213)', () => {
    it('base calendar is driven by CAN_USE_CALENDAR and is available', () => {
        // Was `expect(row.cell.kind).toBe('all-yes')`, which asserted a literal
        // while the test name claimed a catalog fact: dropping the entitlement
        // from a tier left this green with the table still showing a check.
        const row = ownerRow('calendar');
        expect(row.cell).toEqual({ kind: 'entitlement', key: EntitlementKeyEnum.CAN_USE_CALENDAR });
        expect(row.status).toBe('available');
    });

    it('calendar sync is driven by CAN_SYNC_EXTERNAL_CALENDAR and is available', () => {
        const row = ownerRow('calendarSync');
        expect(row.status).toBe('available');
        expect(row.cell).toEqual({
            kind: 'entitlement',
            key: EntitlementKeyEnum.CAN_SYNC_EXTERNAL_CALENDAR
        });
    });

    it('featured (FEATURED_LISTING, shipped SPEC-309) is available', () => {
        const row = ownerRow('featured');
        expect(row.status).toBe('available');
        expect(row.cell).toEqual({ kind: 'entitlement', key: EntitlementKeyEnum.FEATURED_LISTING });
    });

    // HOS-1416: the "stay Premium-only in the real catalog" baseline test was
    // retired with the static plan catalog it was derived from — the plan
    // source of truth is now the database.

    it('flags the featured row as also purchasable as an addon', () => {
        // /funcionalidades offers FEATURED_LISTING to owner-basico via the
        // visibility-boost addon. Without this note the comparison table's flat
        // "not included" contradicts the brochure page.
        expect(ownerRow('featured').noteKey).toBe('billing.comparison.note.featuredAddon');
    });

    it('priority support (phantom, no gate) is marked upcoming', () => {
        const row = ownerRow('prioritySupport');
        expect(row.status).toBe('upcoming');
    });

    it('review replies are shipped (API, account screen and grant), never upcoming (P-020)', () => {
        expect(ownerRow('respondReviews').status).toBe('available');
        expect(SOON_ITEMS.map((item) => item.id)).not.toContain('review-replies');
    });

    it('custom branding (phantom, no gate) is marked upcoming', () => {
        const row = ownerRow('branding');
        expect(row.status).toBe('upcoming');
    });
});
