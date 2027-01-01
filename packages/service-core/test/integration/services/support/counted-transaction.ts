import { type DrizzleClient, schema } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { getServiceTestPool } from '../helpers.js';

class Rollback extends Error {}

/** Runs a test in a transaction that is rolled back, recording every query sent in it. */
export async function inTransaction(
    run: (tx: DrizzleClient, queries: string[]) => Promise<void>
): Promise<void> {
    const queries: string[] = [];
    const db = drizzle({
        client: getServiceTestPool(),
        schema,
        logger: { logQuery: (query) => queries.push(query) }
    });
    await db
        .transaction(async (tx) => {
            await run(tx as unknown as DrizzleClient, queries);
            throw new Rollback();
        })
        .catch((error: unknown) => {
            if (!(error instanceof Rollback)) throw error;
        });
}
