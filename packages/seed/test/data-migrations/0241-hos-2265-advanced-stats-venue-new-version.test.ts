import { describe, expect, it, vi } from 'vitest';
import {
    ADVANCED_STATS_VENUE_ADDON_ID,
    ADVANCED_STATS_VENUE_NEW_VERSION_ENTITLEMENTS,
    ADVANCED_STATS_VENUE_NEW_VERSION_ID,
    ADVANCED_STATS_VENUE_PRODUCT_ID
} from '../../src/catalog/next-version-venue-event-stats-addon.js';
import * as migration from '../../src/data-migrations/0241-hos-2265-advanced-stats-venue-new-version.js';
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

function makeCtx() {
    const statements: string[] = [];
    const execute = vi.fn(async (query: unknown) => {
        statements.push(flatten(query));
        return { rows: [{ id: 'i-1' }, { id: 'i-2' }] };
    });
    const ctx = { db: { execute } } as unknown as SeedMigrationCtx;
    return { ctx, statements };
}

describe('0241-hos-2265-advanced-stats-venue-new-version', () => {
    it('grants view_advanced_stats AND venue_event_stats in the new version', () => {
        expect(ADVANCED_STATS_VENUE_NEW_VERSION_ENTITLEMENTS.map(({ key }) => key)).toEqual([
            'view_advanced_stats',
            'venue_event_stats'
        ]);
    });

    it('writes version 2, its entitlements, re-anchors live instances and repoints the product', async () => {
        const { ctx, statements } = makeCtx();

        const result = await migration.up(ctx);

        // version insert, two entitlement inserts, instance re-anchor, product update.
        expect(statements).toHaveLength(5);
        expect(statements[0]).toContain('addon_version');
        expect(statements[0]).toContain(ADVANCED_STATS_VENUE_NEW_VERSION_ID);
        expect(statements[0]).toContain(ADVANCED_STATS_VENUE_ADDON_ID);
        expect(statements[1]).toContain('addon_version_entitlement');
        expect(statements[1]).toContain('view_advanced_stats');
        expect(statements[2]).toContain('addon_version_entitlement');
        expect(statements[2]).toContain('venue_event_stats');
        expect(statements[3]).toContain('addon_instance');
        expect(statements[3]).toContain("'PENDING_AUTHORIZATION', 'ACTIVE'");
        expect(statements[3]).toContain(ADVANCED_STATS_VENUE_PRODUCT_ID);
        expect(statements[4]).toContain('addon_product');
        expect(statements[4]).toContain(ADVANCED_STATS_VENUE_NEW_VERSION_ID);
        expect(result.counts).toEqual({ instances: 2 });
    });

    it('is contentOnly and required, so fresh and live databases both run it', () => {
        expect(migration.meta).toMatchObject({
            group: 'required',
            contentOnly: true,
            destructive: false
        });
    });
});
