import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0207-hos-2783-whatsapp-trial-limit.js';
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

function makeCtx(responses: Array<Record<string, number>> = []) {
    const statements: string[] = [];
    const execute = vi.fn(async (query: unknown) => {
        statements.push(flatten(query));
        const runIndex = Math.floor((statements.length - 1) / 3);
        return { rows: [responses[runIndex] ?? {}] };
    });
    const ctx = {
        db: { execute },
        actor: {},
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
    return { ctx, statements };
}

describe('0207-hos-2783-whatsapp-trial-limit', () => {
    it('is required, non-destructive and content-only', () => {
        expect(migration.meta).toEqual({
            name: '0207-hos-2783-whatsapp-trial-limit',
            group: 'required',
            destructive: false,
            contentOnly: true
        });
    });

    it('AC-10: lists only the trial plan of accommodation, venue and experience, at 50', () => {
        // Arrange
        const rows = PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS.map(({ vertical, slug, limit }) => [
            vertical,
            slug,
            limit.key,
            limit.value
        ]);

        // Assert: no tourist, no partner, no sellable plan
        expect(rows).toEqual([
            ['accommodation', 'trial', 'max_whatsapp_interactions_per_trial', 50],
            ['venue', 'trial', 'max_whatsapp_interactions_per_trial', 50],
            ['experience', 'trial', 'max_whatsapp_interactions_per_trial', 50]
        ]);
    });

    it('inserts the limit into every version of the listed plans and writes no entitlement', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([{ limits_inserted: 3 }]);

        // Act
        const result = await migration.up(ctx);
        const grant = statements[1] ?? '';

        // Assert
        for (const { vertical } of PRODUCTION_PLAN_WHATSAPP_TRIAL_LIMITS) {
            expect(grant).toContain(vertical);
        }
        expect(grant).toContain('insert into plan_version_limit');
        expect(grant).not.toContain('plan_version_entitlement');
        expect(grant).toContain('max_whatsapp_interactions_per_trial');
        expect(grant).toContain('50');
        expect(grant).not.toMatch(/premium|basico|-pro|tourist|partner|floor/);
        expect(result.counts).toEqual({ limitsInserted: 3 });
    });

    it('skips a version that already holds the key, and inserts 0 rows on a second run', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([{ limits_inserted: 3 }, { limits_inserted: 0 }]);

        // Act
        await migration.up(ctx);
        const second = await migration.up(ctx);

        // Assert
        expect(statements[1]).toContain('not exists');
        expect(statements[1]).toContain('existing.key = t.limit_key');
        expect(statements[0]).toContain(
            "set_config('hospeda.catalog_additive_grant', 'HOS-2783', true)"
        );
        expect(statements[2]).toContain("set_config('hospeda.catalog_additive_grant', '', true)");
        expect(second.counts).toEqual({ limitsInserted: 0 });
    });
});
