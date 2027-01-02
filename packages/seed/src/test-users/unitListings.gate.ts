/**
 * Keeps the example listings with units (HOS-55) on a developer or test database.
 *
 * The production gate of the test-users group (`prodCredentialGroupsGate.ts`) only reads
 * `NODE_ENV`, and `hops db-seed-test-users --target=staging` runs the group with
 * `NODE_ENV=development`. These fixtures therefore look at the database itself.
 *
 * @module test-users/unitListings.gate
 */
import { type DrizzleClient, sql } from '@repo/db';

/** Hosts a developer or CI database is reached through. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Docker networks: `scripts/worktree/wt-db.sh` reaches the container by its own address. */
const DOCKER_HOST = /^(172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/;

/**
 * Names of the databases of local development, worktrees, e2e and integration tests. Staging is
 * `hospeda_staging` and production `postgres`: a host check alone would let both in, because on
 * the server they are reached through a published port on localhost or a Docker address.
 */
const LOCAL_DATABASE_NAME =
    /^(hospeda_dev|hospeda_template|hospeda_test|hospeda_e2e|hospeda_it_[a-z0-9_]+|worktree_[A-Za-z0-9_-]+)$/;

/** The unique index of the time before units: one night per LISTING and source. Goes in U14.9. */
export const LEGACY_OCCUPANCY_INDEX = 'accommodationOccupancy_accommodationId_date_source_uq';

/**
 * Whether a database is a developer or test one. Both the host and the name have to say so.
 *
 * @param input.databaseUrl - The connection string the seed was given
 * @param input.databaseName - What `current_database()` answers
 */
export function isLocalSeedDatabase({
    databaseUrl,
    databaseName
}: {
    readonly databaseUrl: string | undefined;
    readonly databaseName: string;
}): boolean {
    if (!databaseUrl || !URL.canParse(databaseUrl)) return false;
    const { hostname } = new URL(databaseUrl);
    const isLocalHost = LOCAL_HOSTS.has(hostname) || DOCKER_HOST.test(hostname);
    return isLocalHost && LOCAL_DATABASE_NAME.test(databaseName);
}

/**
 * Reads the name of the connected database.
 *
 * @param db - The client the seed writes with
 */
export async function readDatabaseName(db: DrizzleClient): Promise<string> {
    const { rows } = await db.execute<{ name: string }>(sql`SELECT current_database() AS name`);
    return rows[0]?.name ?? '';
}

/**
 * Lets two units of a listing be taken on the same night, which the old occupancy index forbids.
 * Same rule as the integration helper of `@repo/db` (`drop-legacy-unit-uniques.ts`), for the one
 * index the example occupancy needs: it is dropped on a developer or test database only.
 *
 * @param input.db - The client the seed writes with
 * @param input.databaseUrl - The connection string the seed was given
 * @returns Whether the index was there and is now gone
 * @throws {Error} When the index is there and the database is not a developer or test one
 */
export async function allowSameNightInTwoUnits({
    db,
    databaseUrl
}: {
    readonly db: DrizzleClient;
    readonly databaseUrl: string | undefined;
}): Promise<boolean> {
    const { rows } = await db.execute<{ found: boolean }>(
        sql`SELECT to_regclass(${`public."${LEGACY_OCCUPANCY_INDEX}"`}) IS NOT NULL AS found`
    );
    if (!rows[0]?.found) return false;
    const databaseName = await readDatabaseName(db);
    if (!isLocalSeedDatabase({ databaseUrl, databaseName })) {
        throw new Error(
            `The example occupancy blocks two units on the same night, and the index ${LEGACY_OCCUPANCY_INDEX} (one night per listing and source, removed in HOS-55 U14.9) forbids it. The seed only drops it on a local or test database, and "${databaseName}" is not one.`
        );
    }
    await db.execute(sql`DROP INDEX IF EXISTS ${sql.identifier(LEGACY_OCCUPANCY_INDEX)}`);
    return true;
}
