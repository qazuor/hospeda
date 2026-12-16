import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

it('builds the experience price alert schema from the real migration journal', async () => {
    await withTestTransaction(async (tx) => {
        const column = await tx.execute(sql`SELECT is_nullable FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tourist_price_alerts'
            AND column_name = 'experience_id'`);
        expect(column.rows).toEqual([{ is_nullable: 'YES' }]);

        const accommodation =
            await tx.execute(sql`SELECT is_nullable FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'tourist_price_alerts'
            AND column_name = 'accommodation_id'`);
        expect(accommodation.rows).toEqual([{ is_nullable: 'YES' }]);

        const check = await tx.execute(sql`SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.tourist_price_alerts'::regclass AND contype = 'c'
            AND conname = 'tourist_price_alerts_exactly_one_listing'`);
        expect(check.rows).toHaveLength(1);

        const index = await tx.execute(sql`SELECT indexname FROM pg_indexes
            WHERE schemaname = 'public' AND tablename = 'tourist_price_alerts'
            AND indexname = 'idx_tourist_price_alerts_user_experience_active_unique'`);
        expect(index.rows).toHaveLength(1);
    });
});

it('preserves a legacy accommodation alert when applying the experience expansion', async () => {
    const migration = readFileSync(
        new URL('../../src/migrations/0301_lonely_gunslinger.sql', import.meta.url),
        'utf8'
    );

    await withTestTransaction(async (tx) => {
        // Replay the generated SQL over a pre-expand table in a rollback-only schema.
        await tx.execute(sql`CREATE SCHEMA price_alert_upgrade_test`);
        await tx.execute(sql`SET LOCAL search_path = price_alert_upgrade_test, public`);
        await tx.execute(sql`CREATE TABLE tourist_price_alerts (
            id uuid PRIMARY KEY, user_id uuid NOT NULL, accommodation_id uuid NOT NULL,
            base_price_snapshot integer NOT NULL, target_percent_drop integer,
            is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz
        )`);
        const id = crypto.randomUUID();
        const userId = crypto.randomUUID();
        const accommodationId = crypto.randomUUID();
        await tx.execute(sql`INSERT INTO tourist_price_alerts
            (id, user_id, accommodation_id, base_price_snapshot, target_percent_drop)
            VALUES (${id}, ${userId}, ${accommodationId}, 2000000, 10)`);

        for (const statement of migration.split('--> statement-breakpoint')) {
            await tx.execute(sql.raw(statement));
        }

        const { rows } = await tx.execute(sql`SELECT * FROM tourist_price_alerts WHERE id = ${id}`);
        expect(rows).toEqual([
            {
                id,
                user_id: userId,
                accommodation_id: accommodationId,
                experience_id: null,
                base_price_snapshot: 2000000,
                target_percent_drop: 10,
                is_active: true,
                deleted_at: null
            }
        ]);
        await tx.execute(sql`SAVEPOINT neither_listing`);
        await expect(
            tx.execute(
                sql`UPDATE tourist_price_alerts SET accommodation_id = NULL WHERE id = ${id}`
            )
        ).rejects.toMatchObject({
            cause: { code: '23514', constraint: 'tourist_price_alerts_exactly_one_listing' }
        });

        await tx.execute(sql`ROLLBACK TO SAVEPOINT neither_listing`);

        // Both listings populated is the other half of "exactly one": the CHECK is
        // evaluated before the experience foreign key, so it must answer 23514.
        await expect(
            tx.execute(
                sql`UPDATE tourist_price_alerts SET experience_id = ${crypto.randomUUID()} WHERE id = ${id}`
            )
        ).rejects.toMatchObject({
            cause: { code: '23514', constraint: 'tourist_price_alerts_exactly_one_listing' }
        });
    });
});
