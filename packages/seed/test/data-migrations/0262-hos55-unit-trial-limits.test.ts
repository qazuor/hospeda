import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0262-hos55-unit-trial-limits.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { logger } from '../../src/utils/logger.js';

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

function makeCtx(responses: Array<Record<string, unknown>> = []) {
    const statements: string[] = [];
    const execute = vi.fn(async (query: unknown) => {
        statements.push(flatten(query));
        const statementIndex = (statements.length - 1) % 4;
        const runIndex = Math.floor((statements.length - 1) / 4);
        if (statementIndex === 2) {
            const response = responses[runIndex];
            return { rows: response && 'version_id' in response ? [response] : [] };
        }
        return { rows: statementIndex === 1 ? [responses[runIndex] ?? {}] : [] };
    });
    return { ctx: { db: { execute } } as unknown as SeedMigrationCtx, statements };
}

describe('0262-hos55-unit-trial-limits', () => {
    it('uses the required content-only additive lane and resets it only after success', async () => {
        const { ctx, statements } = makeCtx([{ versions_granted: 1, limits_inserted: 3 }]);

        await migration.up(ctx);

        expect(migration.meta).toMatchObject({
            group: 'required',
            destructive: false,
            contentOnly: true
        });
        expect(statements).toHaveLength(4);
        expect(statements[0]).toContain(
            "set_config('hospeda.catalog_additive_grant', 'HOS-55', true)"
        );
        expect(statements[3]).toContain("set_config('hospeda.catalog_additive_grant', '', true)");
    });

    it('inserts only the three trial limits, with NOT EXISTS, and never an entitlement', async () => {
        const { ctx, statements } = makeCtx([{ versions_granted: 1, limits_inserted: 3 }]);

        await migration.up(ctx);
        const grant = statements[1] ?? '';

        expect(PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS).toEqual([
            {
                vertical: 'accommodation',
                slug: 'trial',
                limit: { key: 'max_complex_units', value: 2147483647 }
            },
            {
                vertical: 'accommodation',
                slug: 'trial',
                limit: { key: 'max_hotel_rooms', value: 2147483647 }
            },
            {
                vertical: 'accommodation',
                slug: 'trial',
                limit: { key: 'max_photos_per_unit', value: 5 }
            }
        ]);

        for (const { slug, limit } of PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS) {
            expect(grant).toContain(slug);
            expect(grant).toContain(limit.key);
            expect(grant).toContain(String(limit.value));
        }
        expect(grant).toContain('insert into plan_version_limit');
        expect(grant).not.toContain('plan_version_entitlement');
        expect(grant.match(/not exists/g)).toHaveLength(1);
        expect(grant).not.toMatch(/update\s+plan_version_limit/i);
    });

    it('reports a conflicting existing value without updating it', async () => {
        const conflict = {
            version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            slug: 'trial',
            key: 'max_photos_per_unit',
            actual_value: 9,
            expected_value: 5,
            versions_granted: 0,
            limits_inserted: 0
        };
        const { ctx, statements } = makeCtx([conflict]);
        const warning = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

        const result = await migration.up(ctx);

        expect(statements[2]).toContain('existing.value <> g.limit_value');
        expect(result.counts).toEqual({ versionsGranted: 0, limitsInserted: 0, conflicts: 1 });
        expect(warning).toHaveBeenCalledWith(expect.stringContaining(conflict.version_id));
        warning.mockRestore();
    });
});
