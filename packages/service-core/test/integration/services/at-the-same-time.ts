import { accommodations, eq, sql } from '@repo/db';
import { expect } from 'vitest';
import { getServiceTestDb } from './helpers';

/** Starts every request with the listing taken, and lets them go once all are waiting for it. */
export async function atTheSameTime<T>(
    accommodationId: string,
    requests: readonly (() => Promise<T>)[]
): Promise<T[]> {
    const db = getServiceTestDb();
    let running: Promise<T>[] = [];
    await db.transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, accommodationId))
            .for('update');
        running = requests.map((request) => request());
        await expect
            .poll(
                async () => {
                    const { rows } = await db.execute(
                        sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    return (rows[0] as { n: number }).n;
                },
                { timeout: 10_000 }
            )
            .toBe(requests.length);
    });
    return Promise.all(running);
}
