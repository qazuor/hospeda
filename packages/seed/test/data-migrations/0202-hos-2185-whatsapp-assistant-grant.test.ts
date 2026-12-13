import { describe, expect, it, vi } from 'vitest';
import { PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS } from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0202-hos-2185-whatsapp-assistant-grant.js';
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
        const grantIndex = Math.floor((statements.length - 1) / 3);
        return { rows: [responses[grantIndex] ?? {}] };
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

describe('0202-hos-2185-whatsapp-assistant-grant', () => {
    it('is content-only, so a fresh database runs it instead of baseline-stamping it', () => {
        expect(migration.meta.name).toBe('0202-hos-2185-whatsapp-assistant-grant');
        expect(migration.meta.contentOnly).toBe(true);
        expect(migration.meta.destructive).toBe(false);
    });

    it('lists only the Premium plan of accommodation, venue and experience, at 300 per month', () => {
        // Arrange
        const rows = PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS.map(
            ({ vertical, slug, entitlement, limit }) => [
                vertical,
                slug,
                entitlement.key,
                limit.key,
                limit.value
            ]
        );

        // Assert
        expect(rows).toEqual([
            [
                'accommodation',
                'owner-premium',
                'whatsapp_assistant_access',
                'max_whatsapp_interactions_per_month',
                300
            ],
            [
                'venue',
                'venue-premium',
                'whatsapp_assistant_access',
                'max_whatsapp_interactions_per_month',
                300
            ],
            [
                'experience',
                'experience-premium',
                'whatsapp_assistant_access',
                'max_whatsapp_interactions_per_month',
                300
            ]
        ]);
    });

    it('grants the entitlement (no quotas) and the 300 limit to every listed plan, nothing else', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([{ entitlements_inserted: 5, limits_inserted: 5 }]);

        // Act
        const result = await migration.up(ctx);
        const grant = statements[1] ?? '';

        // Assert
        for (const { vertical, slug } of PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS) {
            expect(grant).toContain(vertical);
            expect(grant).toContain(slug);
        }
        expect(grant).toContain('insert into plan_version_entitlement');
        expect(grant).toContain('insert into plan_version_limit');
        expect(grant).toContain('whatsapp_assistant_access');
        expect(grant).toContain('max_whatsapp_interactions_per_month');
        expect(grant).toContain('300');
        expect(grant).toContain('null, null');
        expect(grant).not.toMatch(/basico|-pro|pre-trial|trial'|floor/);
        expect(result.counts).toEqual({ entitlementsInserted: 5, limitsInserted: 5 });
    });

    it('skips a version that already holds either key (idempotency guards)', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([]);

        // Act
        await migration.up(ctx);
        const grant = statements[1] ?? '';

        // Assert
        expect(grant).toContain('not exists');
        expect(grant).toContain('existing.key = t.entitlement_key');
        expect(grant).toContain('existing.key = t.limit_key');
    });

    it('uses and clears the transaction-local grant signal and is a no-op on a second run', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([
            { entitlements_inserted: 5, limits_inserted: 5 },
            { entitlements_inserted: 0, limits_inserted: 0 }
        ]);

        // Act
        await migration.up(ctx);
        const second = await migration.up(ctx);

        // Assert
        expect(statements[0]).toContain(
            "set_config('hospeda.catalog_additive_grant', 'HOS-2185', true)"
        );
        expect(statements[2]).toContain("set_config('hospeda.catalog_additive_grant', '', true)");
        expect(second.counts).toEqual({ entitlementsInserted: 0, limitsInserted: 0 });
    });
});
