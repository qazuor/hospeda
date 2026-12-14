import { billingDeadlineVersions, getDb, sql } from '@repo/db';
import type { BillingDeadlineValues } from '@repo/schemas';

const billingDeadlineVersion1Values = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;

/** Ensure the migration baseline exists after integration tests truncate it. */
export async function ensureBillingDeadlineVersion1(): Promise<void> {
    await getDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: billingDeadlineVersion1Values })
        .onConflictDoNothing();
}

/** A saved copy of `billing_deadline_version`, put back by `restore`. */
export interface BillingDeadlineVersionsSnapshot {
    /** Truncates the table and reinserts the saved rows exactly as they were. */
    readonly restore: () => Promise<void>;
}

/**
 * Saves every row of `billing_deadline_version` so a file that truncates or rewrites it can
 * put the worker database back before the next file runs.
 *
 * `testDb.clean()` keeps this table, so the rows the migrations publish (the latest version
 * carries PLAZO:21, migration 0241) are shared by every file on the worker. A file that leaves
 * only its own version 1 behind makes a later file read a version without PLAZO:21, and the
 * one-time addon purchase answers 500 there (HOS-2810 T-9.2, shard api 3/4).
 *
 * Call it in `beforeAll`, before the first truncate, and `restore` it in `afterAll`.
 *
 * @returns The snapshot, with its `restore` function
 */
export async function snapshotBillingDeadlineVersions(): Promise<BillingDeadlineVersionsSnapshot> {
    const rows = await getDb().select().from(billingDeadlineVersions);
    return {
        async restore() {
            // TRUNCATE fires no row trigger, so the immutability trigger (extras 043) allows it.
            await getDb().execute(sql`TRUNCATE TABLE billing_deadline_version CASCADE`);
            if (rows.length > 0) await getDb().insert(billingDeadlineVersions).values(rows);
        }
    };
}
