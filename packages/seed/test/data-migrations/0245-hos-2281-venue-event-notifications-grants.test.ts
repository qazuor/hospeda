import { describe, expect, it, vi } from 'vitest';
import {
    PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS
} from '../../src/catalog/next-version-entitlements.js';
import * as migration from '../../src/data-migrations/0245-hos-2281-venue-event-notifications-grants.js';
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
    const ctx = { db: { execute } } as unknown as SeedMigrationCtx;
    return { ctx, statements };
}

describe('0245-hos-2281-venue-event-notifications-grants', () => {
    it('uses the required content-only additive lane and resets it only after success', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([
            {
                versions_granted: 4,
                entitlements_inserted: 4,
                limits_inserted: 4
            }
        ]);

        // Act
        await migration.up(ctx);

        // Assert
        expect(migration.meta).toMatchObject({
            group: 'required',
            destructive: false,
            contentOnly: true
        });
        expect(statements).toHaveLength(4);
        expect(statements[0]).toContain(
            "set_config('hospeda.catalog_additive_grant', 'HOS-2281', true)"
        );
        expect(statements[3]).toContain("set_config('hospeda.catalog_additive_grant', '', true)");
    });

    it('inserts every approved entitlement and limit with NOT EXISTS, and never grants forbidden keys', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([
            {
                versions_granted: 4,
                entitlements_inserted: 4,
                limits_inserted: 4
            }
        ]);

        // Act
        await migration.up(ctx);
        const grant = statements[1] ?? '';

        // Assert
        expect(grant).toContain('insert into plan_version_entitlement');
        expect(grant).toContain('insert into plan_version_limit');
        expect(grant).toContain('null, null');
        expect(grant.match(/not exists/g)).toHaveLength(2);
        for (const { slug, key } of PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS) {
            expect(grant).toContain(slug);
            expect(grant).toContain(key);
        }
        for (const { slug, limit } of PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS) {
            expect(grant).toContain(slug);
            expect(grant).toContain(limit.key);
            expect(grant).toContain(String(limit.value));
        }
        expect(grant).toContain('p.id = pv.plan_id and p.vertical = pv.vertical');
        expect(grant).not.toContain('venue-basico');
        expect(grant).not.toContain('max_venue_active_events');
    });

    it('reports conflicts without updating existing limits and warns with their version ids', async () => {
        // Arrange
        const conflict = {
            version_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            slug: 'venue-pro',
            key: 'max_venue_event_notifications_per_month',
            actual_value: 7,
            expected_value: 100,
            versions_granted: 4,
            entitlements_inserted: 4,
            limits_inserted: 3
        };
        const { ctx, statements } = makeCtx([conflict]);
        const warning = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(statements[1]).not.toMatch(/update\s+plan_version_limit/i);
        expect(statements[2]).toContain('existing.value <> g.limit_value');
        expect(result.counts).toEqual({
            versionsGranted: 4,
            entitlementsInserted: 4,
            limitsInserted: 3,
            conflicts: 1
        });
        expect(result.summary).toContain('1 conflict');
        expect(warning).toHaveBeenCalledWith(expect.stringContaining(conflict.version_id));
        warning.mockRestore();
    });

    it('inserts zero rows on a second run and never inserts a trial entitlement', async () => {
        // Arrange
        const { ctx, statements } = makeCtx([
            {
                versions_granted: 4,
                entitlements_inserted: 4,
                limits_inserted: 4
            },
            {
                versions_granted: 0,
                entitlements_inserted: 0,
                limits_inserted: 0
            }
        ]);

        // Act
        await migration.up(ctx);
        const second = await migration.up(ctx);

        // Assert
        expect(second.counts).toMatchObject({
            versionsGranted: 0,
            entitlementsInserted: 0,
            limitsInserted: 0,
            conflicts: 0
        });
        const entitlementRows = PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS.filter(
            ({ slug }) => slug === 'trial'
        );
        expect(entitlementRows).toEqual([]);
        expect(statements[1]).not.toMatch(/trial.*plan_version_entitlement/i);
    });
});
