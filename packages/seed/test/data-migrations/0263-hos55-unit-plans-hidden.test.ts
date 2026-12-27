/**
 * HOS-55 (U10.1), the declared values and the statements of data-migration 0263. The rows it
 * writes are covered by `test/integration/hos55-unit-plans-hidden.integration.test.ts`.
 */
import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { UNIT_PLANS } from '../../src/catalog/unit-plans.js';
import * as migration from '../../src/data-migrations/0263-hos55-unit-plans-hidden.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { logger } from '../../src/utils/logger.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A database that answers the first read with `existing` and every later one with a source id. */
function makeCtx(existing: ReadonlyArray<{ readonly id: string; readonly slug: string }>) {
    let calls = 0;
    const execute = vi.fn(async () => {
        calls += 1;
        return { rows: calls === 1 ? existing : [{ id: 'source-version' }] };
    });
    return { ctx: { db: { execute } } as unknown as SeedMigrationCtx, execute };
}

describe('0263-hos55-unit-plans-hidden', () => {
    it('is required, additive and runs for real on a fresh database', () => {
        expect(migration.meta).toEqual({
            name: '0263-hos55-unit-plans-hidden',
            group: 'required',
            destructive: false,
            contentOnly: true
        });
    });

    it('declares the six plans of docs/03, sections 1 and 3', () => {
        const table = UNIT_PLANS.map((plan) => [
            plan.slug,
            plan.family,
            plan.rank,
            plan.pricingOrder,
            plan.sourceSlug,
            plan.limits,
            plan.entitlements
        ]);
        const unlimited = UNLIMITED_LIMIT_VALUE;
        const stats = ['view_unit_stats'];

        expect(table).toEqual([
            [
                'complejo-basico',
                'COMPLEX',
                40,
                4,
                'owner-basico',
                { max_complex_units: 2, max_photos_per_unit: 5 },
                []
            ],
            [
                'complejo-pro',
                'COMPLEX',
                50,
                5,
                'owner-pro',
                { max_complex_units: 8, max_photos_per_unit: 10 },
                stats
            ],
            [
                'complejo-premium',
                'COMPLEX',
                60,
                6,
                'owner-premium',
                { max_complex_units: unlimited, max_photos_per_unit: 15 },
                stats
            ],
            [
                'hotel-basico',
                'HOTEL',
                70,
                7,
                'owner-basico',
                { max_complex_units: 2, max_hotel_rooms: 8, max_photos_per_unit: 5 },
                []
            ],
            [
                'hotel-pro',
                'HOTEL',
                80,
                8,
                'owner-pro',
                { max_complex_units: 8, max_hotel_rooms: 15, max_photos_per_unit: 10 },
                stats
            ],
            [
                'hotel-premium',
                'HOTEL',
                90,
                9,
                'owner-premium',
                {
                    max_complex_units: unlimited,
                    max_hotel_rooms: unlimited,
                    max_photos_per_unit: 15
                },
                stats
            ]
        ]);
    });

    it('gives every plan and version its own fixed id', () => {
        const ids = UNIT_PLANS.flatMap(({ planId, versionId }) => [planId, versionId]);

        expect(new Set(ids).size).toBe(12);
        for (const id of ids) expect(id).toMatch(UUID);
    });

    it('only reads when the six plans are already there', async () => {
        const { ctx, execute } = makeCtx(
            UNIT_PLANS.map(({ planId, slug }) => ({ id: planId, slug: `${slug}-renamed` }))
        );

        const result = await migration.up(ctx);

        expect(execute).toHaveBeenCalledTimes(1);
        expect(result.counts).toEqual({ plansCreated: 0, alreadyPresent: 6, conflicts: 0 });
    });

    it('names a slug another plan holds and creates the other five', async () => {
        const warning = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
        const { ctx } = makeCtx([{ id: 'created-by-an-admin', slug: 'hotel-pro' }]);

        const result = await migration.up(ctx);

        expect(result.counts).toEqual({ plansCreated: 5, alreadyPresent: 0, conflicts: 1 });
        expect(warning).toHaveBeenCalledWith(expect.stringContaining('hotel-pro'));
        warning.mockRestore();
    });
});
