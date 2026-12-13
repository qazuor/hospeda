import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0208-hos-2033-accommodation-video-upload-grant.js';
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

describe('0208-hos-2033-accommodation-video-upload-grant', () => {
    it('is content-only and non destructive', () => {
        expect(migration.meta.name).toBe('0208-hos-2033-accommodation-video-upload-grant');
        expect(migration.meta.contentOnly).toBe(true);
        expect(migration.meta.destructive).toBe(false);
    });

    it('grants only Pro and Premium of accommodation, never Basico or a trial plan', () => {
        const pairs = PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS.map(
            ({ vertical, slug }) => `${vertical}/${slug}`
        );
        expect(pairs).toEqual(['accommodation/owner-pro', 'accommodation/owner-premium']);
    });

    it('opens the additive-grant lane, inserts the key once per version and reports the count', async () => {
        // Arrange
        const { ctx, statements } = makeCtx(3);

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(statements).toHaveLength(3);
        expect(statements[0]).toContain('hospeda.catalog_additive_grant');
        expect(statements[1]).toContain('plan_version_entitlement');
        expect(statements[1]).toContain('can_upload_accommodation_video');
        expect(statements[1]).toContain('not exists');
        expect(result.counts).toEqual({ entitlementsInserted: 3 });
    });
});
