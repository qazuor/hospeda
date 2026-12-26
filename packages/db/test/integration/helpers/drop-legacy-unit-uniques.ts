/**
 * Drops the four unique indexes that predate the units (HOS-4011).
 *
 * They still exist because the code in production names them in `ON CONFLICT`, and
 * they forbid two units of one listing to hold the same date, provider or export.
 * Every suite that needs several units runs without them, which is the schema after
 * U14.9. That leaf drops the indexes for real and deletes this helper.
 */
import { resolveDbPrefix } from '@repo/test-db';
import { sql } from 'drizzle-orm';
import type { DrizzleClient } from '../../../src/types.ts';

/** The unique indexes the unit-aware keys replace. */
export const LEGACY_UNIT_UNIQUES = [
    'accommodationOccupancy_accommodationId_date_source_uq',
    'accommodationCalendarSync_accommodationId_provider_uq',
    'accommodationCalendarExport_accommodationId_uq',
    'entityInteractionMonthlyRollups_key_uq'
] as const;

/**
 * Drops {@link LEGACY_UNIT_UNIQUES}. Pass a transaction that rolls back whenever the
 * suite allows it: a worker's database is shared by all the files it runs, and other
 * suites need the indexes.
 *
 * @param input.db - The client or transaction to run on
 * @throws {Error} When the database is not one of the integration harness: its name must
 *   start with the harness namespace (`hospeda_it_`, or its `HOSPEDA_TEST_DB_PREFIX` override)
 */
export async function dropLegacyUnitUniques({ db }: { readonly db: DrizzleClient }): Promise<void> {
    const { rows } = await db.execute<{ name: string }>(sql`SELECT current_database() AS name`);
    const name = rows[0]?.name ?? '';
    const { prefix } = resolveDbPrefix({ env: process.env });
    if (!name.startsWith(`${prefix}_`)) {
        throw new Error(
            `dropLegacyUnitUniques refuses to run on "${name}": it is not a "${prefix}_" integration database`
        );
    }
    for (const index of LEGACY_UNIT_UNIQUES) {
        await db.execute(sql`DROP INDEX IF EXISTS ${sql.identifier(index)}`);
    }
}
