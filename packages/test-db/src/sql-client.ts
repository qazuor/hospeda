/**
 * The minimal SQL client surface this package needs, so unit tests can swap
 * `pg` for a fake cluster.
 */
import { Client } from 'pg';
import { z } from 'zod';
import { assertDbName } from './names';

/** One row as returned by the driver. */
export type SqlRow = Readonly<Record<string, unknown>>;

/** A single connection: connect once, run statements, end once. */
export interface SqlClient {
    /** Opens the connection. */
    connect(): Promise<void>;
    /** Runs one statement. `values` bind `$1..$n`. */
    query(text: string, values?: readonly unknown[]): Promise<{ readonly rows: readonly SqlRow[] }>;
    /** Closes the connection. */
    end(): Promise<void>;
}

/** Creates a not-yet-connected client for a connection URL. */
export type SqlClientFactory = (url: string) => SqlClient;

/** Zod check for an injected client factory. */
export const SqlClientFactorySchema = z.custom<SqlClientFactory>(
    (value) => typeof value === 'function',
    'clientFactory must be a function'
);

/** The production factory: one `pg.Client` per call. */
export const createPgClient: SqlClientFactory = (url) => {
    const client = new Client({ connectionString: url });
    return {
        connect: async () => {
            await client.connect();
        },
        query: async (text, values) => {
            const result = await client.query(text, values === undefined ? undefined : [...values]);
            return { rows: result.rows };
        },
        end: async () => {
            await client.end();
        }
    };
};

/**
 * Connects, runs `work`, and always ends the client (even when `work` throws).
 */
export async function withClient<T>(input: {
    readonly factory: SqlClientFactory;
    readonly url: string;
    readonly work: (client: SqlClient) => Promise<T>;
}): Promise<T> {
    const client = input.factory(input.url);
    await client.connect();
    try {
        return await input.work(client);
    } finally {
        await client.end();
    }
}

/** The SQLSTATE of a driver error, when it carries one. */
export function sqlStateOf(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null && 'code' in error) {
        const { code } = error;
        return typeof code === 'string' ? code : undefined;
    }
    return undefined;
}

/** SQLSTATE `duplicate_database`. */
export const SQLSTATE_DUPLICATE_DATABASE = '42P04';
/** SQLSTATE `object_in_use` (a database with connections). */
export const SQLSTATE_OBJECT_IN_USE = '55006';
/** SQLSTATE `invalid_catalog_name` (a database that does not exist). */
export const SQLSTATE_INVALID_CATALOG_NAME = '3D000';

/** Returns true when database `name` exists. */
export async function databaseExists(client: SqlClient, name: string): Promise<boolean> {
    const { rows } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    return rows.length > 0;
}

/** A database as the sweep and prune passes see it. */
export interface DatabaseInfo {
    /** `pg_database.datname`. */
    readonly name: string;
    /** `COMMENT ON DATABASE` text, if any. */
    readonly comment: string | null;
    /** Open connections (`pg_stat_activity`). */
    readonly connections: number;
}

const DatabaseInfoRowSchema = z.object({
    datname: z.string(),
    comment: z.string().nullable(),
    connections: z.coerce.number().int().min(0)
});

/** Lists databases whose name starts with `namePrefix`, with comment and connection count. */
export async function listDatabases(
    client: SqlClient,
    namePrefix: string
): Promise<readonly DatabaseInfo[]> {
    const { rows } = await client.query(
        `SELECT d.datname,
                shobj_description(d.oid, 'pg_database') AS comment,
                (SELECT count(*) FROM pg_stat_activity a WHERE a.datname = d.datname)::int AS connections
           FROM pg_database d
          WHERE starts_with(d.datname, $1)`,
        [namePrefix]
    );
    return rows.map((row) => {
        const parsed = DatabaseInfoRowSchema.parse(row);
        return { name: parsed.datname, comment: parsed.comment, connections: parsed.connections };
    });
}

/** Marker every database created by this package carries as its comment. */
const MARKER_PATTERN =
    /^hospeda-test-db created_at=(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)(?: template=([a-z_][a-z0-9_]{0,62}))?$/;

/** What a creation marker records. */
export interface CreationMarker {
    /** Server time when the database was created. */
    readonly createdAt: Date;
    /** For a worker DB, the template it was cloned from; null for a template. */
    readonly template: string | null;
}

/** Builds the creation marker stored with `COMMENT ON DATABASE`. */
export function creationMarker(marker: CreationMarker): string {
    const base = `hospeda-test-db created_at=${marker.createdAt.toISOString()}`;
    return marker.template === null ? base : `${base} template=${assertDbName(marker.template)}`;
}

/**
 * Reads a marker comment. Returns null for a missing or foreign comment: such a
 * database was not created by this package (or crashed before its comment was
 * written) and is never treated as stale.
 */
export function parseCreationMarker(comment: string | null): CreationMarker | null {
    if (comment === null) return null;
    const match = MARKER_PATTERN.exec(comment);
    if (match?.[1] === undefined) return null;
    const createdAt = new Date(match[1]);
    if (Number.isNaN(createdAt.getTime())) return null;
    return { createdAt, template: match[2] ?? null };
}

const ServerNowRowSchema = z.object({ now: z.coerce.date() });

/**
 * The database server's clock. Markers are written and compared with it, so a
 * skewed client clock (or two machines) cannot make a fresh DB look stale.
 */
export async function serverNow(client: SqlClient): Promise<Date> {
    const { rows } = await client.query('SELECT now() AS now');
    return ServerNowRowSchema.parse(rows[0]).now;
}

/** Writes the creation marker (server time) on database `quotedName` (already quoted). */
export async function writeCreationMarker(
    client: SqlClient,
    quotedName: string,
    template: string | null
): Promise<void> {
    const marker = creationMarker({ createdAt: await serverNow(client), template });
    // COMMENT takes no bind parameters; the marker holds an ISO date and a validated name only.
    await client.query(`COMMENT ON DATABASE ${quotedName} IS '${marker}'`);
}
