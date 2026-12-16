import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_PLAN_PROMOTIONS_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0223-hos-2705-promotions-grant.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

function flatten(node: unknown, depth = 0): string {
    if (depth > 12 || node == null) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map((part) => flatten(part, depth + 1)).join(' ');
    if (typeof node === 'object') {
        const record = node as Record<string, unknown>;
        return ['queryChunks', 'value', 'name']
            .map((key) => flatten(record[key], depth + 1))
            .join(' ');
    }
    return '';
}

function makeCtx(row: Record<string, number>) {
    const statements: string[] = [];
    const execute = vi.fn(async (query: unknown) => {
        statements.push(flatten(query));
        return { rows: [row] };
    });
    const ctx = { db: { execute } } as unknown as SeedMigrationCtx;
    return { ctx, statements };
}

describe('0223-hos-2705-promotions-grant', () => {
    it('declares the decided quota per plan: 2 / 5 / unlimited, and never touches venue Pro and Premium', () => {
        // Arrange
        const byPlan = Object.fromEntries(
            PRODUCTION_PLAN_PROMOTIONS_GRANTS.map((g) => [`${g.vertical}/${g.slug}`, g.limit.value])
        );

        // Assert
        expect(byPlan).toEqual({
            'venue/venue-basico': 2,
            'experience/experience-basico': 2,
            'experience/experience-pro': 5,
            'experience/experience-premium': 2147483647
        });
    });

    it('grants the entitlement and the limit through the additive lane, skipping holders', async () => {
        // Arrange
        const { ctx, statements } = makeCtx({
            entitlements_inserted: 8,
            limits_inserted: 8,
            vip_only_inserted: 5
        });

        // Act
        const result = await migration.up(ctx);
        const grant = statements[1] ?? '';

        // Assert
        expect(statements[0]).toContain(
            "set_config('hospeda.catalog_additive_grant', 'HOS-2705', true)"
        );
        expect(grant).toContain('create_promotions');
        expect(grant).toContain('plan_version_limit');
        expect(grant).toContain('vip_only_promotions');
        expect(grant).toContain('experience-premium');
        expect(grant).toContain('not exists');
        expect(statements[2]).toContain("set_config('hospeda.catalog_additive_grant', '', true)");
        expect(result.counts).toEqual({
            entitlementsInserted: 8,
            limitsInserted: 8,
            vipOnlyInserted: 5
        });
    });
});
