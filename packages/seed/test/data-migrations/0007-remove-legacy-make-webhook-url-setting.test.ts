/**
 * @fileoverview
 * `0007`, `0008` and `0060` wrote rows of the social publishing module and are
 * documented no-ops since HOS-3635. The files stay because the live seed ledger
 * references them by name.
 *
 * @module test/data-migrations/0007-remove-legacy-make-webhook-url-setting
 */
import { describe, expect, it } from 'vitest';
import * as removeLegacySetting from '../../src/data-migrations/0007-remove-legacy-make-webhook-url-setting.js';
import * as catalogExpansion from '../../src/data-migrations/0008-social-catalog-expansion.js';
import * as feedRatio from '../../src/data-migrations/0060-social-formats-feed-ratio-4x5.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

describe.each([
    ['0007-remove-legacy-make-webhook-url-setting', removeLegacySetting],
    ['0008-social-catalog-expansion', catalogExpansion],
    ['0060-social-formats-feed-ratio-4x5', feedRatio]
])('%s (retired no-op)', (ledgerName, migration) => {
    it('keeps the name the ledger of live environments holds', () => {
        expect(migration.meta).toEqual({
            name: ledgerName,
            group: 'required',
            destructive: false
        });
    });

    it('up() touches nothing and reports zero rows', async () => {
        // Arrange: a ctx whose every property throws if touched.
        const ctx = new Proxy(
            {},
            {
                get: () => {
                    throw new Error('ctx must not be used by a no-op migration');
                }
            }
        ) as unknown as SeedMigrationCtx;

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(result.summary).toMatch(/^No-op/);
        expect(Object.values(result.counts ?? {})).toEqual([0]);
    });
});
