import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_PLAN_VERIFICATION_BADGE_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0222-hos-3048-verification-badge-premium-grant.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

function flatten(node: unknown, depth = 0): string {
    if (depth > 14 || node == null) return '';
    if (typeof node === 'string') return node;
    if (typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map((part) => flatten(part, depth + 1)).join(' ');
    if (typeof node === 'object') {
        const record = node as Record<string, unknown>;
        return ['queryChunks', 'value', 'name']
            .map((key) => flatten(record[key], depth + 1))
            .join(' ');
    }
    return '';
}

function makeCtx(inserted: number) {
    const statements: string[] = [];
    const execute = vi.fn(async (query: unknown) => {
        statements.push(flatten(query));
        return { rows: [{ entitlements_inserted: inserted }] };
    });
    const ctx = { db: { execute } } as unknown as SeedMigrationCtx;
    return { ctx, statements };
}

describe('0222-hos-3048-verification-badge-premium-grant', () => {
    it('grants only venue and experience Premium, never Basico, Pro or a trial plan', () => {
        // Arrange
        const pairs = PRODUCTION_PLAN_VERIFICATION_BADGE_GRANTS.map(
            ({ vertical, slug }) => `${vertical}/${slug}`
        );

        // Assert
        expect(pairs).toEqual(['venue/venue-premium', 'experience/experience-premium']);
        for (const pair of pairs) expect(pair).not.toMatch(/basico|-pro|trial/);
    });

    it('opens the additive-grant lane, inserts the key once per version and reports the count', async () => {
        // Arrange
        const { ctx, statements } = makeCtx(3);

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(statements).toHaveLength(3);
        expect(statements[0]).toContain('hospeda.catalog_additive_grant');
        expect(statements[0]).toContain('HOS-3048');
        expect(statements[1]).toContain('plan_version_entitlement');
        expect(statements[1]).toContain('has_verification_badge');
        expect(statements[1]).toContain('not exists');
        expect(statements[1]).toContain('venue-premium');
        expect(statements[1]).toContain('experience-premium');
        expect(statements[2]).toContain('hospeda.catalog_additive_grant');
        expect(result.counts).toEqual({ entitlementsInserted: 3 });
    });
});
