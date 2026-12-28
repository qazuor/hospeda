import { sql } from '@repo/db';
import { getServiceTestDb } from '../helpers.js';

/** Waits until at least `count` backends of this worker database are blocked on a lock. */
export async function waitForBlockedBackends(count: number): Promise<void> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
        const { rows } = await getServiceTestDb().execute(
            sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`
        );
        if ((rows[0] as { waiting: number }).waiting >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`fewer than ${count} backends waited for a lock`);
}
